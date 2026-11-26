import type { TerminalService } from './terminal-service'
import type { TerminalProgram } from './terminal-program'
import type { TerminalStartResult } from '../shared/ipc-contracts'

type Terminal = Pick<TerminalService, 'start' | 'write' | 'resize' | 'stop'>

export const NO_EDITOR_PROGRAM_ERROR = 'No editor is waiting to start'

interface Entry {
  service: Terminal
  result: TerminalStartResult
  sessionId: string
}

/** Owns one or more PTYs per terminal key, independently of the visible panel. */
export class WorkspaceTerminals {
  private entries = new Map<string, Entry[]>()
  private focused = new Map<string, string>()
  // Programs waiting for their slot's first start; the newest one wins.
  private pendingPrograms = new Map<string, TerminalProgram>()
  private sequence = 0

  /**
   * `requiresProgram` names the keys that never start the default shell: they
   * start only a program `prepare` saved for them.
   */
  constructor(
    private readonly create: () => Terminal,
    private readonly requiresProgram: (key: string) => boolean = () => false,
  ) {}

  /** Save the program the next start of `key` runs. */
  prepare(key: string, program: TerminalProgram): void {
    this.pendingPrograms.set(key, program)
  }

  isRunning(key: string): boolean {
    return (this.entries.get(key)?.length ?? 0) > 0
  }

  start(key: string, ...[options, onData, onExit]: Parameters<TerminalService['start']>): TerminalStartResult {
    const list = this.entries.get(key) ?? []
    if (!options.newSession && list.length > 0) {
      return (list.find((entry) => entry.sessionId === this.focused.get(key)) ?? list[0]).result
    }
    const program = this.pendingPrograms.get(key)
    if (!program && this.requiresProgram(key)) throw new Error(NO_EDITOR_PROGRAM_ERROR)
    const sessionId = options.sessionId && /^[A-Za-z0-9_-]{1,40}$/.test(options.sessionId)
      ? options.sessionId
      : `t${++this.sequence}`
    const service = this.create()
    // Drop a shell that exited on its own (e.g. `exit`), so the next start
    // spawns a fresh one instead of returning the dead entry.
    const started = service.start(options, onData, (event) => {
      const current = this.entries.get(key) ?? []
      if (current.some((entry) => entry.service === service)) this.forget(key, current.filter((entry) => entry.service !== service))
      onExit(event)
    }, program)
    this.pendingPrograms.delete(key)
    const result: TerminalStartResult = { ...started, sessionId }
    this.entries.set(key, [...(this.entries.get(key) ?? []), { service, result, sessionId }])
    this.focused.set(key, sessionId)
    return result
  }

  write(key: string, data: string, sessionId?: string): void {
    this.entry(key, sessionId)?.service.write(data)
  }

  resize(key: string, cols: number, rows: number, sessionId?: string): void {
    this.entry(key, sessionId)?.service.resize(cols, rows)
  }

  /** Stop one session, or every session of the key when no id is given. */
  stop(key: string, sessionId?: string): void {
    const list = this.entries.get(key) ?? []
    const targets = sessionId ? list.filter((entry) => entry.sessionId === sessionId) : list
    this.forget(key, sessionId ? list.filter((entry) => entry.sessionId !== sessionId) : [])
    if (!sessionId) this.pendingPrograms.delete(key)
    for (const entry of targets) entry.service.stop()
  }

  stopAll(): void {
    for (const key of [...this.entries.keys()]) this.stop(key)
    this.pendingPrograms.clear()
  }

  private forget(key: string, remaining: Entry[]): void {
    if (remaining.length === 0) {
      this.entries.delete(key)
      this.focused.delete(key)
      return
    }
    this.entries.set(key, remaining)
    if (!remaining.some((entry) => entry.sessionId === this.focused.get(key))) {
      this.focused.set(key, remaining[0].sessionId)
    }
  }

  private entry(key: string, sessionId?: string): Entry | undefined {
    const list = this.entries.get(key) ?? []
    if (sessionId) return list.find((entry) => entry.sessionId === sessionId)
    return list.find((entry) => entry.sessionId === this.focused.get(key)) ?? list[0]
  }
}
