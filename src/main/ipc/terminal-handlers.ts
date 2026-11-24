import { randomBytes } from 'crypto'
import { ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc-contracts'
import { assertTrustedSender, isString, isObject } from './validation'
import type { IpcContext } from './context'
import { DEFAULT_TERMINAL_COLS, DEFAULT_TERMINAL_ROWS } from '../terminal-service'

// Upper bound on a renderer-reported column or row count.
const MAX_TERMINAL_DIMENSION = 10000

export function registerTerminalHandlers(ctx: IpcContext): void {
  const { workspaceManager, terminalService, broadcast } = ctx

  function workspace(id: unknown) {
    if (!isString(id)) throw new Error('workspaceId must be a string')
    const result = workspaceManager.getWorkspaces().find((item) => item.id === id)
    if (!result) throw new Error('Unknown terminal workspace')
    return result
  }

  function dimension(value: unknown, fallback: number): number {
    if (value === undefined) return fallback
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > MAX_TERMINAL_DIMENSION) {
      throw new Error('Invalid terminal size')
    }
    return value
  }

  ipcMain.handle(IPC_CHANNELS.TERMINAL_START, async (event, id: unknown, options: unknown) => {
    assertTrustedSender(event)
    const project = workspace(id)
    const opts = isObject(options) ? options : {}
    const shell = opts.shell === 'cmd' ? 'cmd' : 'powershell'
    const sessionId = randomBytes(8).toString('hex')
    return terminalService.start(
      project.id,
      {
        cwd: project.path,
        cols: dimension(opts.cols, DEFAULT_TERMINAL_COLS),
        rows: dimension(opts.rows, DEFAULT_TERMINAL_ROWS),
        shell,
        newSession: opts.newSession === true,
        sessionId,
      },
      (data) => broadcast(IPC_CHANNELS.EVENT_TERMINAL_DATA, { workspaceId: project.id, sessionId, data }),
      (exit) => broadcast(IPC_CHANNELS.EVENT_TERMINAL_EXIT, { ...exit, workspaceId: project.id, sessionId })
    )
  })

  ipcMain.handle(IPC_CHANNELS.TERMINAL_INPUT, async (event, id: unknown, data: unknown, sessionId: unknown) => {
    assertTrustedSender(event)
    const project = workspace(id)
    if (!isString(data)) throw new Error('terminal input must be a string')
    terminalService.write(project.id, data, isString(sessionId) ? sessionId : undefined)
  })

  ipcMain.handle(IPC_CHANNELS.TERMINAL_RESIZE, async (event, id: unknown, size: unknown, sessionId: unknown) => {
    assertTrustedSender(event)
    const project = workspace(id)
    if (!isObject(size)) throw new Error('terminal size must be an object')
    terminalService.resize(
      project.id,
      dimension(size.cols, DEFAULT_TERMINAL_COLS),
      dimension(size.rows, DEFAULT_TERMINAL_ROWS),
      isString(sessionId) ? sessionId : undefined,
    )
  })

  ipcMain.handle(IPC_CHANNELS.TERMINAL_STOP, async (event, id: unknown, sessionId: unknown) => {
    assertTrustedSender(event)
    // Cleanup may arrive after the workspace has already been removed.
    if (!isString(id)) throw new Error('workspaceId must be a string')
    terminalService.stop(id, isString(sessionId) ? sessionId : undefined)
  })
}
