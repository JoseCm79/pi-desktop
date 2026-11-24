import { execFile } from 'node:child_process'
import { ipcMain } from 'electron'
import {
  IPC_CHANNELS,
  type OrchestratorAction,
  type OrchestratorResult,
} from '../../shared/ipc-contracts'
import type { IpcContext } from './context'
import { assertTrustedSender } from './validation'

const COMMANDS: Record<OrchestratorAction, { command: string; args: string[] }> = {
  'cloop-status': { command: 'cloop', args: ['status'] },
  'cloop-tabs': { command: 'cloop', args: ['tabs'] },
  'cloop-open': { command: 'cloop', args: ['open'] },
  'cloop-stop': { command: 'cloop', args: ['stop'] },
  'herdr-tabs': { command: 'herdr', args: ['tab', 'list'] },
}

function run(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd,
        timeout: 20_000,
        windowsHide: true,
        shell: process.platform === 'win32',
        maxBuffer: 512 * 1024,
      },
      (error, stdout, stderr) => {
        const text = `${stdout ?? ''}${stderr ?? ''}`.trim()
        resolve(text || (error ? error.message : '(sin salida)'))
      },
    )
  })
}

export function registerOrchestratorHandlers(ctx: IpcContext): void {
  ipcMain.handle(IPC_CHANNELS.ORCHESTRATOR_RUN, async (event, action: unknown): Promise<OrchestratorResult> => {
    assertTrustedSender(event)
    if (typeof action !== 'string' || !(action in COMMANDS)) {
      return { ok: false, output: 'Acción no permitida.' }
    }
    const workspace = ctx.workspaceManager.getActiveWorkspace()
    if (!workspace?.path) {
      return { ok: false, output: 'Abre un proyecto antes de usar cloop o Herdr.' }
    }
    const spec = COMMANDS[action as OrchestratorAction]
    const output = await run(spec.command, spec.args, workspace.path)
    return { ok: true, output }
  })
}
