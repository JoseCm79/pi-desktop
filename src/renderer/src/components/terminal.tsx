import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Terminal as XTerm, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { useAppStore } from '../store'
import { useAppliedThemeId } from '../hooks'
import { DEFAULT_SETTINGS } from '../../../shared/default-settings'
import { clsx } from 'clsx'
import { useContextMenu, buildTerminalContextMenu } from './context-menu'
import { isNativeClipboardShortcut, usesCtrlClipboardShortcuts } from './terminal-clipboard'
import { ResizeHandle } from './resize-handle'
import { clampTerminalHeight, DEFAULT_TERMINAL_HEIGHT, MAX_TERMINAL_HEIGHT_RATIO } from '../../../shared/terminal-height'
import { TERMINAL_SLOTS, type TerminalSlot } from '../../../shared/terminal-slot'
import type { Translate } from '../../../shared/i18n'
import { shownSlotFor } from '../editor-terminal-state'
import type { TerminalShell } from '../../../shared/ipc-contracts'
import {
  Terminal as TerminalIcon,
  X,
  Maximize2,
  Minimize2,
  Trash2,
} from 'lucide-react'

// Build the xterm color theme from the active app theme's CSS variables so the
// terminal matches whichever theme (dark/light/nord/gruvbox/breeze) is applied.
// Falls back to the dark palette if a variable is missing.
function buildTerminalTheme(): ITheme {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string): string => {
    const value = css.getPropertyValue(name).trim()
    return value || fallback
  }

  const bg = v('--color-app', '#0a0a0a')
  const fg = v('--color-primary', '#d4d4d4')

  return {
    background: bg,
    foreground: fg,
    cursor: fg,
    selectionBackground: v('--cm-selection-bg', '#3b82f666'),
    black: bg,
    red: v('--color-error', '#ef4444'),
    green: v('--color-success', '#22c55e'),
    yellow: v('--color-warning', '#eab308'),
    blue: v('--color-accent', '#3b82f6'),
    magenta: v('--cm-keyword', '#a855f7'),
    cyan: v('--cm-link', '#06b6d4'),
    white: fg,
    brightBlack: v('--color-muted', '#525252'),
    brightRed: v('--color-error', '#f87171'),
    brightGreen: v('--color-success', '#4ade80'),
    brightYellow: v('--color-warning', '#facc15'),
    brightBlue: v('--color-accent', '#60a5fa'),
    brightMagenta: v('--cm-keyword', '#c084fc'),
    brightCyan: v('--cm-link', '#22d3ee'),
    brightWhite: v('--color-secondary', '#ffffff'),
  }
}

// The Terminal Font Size setting, or the unsaved settings draft while the
// Settings view edits it. Falls back to the default.
function selectTerminalFontSize(state: ReturnType<typeof useAppStore.getState>): number {
  return state.settingsDraft.terminalFontSize ?? state.settings?.terminalFontSize ?? DEFAULT_SETTINGS.terminalFontSize
}

// Fit xterm to its container and send the new size to the pty. Skipped while
// the container is hidden (zero size); the resize observer fits it once shown.
function fitAndResize(
  workspaceId: string,
  slot: TerminalSlot,
  container: HTMLElement | null,
  terminal: XTerm,
  fit: FitAddon,
  sessionId?: string | null,
): boolean {
  if (!container?.clientWidth || !container.clientHeight) return false
  fit.fit()
  void window.piDesktop.terminal.resize(workspaceId, terminal.cols, terminal.rows, slot, sessionId ?? undefined).catch(() => {})
  return true
}

interface OpenTerminal {
  id: string
  shell: TerminalShell
  label: string
}

/** What the shell slot shows in the panel header: its sessions and how to switch them. */
interface ShellSessions {
  sessions: OpenTerminal[]
  activeId: string | null
  select(id: string): void
  open(shell: TerminalShell): void
  close(id: string): void
}

function sessionLabel(shell: TerminalShell, existing: readonly { shell: TerminalShell }[]): string {
  const count = existing.filter((item) => item.shell === shell).length + 1
  return shell === 'cmd' ? `cmd ${count}` : `PowerShell ${count}`
}

