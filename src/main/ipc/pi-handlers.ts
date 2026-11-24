import { ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc-contracts'
import { access } from 'fs/promises'
import { isString, isObject } from './validation'
import { validateStartOptions, applyModelDefaults, applyResumePreference, applyPermissionModeToStartOptions } from './pi-start-options'
import { loadAppSettings } from './settings'
import type { IpcContext } from './context'
import { detectPiInstallations, getConfiguredEngineKind, PiRpcManager } from '../pi-rpc-manager'
import { t } from '../../shared/i18n'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { grillModelFromSettings } from '../../shared/grill-model'
import {
  featureIdFromGrillYaml,
  grillArtifactPaths,
  grillArtifactsConfirmPrompt,
  splitGrillArtifacts,
} from '../grill-artifacts'
import {
  GRILL_NO_MODEL_ERROR,
  answerGrill,
  grillClientFromManager,
  openGrill,
} from '../grill-session'

export function registerPiHandlers(ctx: IpcContext): void {
  const { workspaceManager, getActivePi } = ctx

  // ─── Pi Process Lifecycle ───────────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.PI_START, async (_event, options?: unknown) => {
    const opts = validateStartOptions(options)
    const settings = await loadAppSettings(workspaceManager)
    const activeWs = workspaceManager.getActiveWorkspace()
    if (!activeWs) throw new Error(t('errors.workspace.noneActive'))

    // Validate cwd exists; fall back to home directory if not
    let cwd = activeWs.path
    try {
      await access(cwd)
    } catch {
      cwd = process.env.HOME ?? process.env.USERPROFILE ?? process.cwd()
    }

    await workspaceManager.startPiForWorkspace(
      activeWs.id,
      applyPermissionModeToStartOptions(
        applyResumePreference(applyModelDefaults({ ...opts, cwd }, settings), settings),
        settings
      )
    )
    const pi = workspaceManager.getPiManager(activeWs.id)
    if (!pi) throw new Error(t('errors.pi.failedToCreateManager'))

    return pi.getStatus()
  })

  ipcMain.handle(IPC_CHANNELS.PI_STOP, async () => {
    const activeWs = workspaceManager.getActiveWorkspace()
    if (activeWs) {
      workspaceManager.stopPiForWorkspace(activeWs.id)
    }
    return { status: 'stopped', pid: null, error: null }
  })

  ipcMain.handle(IPC_CHANNELS.PI_RESTART, async (_event, options?: unknown) => {
    const opts = validateStartOptions(options)
    const settings = await loadAppSettings(workspaceManager)
    const activeWs = workspaceManager.getActiveWorkspace()
    if (!activeWs) throw new Error(t('errors.workspace.noneActive'))

    const pi = workspaceManager.getPiManager(activeWs.id)
    if (!pi) throw new Error(t('errors.pi.noManagerForWorkspace'))

    // Restart the runtime, not just its process: the runtime owns the session
    // binding, and restartSessionRuntime re-applies it. Starting the manager
    // directly would drop it — `--continue` picks whatever file on disk is
    // newest (possibly another live runtime's), and without the resume setting
    // Pi opens a blank session, either way leaving the tab lying about which
    // session it shows.
    const runtimeId = workspaceManager.runtimeIdFor(pi)
    const runtime = runtimeId ? workspaceManager.getSessionRuntime(runtimeId) : null
    const startOptions = applyPermissionModeToStartOptions(
      applyResumePreference(applyModelDefaults({ cwd: activeWs.path, ...opts }, settings), settings),
      settings
    )
    if (runtime) {
      await workspaceManager.restartSessionRuntime(runtime.runtimeId, startOptions)
      // The full status, engine included: the renderer reads a missing engine as Pi
      return pi.getStatus()
    }

    pi.stop()
    return pi.start(startOptions)
  })

  ipcMain.handle(IPC_CHANNELS.PI_STATUS, async () => {
    const pi = workspaceManager.getActivePiManager()
    // No manager yet is the normal state at launch. Report the engine that
    // would start anyway, or the status bar names Pi until something runs.
    if (!pi) return { status: 'stopped', pid: null, error: null, engine: getConfiguredEngineKind() }
    return pi.getStatus()
  })

  // `{ force: true }` is what the Rescan button must send: without it the
  // handler may answer from a cache up to 30 s old and an engine installed
  // moments ago never appears.
  ipcMain.handle(IPC_CHANNELS.PI_DETECT_INSTALLATIONS, async (_event, options?: unknown) => ({
    installations: detectPiInstallations(isObject(options) && options.force === true),
  }))

  // ─── Pi Commands ────────────────────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.PI_PROMPT, async (_event, message: unknown, options?: unknown) => {
    if (!isString(message)) throw new Error('message must be a string')
    const cmd: Record<string, unknown> = { type: 'prompt', message }
    if (isObject(options)) {
      if (options.images) cmd.images = options.images
      if (options.streamingBehavior) cmd.streamingBehavior = options.streamingBehavior
    }
    return getActivePi().sendCommand(cmd)
  })

  ipcMain.handle(IPC_CHANNELS.PI_STEER, async (_event, message: unknown, images?: unknown) => {
    if (!isString(message)) throw new Error('message must be a string')
    const cmd: Record<string, unknown> = { type: 'steer', message }
    if (Array.isArray(images) && images.length > 0) cmd.images = images
    return getActivePi().sendCommand(cmd)
  })

  ipcMain.handle(IPC_CHANNELS.PI_FOLLOW_UP, async (_event, message: unknown) => {
    if (!isString(message)) throw new Error('message must be a string')
    return getActivePi().sendCommand({ type: 'follow_up', message })
  })

  ipcMain.handle(IPC_CHANNELS.PI_ABORT, async () => {
    return getActivePi().sendCommand({ type: 'abort' })
  })

  ipcMain.handle(IPC_CHANNELS.PI_BASH, async (_event, command: unknown) => {
    if (!isString(command)) throw new Error('command must be a string')
    return getActivePi().sendCommand({ type: 'bash', command })
  })

  ipcMain.handle(IPC_CHANNELS.PI_ABORT_BASH, async () => {
    return getActivePi().sendCommand({ type: 'abort_bash' })
  })

  // ─── Grill (dedicated Pi manager) ─────────────────────────────────────────

  let grillPi: PiRpcManager | null = null

  async function ensureGrillPi(): Promise<PiRpcManager> {
    const activeWs = workspaceManager.getActiveWorkspace()
    if (!activeWs) throw new Error(t('errors.workspace.noneActive'))
    let cwd = activeWs.path
    try {
      await access(cwd)
    } catch {
      cwd = process.env.HOME ?? process.env.USERPROFILE ?? process.cwd()
    }
    if (grillPi?.getStatus().status === 'running') return grillPi
    grillPi?.stop()
    grillPi = new PiRpcManager()
    const settings = await loadAppSettings(workspaceManager)
    const startOptions = applyPermissionModeToStartOptions(
      { cwd, noSession: true, continueSession: false },
      settings,
    )
    await grillPi.start(startOptions)
    return grillPi
  }

  async function resetGrillPi(): Promise<PiRpcManager> {
    grillPi?.stop()
    grillPi = null
    return ensureGrillPi()
  }

  async function loadGrillModel() {
    const settings = await loadAppSettings(workspaceManager)
    const model = grillModelFromSettings(settings)
    if (!model) throw new Error(GRILL_NO_MODEL_ERROR)
    return model
  }

  ipcMain.handle(IPC_CHANNELS.GRILL_START, async (_event, idea: unknown) => {
    if (!isString(idea) || !idea.trim()) throw new Error('La idea no puede estar vacía.')
    const model = await loadGrillModel()
    const manager = await resetGrillPi()
    return openGrill(grillClientFromManager(manager), model, idea.trim())
  })

  ipcMain.handle(IPC_CHANNELS.GRILL_ANSWER, async (_event, payload: unknown) => {
    if (!isObject(payload) || !isString(payload.questionId) || !isString(payload.optionId)) {
      throw new Error('questionId y optionId son obligatorios.')
    }
    await loadGrillModel()
    const manager = await ensureGrillPi()
    return answerGrill(grillClientFromManager(manager), payload.questionId.trim(), payload.optionId.trim())
  })

  ipcMain.handle(IPC_CHANNELS.GRILL_CONFIRM, async () => {
    await loadGrillModel()
    const manager = await ensureGrillPi()
    const activeWs = workspaceManager.getActiveWorkspace()
    if (!activeWs) throw new Error(t('errors.workspace.noneActive'))
    const root = activeWs.path
    const client = grillClientFromManager(manager)
    const modelText = await client.prompt(grillArtifactsConfirmPrompt())
    const { yaml, verifier } = splitGrillArtifacts(modelText)
    const featureId = featureIdFromGrillYaml(yaml)
    const day = new Date().toISOString().slice(0, 10)
    const { specPath, verifierPath } = grillArtifactPaths(root, day, featureId)
    const specDir = join(root, 'docs', 'superpowers', 'specs')
    const stem = `${day}-${featureId}`
    const specFile = join(specDir, `${stem}.yaml`)
    const verifierFile = join(specDir, `${stem}-verifier.json`)
    await mkdir(dirname(specFile), { recursive: true })
    await writeFile(specFile, yaml.endsWith('\n') ? yaml : `${yaml}\n`, 'utf8')
    await writeFile(verifierFile, `${JSON.stringify(verifier, null, 2)}\n`, 'utf8')
    return { specPath, verifierPath }
  })
}
