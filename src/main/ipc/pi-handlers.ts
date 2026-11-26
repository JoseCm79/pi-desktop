import { ipcMain } from 'electron'
import { IPC_CHANNELS, isRuntimeBusy, type AppSettings, type PiStartOptions } from '../../shared/ipc-contracts'
import { runtimeNeedsPermissionRestart } from '../../shared/permission-mode'
import { access, readFile, readdir, stat, writeFile } from 'fs/promises'
import { join } from 'path'
import { homedir, tmpdir } from 'os'
import { isString, isObject } from './validation'
import {
  answerGrillState,
  currentGrillQuestion,
  currentGrillQuestionFromJson,
  grillAnswerPrompt,
  applyGrillAnswers,
  grillAnswersPrompt,
  grillFileContent,
  grillFormFromJson,
  newestGrillContent,
  newestGrillFile,
  parseGrillStateFile,
} from '../../shared/grill-desk-state'
import { grillProjectDirectory, grillStatePaths } from '../../shared/grill-desk-paths'
import { getGuiDataPath } from '../app-data-paths'
import type { GrillAnswerRequest, GrillSubmitRequest } from '../../shared/ipc-contracts'
import { validateStartOptions, applyModelDefaults, applyResumePreference, applyPermissionModeToStartOptions } from './pi-start-options'
import { loadAppSettings } from './settings'
import type { IpcContext } from './context'
import { detectPiInstallations, getConfiguredEngineKind } from '../pi-rpc-manager'
import { t } from '../../shared/i18n'

function grillTempRoot(): string {
  return process.platform === 'win32' ? getGuiDataPath('tmp') : tmpdir()
}

function grillJsonPath(cwd: string, content: string): string {
  return grillStatePaths(cwd, content, grillTempRoot()).json
}