export function TerminalPanel(): React.JSX.Element {
  const workspaces = useAppStore((state) => state.workspaces)
  const activeId = useAppStore((state) => state.activeWorkspace?.id)
  const open = useAppStore((state) => state.terminalOpen)
  return <>{workspaces.map((workspace) => (
    <ProjectTerminal key={`${workspace.id}:${workspace.path}`} workspaceId={workspace.id}
      visible={open && workspace.id === activeId} />
  ))}</>
}

// Lazy creation, then keep xterm (including scrollback) mounted until project closure.
function ProjectTerminal({ workspaceId, visible }: { workspaceId: string; visible: boolean }): React.JSX.Element | null {
  const [opened, setOpened] = useState(visible)
  useEffect(() => {
    if (visible) setOpened(true)
  }, [visible])
  return opened || visible ? <TerminalFrame workspaceId={workspaceId} visible={visible} /> : null
}

function slotTabLabel(slot: TerminalSlot, t: Translate): string {
  return slot === 'editor' ? t('terminal.tabs.editor') : t('terminal.tabs.shell')
}

// The panel around a workspace's terminals: the shell, and while one runs, a
// terminal editor in its own PTY. A tab strip picks the one shown.
function TerminalFrame({ workspaceId, visible }: { workspaceId: string; visible: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const toggleTerminal = useAppStore((state) => state.toggleTerminal)
  const setShownTerminalSlot = useAppStore((state) => state.setShownTerminalSlot)
  const hasEditor = useAppStore((state) => state.editorTerminalWorkspaces.includes(workspaceId))
  const shownSlot = useAppStore((state) => shownSlotFor(state, workspaceId))

  const [maximized, setMaximized] = useState(false)
  const [height, setHeight] = useState(DEFAULT_TERMINAL_HEIGHT)
  const panelRef = useRef<HTMLDivElement>(null)
  const [programLabels, setProgramLabels] = useState<Partial<Record<TerminalSlot, string>>>({})
  const terminalsRef = useRef<Partial<Record<TerminalSlot, XTerm>>>({})

  const registerTerminal = useCallback((slot: TerminalSlot, terminal: XTerm | null) => {
    if (terminal) terminalsRef.current[slot] = terminal
    else delete terminalsRef.current[slot]
  }, [])
  const setProgramLabel = useCallback((slot: TerminalSlot, label: string) => {
    setProgramLabels((labels) => ({ ...labels, [slot]: label }))
  }, [])

  const [shellSessions, setShellSessions] = useState<ShellSessions | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const sessionProps = { workspaceId, maximized, registerTerminal, setProgramLabel }
  const activeShell = shellSessions?.sessions.find((item) => item.id === shellSessions.activeId)

  return (
    <div
      ref={panelRef}
      // Maximized takes the chat pane's full height, so the chat above it keeps
      // no height but stays mounted. Restore returns to the dragged height.
      style={{
        display: visible ? undefined : 'none',
        ...(maximized ? {} : { height, maxHeight: `${MAX_TERMINAL_HEIGHT_RATIO * 100}%` }),
      }}
      className={clsx(
        'flex min-h-0 shrink-0 flex-col border-t border-border bg-app',
        maximized && 'basis-full'
      )}
    >
      <ResizeHandle axis="y" onResize={(delta) => {
        const panel = panelRef.current
        if (!panel?.parentElement) return
        setHeight(clampTerminalHeight(panel.getBoundingClientRect().height - delta, panel.parentElement.clientHeight))
        setMaximized(false)
      }} />
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1.5">
        <div className="flex items-center gap-2">
          <TerminalIcon size={14} className="text-dim" />
          {hasEditor ? (
            <div role="tablist" aria-label={t('terminal.title')} className="flex items-center gap-1">
              {TERMINAL_SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  role="tab"
                  aria-selected={shownSlot === slot}
                  onClick={() => setShownTerminalSlot(workspaceId, slot)}
                  className={clsx(
                    'rounded px-1.5 py-0.5 text-xs transition-colors',
                    shownSlot === slot ? 'bg-surface-hover text-primary' : 'text-muted hover:text-secondary'
                  )}
                >
                  {slotTabLabel(slot, t)}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-xs text-muted">{t('terminal.title')}</span>
          )}
          {shownSlot === 'shell' && shellSessions ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((value) => !value)}
                className="rounded px-1.5 py-0.5 text-[10px] text-secondary hover:bg-card"
                title={t('terminal.shellTitle')}
                aria-expanded={menuOpen}
                aria-label={t('terminal.sessions')}
              >
                {activeShell?.label ?? t('terminal.powershell')}
              </button>
              {menuOpen && (
                <div className="absolute left-0 top-full z-30 mt-1 w-44 rounded-md border border-border bg-surface py-1 shadow-lg">
                  {shellSessions.sessions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        shellSessions.select(item.id)
                      }}
                      className={clsx(
                        'block w-full truncate px-2 py-1 text-left text-[11px] hover:bg-highlight',
                        item.id === shellSessions.activeId ? 'text-primary' : 'text-secondary',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false)
                      shellSessions.open('powershell')
                    }}
                    className="block w-full px-2 py-1 text-left text-[11px] text-secondary hover:bg-highlight"
                  >
                    {t('terminal.newPowershell')}
                  </button>
                  {window.piDesktop.system.platform === 'win32' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        shellSessions.open('cmd')
                      }}
                      className="block w-full px-2 py-1 text-left text-[11px] text-secondary hover:bg-highlight"
                    >
                      {t('terminal.newCmd')}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!shellSessions.activeId}
                    onClick={() => {
                      setMenuOpen(false)
                      if (shellSessions.activeId) shellSessions.close(shellSessions.activeId)
                    }}
                    className="block w-full px-2 py-1 text-left text-[11px] text-secondary hover:bg-highlight disabled:opacity-40"
                  >
                    {t('terminal.closeSession')}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <span className="text-[10px] text-faint">{programLabels[shownSlot] ?? t('terminal.title')}</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => terminalsRef.current[shownSlot]?.clear()}
            className="rounded p-1 text-faint hover:text-muted transition-colors"
            title={t('terminal.clearTitle')}
            aria-label={t('terminal.clearAriaLabel')}
          >
            <Trash2 size={12} />
          </button>
          <button
            onClick={() => setMaximized(!maximized)}
            className="rounded p-1 text-faint hover:text-muted transition-colors"
            title={maximized ? t('terminal.restoreLabel') : t('terminal.maximizeLabel')}
            aria-label={maximized ? t('terminal.restoreLabel') : t('terminal.maximizeLabel')}
          >
            {maximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          <button
            onClick={toggleTerminal}
            className="rounded p-1 text-faint hover:text-muted transition-colors"
            title={t('terminal.hideTitle')}
            aria-label={t('terminal.hideTitle')}
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <TerminalSession {...sessionProps} slot="shell" visible={visible && shownSlot === 'shell'} onShellSessions={setShellSessions} />
      {hasEditor && <TerminalSession {...sessionProps} slot="editor" visible={visible && shownSlot === 'editor'} />}
    </div>
  )
}

