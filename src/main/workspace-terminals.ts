import type { TerminalService } from './terminal-service'
import type { TerminalStartResult } from '../shared/ipc-contracts'

type Terminal = Pick<TerminalService, 'start' | 'write' | 'resize' | 'stop'>

interface Entry {
  service: Terminal
  result: TerminalStartResult
  sessionId: string
}

/** Owns one or more PTYs per workspace, independently of the visible panel. */
export class WorkspaceTerminals {
  private entries = new Map<string, Entry[]>()
  private focused = new Map<string, string>()
  private sequence = 0

  constructor(private readonly create: () => Terminal) {}

  start(workspaceId: string, ...[options, onData, onExit]: Parameters<TerminalService['start']>): TerminalStartResult {
    const list = this.entries.get(workspaceId) ?? []
    if (!options.newSession && list.length > 0) {
      return (list.find((entry) => entry.sessionId === this.focused.get(workspaceId)) ?? list[0]).result
    }
    const sessionId = options.sessionId && /^[A-Za-z0-9_-]{1,40}$/.test(options.sessionId)
      ? options.sessionId
      : `t${++this.sequence}`
    const service = this.create()
    let started: Omit<TerminalStartResult, 'sessionId'>
    try {
      started = service.start(options, onData, (event) => {
        const current = this.entries.get(workspaceId) ?? []
        if (!current.some((entry) => entry.service === service)) {
          onExit(event)
          return
        }
        const next = current.filter((entry) => entry.service !== service)
        if (next.length > 0) {
          this.entries.set(workspaceId, next)
          if (this.focused.get(workspaceId) === sessionId) this.focused.set(workspaceId, next[0].sessionId)
        } else {
          this.entries.delete(workspaceId)
          this.focused.delete(workspaceId)
        }
        onExit(event)
      })
    } catch (error) {
      throw error
    }
    const result: TerminalStartResult = { ...started, sessionId }
    const next = [...(this.entries.get(workspaceId) ?? []), { service, result, sessionId }]
    this.entries.set(workspaceId, next)
    this.focused.set(workspaceId, sessionId)
    return result
  }

  write(workspaceId: string, data: string, sessionId?: string): void {
    this.entry(workspaceId, sessionId)?.service.write(data)
  }

  resize(workspaceId: string, cols: number, rows: number, sessionId?: string): void {
    this.entry(workspaceId, sessionId)?.service.resize(cols, rows)
  }

  /** Stop one session, or every session of the workspace when no id is given. */
  stop(workspaceId: string, sessionId?: string): void {
    const list = this.entries.get(workspaceId) ?? []
    const targets = sessionId ? list.filter((entry) => entry.sessionId === sessionId) : list
    const remaining = sessionId ? list.filter((entry) => entry.sessionId !== sessionId) : []
    if (remaining.length > 0) {
      this.entries.set(workspaceId, remaining)
      if (!remaining.some((entry) => entry.sessionId === this.focused.get(workspaceId))) {
        this.focused.set(workspaceId, remaining[0].sessionId)
      }
    } else {
      this.entries.delete(workspaceId)
      this.focused.delete(workspaceId)
    }
    for (const entry of targets) entry.service.stop()
  }

  stopAll(): void {
    for (const id of [...this.entries.keys()]) this.stop(id)
  }

  private entry(workspaceId: string, sessionId?: string): Entry | undefined {
    const list = this.entries.get(workspaceId) ?? []
    if (sessionId) return list.find((entry) => entry.sessionId === sessionId)
    return list.find((entry) => entry.sessionId === this.focused.get(workspaceId)) ?? list[0]
  }
}