function restartStartOptions(cwd: string, options: PiStartOptions, settings: AppSettings): PiStartOptions {
  return applyPermissionModeToStartOptions(
    applyResumePreference(applyModelDefaults({ cwd, ...options }, settings), settings),
    settings
  )
}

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
      cwd = homedir()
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
    const startOptions = restartStartOptions(activeWs.path, opts, settings)
    if (runtime) {
      await workspaceManager.restartSessionRuntime(runtime.runtimeId, startOptions)
      // The full status, engine included: the renderer reads a missing engine as Pi
      return pi.getStatus()
    }

    pi.stop()
    return pi.start(startOptions)
  })

  // A process keeps the tool list it was spawned with, so a changed permission
  // mode reaches a session only through a restart. A session in the middle of a
  // turn is left alone: restarting it would cut the answer off. The renderer
  // tells the user to restart those once they finish.
  ipcMain.handle(IPC_CHANNELS.PI_APPLY_PERMISSION_MODE, async (): Promise<string[]> => {
    const settings = await loadAppSettings(workspaceManager)
    const workspaces = workspaceManager.getWorkspaces()
    const idleStale = workspaceManager
      .getSessionRuntimes()
      .filter((runtime) => runtimeNeedsPermissionRestart(runtime, settings.permissionMode) && !isRuntimeBusy(runtime.activity))
    await Promise.all(idleStale.map((runtime) => {
      const workspace = workspaces.find((item) => item.id === runtime.workspaceId)
      if (!workspace) throw new Error(t('errors.workspace.notFound', { workspaceId: runtime.workspaceId }))
      return workspaceManager.restartSessionRuntime(runtime.runtimeId, restartStartOptions(workspace.path, {}, settings))
    }))
    return idleStale.map((runtime) => runtime.runtimeId)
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

  // ─── Grill (pi-grill JSON state) ─────────────────────────────────────────

  ipcMain.handle(IPC_CHANNELS.GRILL_LATEST, async (): Promise<string | null> => {
    const activeWs = workspaceManager.getActiveWorkspace()
    if (!activeWs) return null
    const dir = grillProjectDirectory(activeWs.path, grillTempRoot())
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return null
    }
    const files: { mtimeMs: number; raw: string }[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const full = join(dir, name)
      const [info, raw] = await Promise.all([stat(full), readFile(full, 'utf8')])
      files.push({ mtimeMs: info.mtimeMs, raw })
    }
    return newestGrillContent(files)
  })

  async function listGrillFiles(): Promise<{ mtimeMs: number; raw: string; path: string }[]> {
    const root = join(grillTempRoot(), 'grill')
    let projects: string[]
    try {
      projects = await readdir(root)
    } catch {
      return []
    }
    const files: { mtimeMs: number; raw: string; path: string }[] = []
    for (const project of projects) {
      const dir = join(root, project)
      let names: string[]
      try {
        names = await readdir(dir)
      } catch {
        continue
      }
      for (const name of names) {
        if (!name.endsWith('.json')) continue
        const full = join(dir, name)
        try {
          const [info, raw] = await Promise.all([stat(full), readFile(full, 'utf8')])
          files.push({ mtimeMs: info.mtimeMs, raw, path: full })
        } catch {
          continue
        }
      }
    }
    files.sort((left, right) => right.mtimeMs - left.mtimeMs)
    return files
  }

  async function readGrillRaw(content: string): Promise<{ path: string; raw: string; copies: string[] } | null> {
    const matches = (await listGrillFiles()).filter((file) => grillFileContent(file.raw) === content)
    const newest = newestGrillFile(matches, content)
    if (!newest) return null
    return { path: newest.path, raw: newest.raw, copies: matches.map((file) => file.path) }
  }

  ipcMain.handle(IPC_CHANNELS.GRILL_FORM, async (_event, content?: unknown) => {
    const idea = isString(content) && content.trim() ? content : null
    if (!idea) return null
    const file = await readGrillRaw(idea)
    if (!file) return null
    return grillFormFromJson(file.raw)
  })

  ipcMain.handle(IPC_CHANNELS.GRILL_SUBMIT, async (_event, payload?: unknown) => {
    if (!isObject(payload) || !isString(payload.content) || !Array.isArray(payload.answers)) {
      throw new Error('grill submit payload must include content and answers')
    }
    const request = payload as unknown as GrillSubmitRequest
    const answers = request.answers.filter(
      (row) => row && isString(row.questionId) && isString(row.optionValue) && row.questionId.trim() && row.optionValue.trim(),
    )
    if (answers.length === 0) throw new Error('grill submit has no answers')
    const activeWs = workspaceManager.getActiveWorkspace()
    if (!activeWs) throw new Error(t('errors.workspace.noneActive'))
    const file = await readGrillRaw(request.content)
    if (!file) throw new Error('grill interview not found')
    const state = parseGrillStateFile(JSON.parse(file.raw))
    if (!state) throw new Error('invalid grill state file')
    const updated = applyGrillAnswers(state, answers)
    const lines = answers.map((answer) => {
      const question = updated.questions.find((row) => row.id === answer.questionId)
      return { questionId: answer.questionId, label: question?.userChoice ?? answer.optionValue }
    })
    const body = `${JSON.stringify(updated, null, 2)}\n`
    const copies = file.copies.includes(file.path) ? file.copies : [file.path, ...file.copies]
    await Promise.all(copies.map((copy) => writeFile(copy, body, 'utf8')))
    await getActivePi().sendCommand({ type: 'prompt', message: grillAnswersPrompt(lines) })
  })

  ipcMain.handle(IPC_CHANNELS.GRILL_QUESTION, async (_event, content?: unknown) => {
    if (!isString(content)) throw new Error('content must be a string')
    const activeWs = workspaceManager.getActiveWorkspace()
    if (!activeWs) return null
    const jsonPath = grillJsonPath(activeWs.path, content)
    try {
      await access(jsonPath)
    } catch {
      return null
    }
    const raw = await readFile(jsonPath, 'utf8')
    return currentGrillQuestionFromJson(raw)
  })

  ipcMain.handle(IPC_CHANNELS.GRILL_ANSWER, async (_event, payload?: unknown) => {
    if (!isObject(payload) || !isString(payload.content) || !isString(payload.questionId) || !isString(payload.optionValue)) {
      throw new Error('grill answer payload must include content, questionId, and optionValue')
    }
    const request = payload as unknown as GrillAnswerRequest
    const activeWs = workspaceManager.getActiveWorkspace()
    if (!activeWs) throw new Error(t('errors.workspace.noneActive'))
    const jsonPath = grillJsonPath(activeWs.path, request.content)
    const raw = await readFile(jsonPath, 'utf8')
    const state = parseGrillStateFile(JSON.parse(raw))
    if (!state) throw new Error('invalid grill state file')
    const updated = answerGrillState(state, request.questionId, request.optionValue)
    const question = updated.questions.find((row) => row.id === request.questionId)
    const optionLabel = question?.userChoice
    if (!optionLabel) throw new Error('grill answer did not persist')
    await writeFile(jsonPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8')
    const prompt = grillAnswerPrompt(request.questionId, optionLabel)
    await getActivePi().sendCommand({ type: 'prompt', message: prompt })
    return currentGrillQuestion(updated)
  })
}