interface TerminalSessionProps {
  workspaceId: string
  slot: TerminalSlot
  visible: boolean
  maximized: boolean
  registerTerminal: (slot: TerminalSlot, terminal: XTerm | null) => void
  setProgramLabel: (slot: TerminalSlot, label: string) => void
  onShellSessions?: (sessions: ShellSessions | null) => void
}

// One PTY slot's xterm. The shell starts when first shown and restarts on a key
// after it exits; it can hold several PowerShell/cmd sessions, painted one at a
// time from their buffers. The editor starts once on mount; its exit closes its tab.
// The editor's PTY is not stopped on unmount: a remount (a changed folder)
// attaches to the running editor, and main stops it with the workspace.
function TerminalSession({
  workspaceId,
  slot,
  visible,
  maximized,
  registerTerminal,
  setProgramLabel,
  onShellSessions,
}: TerminalSessionProps): React.JSX.Element {
  const { i18n } = useTranslation()
  const appliedThemeId = useAppliedThemeId()
  const fontSize = useAppStore(selectTerminalFontSize)
  const closeEditorTerminal = useAppStore((state) => state.closeEditorTerminal)
  const isShell = slot === 'shell'

  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<XTerm | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const runningRef = useRef(false)
  const [sessions, setSessions] = useState<OpenTerminal[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const sessionsRef = useRef<OpenTerminal[]>([])
  const activeIdRef = useRef<string | null>(null)
  const buffersRef = useRef(new Map<string, string>())
  const paintingRef = useRef(false)
  const { show: showContextMenu, ContextMenuComponent: TerminalContextMenu } = useContextMenu()

  const setSessionList = useCallback((next: OpenTerminal[]) => {
    sessionsRef.current = next
    setSessions(next)
  }, [])

  const paintSession = useCallback((id: string, terminal: XTerm): void => {
    paintingRef.current = true
    activeIdRef.current = id
    setActiveId(id)
    terminal.reset()
    const first = buffersRef.current.get(id) ?? ''
    if (first) terminal.write(first)
    const grown = buffersRef.current.get(id) ?? ''
    if (grown.length > first.length) terminal.write(grown.slice(first.length))
    paintingRef.current = false
    const fit = fitRef.current
    if (fit) fitAndResize(workspaceId, slot, containerRef.current, terminal, fit, id)
  }, [workspaceId, slot])

  // The first call reuses this slot's program. `asNew` starts another shell session.
  const startProgram = useCallback(async (shell: TerminalShell = 'powershell', asNew = false): Promise<void> => {
    const terminal = terminalRef.current
    const fit = fitRef.current
    if (!terminal || !fit || (!asNew && runningRef.current)) return
    runningRef.current = true
    fit.fit()
    try {
      const result = await window.piDesktop.terminal.start(workspaceId, {
        cols: terminal.cols,
        rows: terminal.rows,
        slot,
        ...(isShell ? { shell, newSession: asNew } : {}),
      })
      if (terminalRef.current !== terminal) return
      setProgramLabel(slot, result.shell.split(/[\\/]/).pop() ?? result.shell)
      if (!isShell) return
      const known = sessionsRef.current.find((item) => item.id === result.sessionId)
      if (!known) {
        setSessionList([
          ...sessionsRef.current,
          { id: result.sessionId, shell, label: sessionLabel(shell, sessionsRef.current) },
        ])
      }
      paintSession(result.sessionId, terminal)
    } catch (err) {
      if (terminalRef.current !== terminal) return
      runningRef.current = sessionsRef.current.length > 0
      if (!isShell) {
        closeEditorTerminal(workspaceId)
        return
      }
      terminal.writeln(`Failed to start terminal: ${err instanceof Error ? err.message : String(err)}`)
    }
  }, [workspaceId, slot, isShell, setProgramLabel, closeEditorTerminal, paintSession, setSessionList])

  const closeSession = useCallback(async (id: string): Promise<void> => {
    await window.piDesktop.terminal.stop(workspaceId, slot, id).catch(() => {})
    buffersRef.current.delete(id)
    const next = sessionsRef.current.filter((item) => item.id !== id)
    setSessionList(next)
    const terminal = terminalRef.current
    if (!terminal || activeIdRef.current !== id) return
    if (next[0]) {
      paintSession(next[0].id, terminal)
      runningRef.current = true
      return
    }
    activeIdRef.current = null
    setActiveId(null)
    runningRef.current = false
    terminal.reset()
  }, [workspaceId, slot, paintSession, setSessionList])

  useEffect(() => {
    if (!isShell || !onShellSessions) return
    onShellSessions({
      sessions,
      activeId,
      select: (id) => {
        const terminal = terminalRef.current
        if (terminal && id !== activeIdRef.current) paintSession(id, terminal)
      },
      open: (shell) => void startProgram(shell, sessionsRef.current.length > 0),
      close: (id) => void closeSession(id),
    })
  }, [isShell, onShellSessions, sessions, activeId, paintSession, startProgram, closeSession])

  useEffect(() => {
    if (!onShellSessions) return
    return () => onShellSessions(null)
  }, [onShellSessions])

  useEffect(() => {
    if (!containerRef.current) return

    const terminal = new XTerm({
      cursorBlink: true,
      convertEol: true,
      fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace",
      // Later changes are applied live by the font size effect below.
      fontSize: selectTerminalFontSize(useAppStore.getState()),
      theme: buildTerminalTheme(),
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.loadAddon(new WebLinksAddon())
    terminal.open(containerRef.current)
    const platform = window.piDesktop.system.platform
    terminal.attachCustomKeyEventHandler(
      (event) => !isNativeClipboardShortcut(event, platform, terminal.hasSelection())
    )

    terminalRef.current = terminal
    fitRef.current = fit
    registerTerminal(slot, terminal)

    const dataDisposable = terminal.onData((data) => {
      if (!runningRef.current || (isShell && !activeIdRef.current)) {
        // With no shell (e.g. after `exit`), the next key starts a new one.
        // That key only restarts: it is not sent to the new shell.
        if (isShell) void startProgram()
        return
      }
      void window.piDesktop.terminal.input(workspaceId, data, slot, activeIdRef.current ?? undefined).catch(() => {})
    })
    const outputCleanup = window.piDesktop.terminal.onData((event) => {
      if (event.workspaceId !== workspaceId || event.slot !== slot) return
      if (!isShell) {
        terminal.write(event.data)
        return
      }
      if (!event.sessionId) return
      const prior = buffersRef.current.get(event.sessionId) ?? ''
      buffersRef.current.set(event.sessionId, (prior + event.data).slice(-200_000))
      if (!paintingRef.current && activeIdRef.current === event.sessionId) terminal.write(event.data)
    })
    const exitCleanup = window.piDesktop.terminal.onExit((event) => {
      if (event.workspaceId !== workspaceId || event.slot !== slot) return
      if (!isShell) {
        runningRef.current = false
        closeEditorTerminal(workspaceId)
        return
      }
      if (!event.sessionId) return
      buffersRef.current.delete(event.sessionId)
      const next = sessionsRef.current.filter((item) => item.id !== event.sessionId)
      setSessionList(next)
      if (activeIdRef.current !== event.sessionId) return
      if (next[0]) {
        paintSession(next[0].id, terminal)
        return
      }
      activeIdRef.current = null
      setActiveId(null)
      runningRef.current = false
      terminal.writeln('')
      terminal.writeln(`[process exited with code ${event.exitCode}]`)
      terminal.writeln(i18n.t('terminal.restartHint'))
    })

    const container = containerRef.current
    const observer = new ResizeObserver(() => fitAndResize(workspaceId, slot, container, terminal, fit, activeIdRef.current))
    observer.observe(container)

    return () => {
      observer.disconnect()
      dataDisposable.dispose()
      outputCleanup()
      exitCleanup()
      if (isShell) void window.piDesktop.terminal.stop(workspaceId, slot).catch(() => {})
      runningRef.current = false
      registerTerminal(slot, null)
      terminal.dispose()
      terminalRef.current = null
      fitRef.current = null
    }
  }, [workspaceId, slot, isShell, startProgram, registerTerminal, closeEditorTerminal, paintSession, setSessionList, i18n])

  // Start the shell when the panel is shown. A shell that exited (e.g. the
  // user typed `exit`) also starts fresh the next time the panel is shown.
  // The editor starts once, as soon as it mounts.
  const startNow = isShell ? visible : true
  useEffect(() => {
    if (!startNow || runningRef.current) return
    const timer = window.setTimeout(() => void startProgram(), 0)
    return () => window.clearTimeout(timer)
  }, [startNow, startProgram])

  useEffect(() => {
    if (!visible) return
    const timer = window.setTimeout(() => {
      const terminal = terminalRef.current
      const fit = fitRef.current
      if (terminal && fit && fitAndResize(workspaceId, slot, containerRef.current, terminal, fit, activeIdRef.current)) terminal.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [visible, maximized, workspaceId, slot])

  // Apply Terminal Font Size changes live, then refit so the pty size matches.
  useEffect(() => {
    const terminal = terminalRef.current
    const fit = fitRef.current
    if (!terminal || !fit || terminal.options.fontSize === fontSize) return
    terminal.options.fontSize = fontSize
    fitAndResize(workspaceId, slot, containerRef.current, terminal, fit, activeIdRef.current)
  }, [fontSize, workspaceId, slot])

  // Recolor the live terminal when the app theme changes, without recreating it.
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.options.theme = buildTerminalTheme()
    }
  }, [appliedThemeId])

  return (
    <div
      style={{ display: visible ? undefined : 'none' }}
      className="flex min-h-0 flex-1 overflow-hidden p-2"
    >
      <div
        ref={containerRef}
        className="min-h-0 min-w-0 flex-1"
        onContextMenu={(e) => {
          const terminal = terminalRef.current
          if (terminal) {
            showContextMenu(
              e,
              buildTerminalContextMenu(terminal, usesCtrlClipboardShortcuts(window.piDesktop.system.platform))
            )
          }
        }}
      />
      {TerminalContextMenu}
    </div>
  )
}
