import { useEffect } from 'react'
import { useAppStore } from '../store'
import { isHomeWorkspace, useHomePath } from '../utils/home-workspace'
import { activeShortcuts } from '../utils/app-shortcuts'
import { formatShortcut } from '../../../shared/keyboard-shortcuts'
import { useTranslation } from 'react-i18next'
import { clsx } from 'clsx'
import { FolderTree, GitCompare, Globe, ListChecks, Terminal, ShieldCheck } from 'lucide-react'
import { countRunningSubagentTasks } from '../../../shared/subagent-task'

export function ChatToolRail(): React.JSX.Element {
  const { t } = useTranslation()
  const reviewOpen = useAppStore((state) => state.reviewOpen)
  const terminalOpen = useAppStore((state) => state.terminalOpen)
  const sidePanel = useAppStore((state) => state.chatSidePanel)
  const diffShortcut = useAppStore((state) => activeShortcuts(state).diff)
  const setSidePanel = useAppStore((state) => state.setChatSidePanel)
  const activeWorkspace = useAppStore((state) => state.activeWorkspace)
  const homePath = useHomePath()
  const homeTreeOff = isHomeWorkspace(activeWorkspace, homePath)
  const runningSubagents = useAppStore((state) => countRunningSubagentTasks(state.subagentTasks))

  useEffect(() => {
    if (homeTreeOff && sidePanel === 'files') void setSidePanel(null)
  }, [homeTreeOff, sidePanel, setSidePanel])

  return (
    <nav className="flex w-10 shrink-0 flex-col items-center gap-1 border-l border-border bg-app py-2">
      <RailButton
        icon={<ShieldCheck size={16} />}
        active={reviewOpen}
        onClick={() => useAppStore.getState().toggleReview()}
        title={t('chat.toolbar.reviewPanel')}
      />
      <RailButton
        icon={<FolderTree size={16} />}
        active={sidePanel === 'files'}
        disabled={homeTreeOff}
        onClick={() => {
          if (homeTreeOff) return
          void setSidePanel(sidePanel === 'files' ? null : 'files')
        }}
        title={homeTreeOff ? t('chat.toolbar.fileTreeHome') : t('chat.toolbar.fileTree')}
      />
      <RailButton
        icon={<GitCompare size={16} />}
        active={sidePanel === 'diff'}
        onClick={() => void setSidePanel(sidePanel === 'diff' ? null : 'diff')}
        title={diffShortcut
          ? t('settings.shortcuts.actionWithShortcut', { action: t('chat.toolbar.diffViewer'), shortcut: formatShortcut(diffShortcut, window.piDesktop.system.platform) })
          : t('chat.toolbar.diffViewer')}
      />
      <RailButton
        icon={<ListChecks size={16} />}
        active={sidePanel === 'tasks'}
        onClick={() => void setSidePanel(sidePanel === 'tasks' ? null : 'tasks')}
        title={t('chat.toolbar.subagents')}
        badge={runningSubagents}
        badgeLabel={t('chat.toolbar.subagentsRunning', { count: runningSubagents })}
      />
      <RailButton
        icon={<Globe size={16} />}
        active={sidePanel === 'browser'}
        onClick={() => void setSidePanel(sidePanel === 'browser' ? null : 'browser')}
        title={t('chat.toolbar.browser')}
      />
      <RailButton
        icon={<Terminal size={16} />}
        active={terminalOpen}
        onClick={() => useAppStore.getState().toggleTerminal()}
        title={t('chat.toolbar.terminal')}
      />
    </nav>
  )
}

function RailButton({
  icon,
  active,
  disabled,
  onClick,
  title,
  badge,
  badgeLabel,
}: {
  icon: React.ReactNode
  active: boolean
  disabled?: boolean
  onClick: () => void
  title: string
  badge?: number
  /** Spoken instead of `title` while the badge shows, so the count is not visual only. */
  badgeLabel?: string
}): React.JSX.Element {
  const showBadge = badge !== undefined && badge > 0
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-label={showBadge && badgeLabel ? badgeLabel : title}
      className={clsx(
        'relative flex h-8 w-8 items-center justify-center rounded-md transition-colors',
        disabled && 'cursor-not-allowed opacity-40',
        active
          ? 'bg-card text-primary before:absolute before:-right-1 before:top-1.5 before:bottom-1.5 before:w-0.5 before:rounded-full before:bg-accent'
          : 'text-dim hover:bg-highlight hover:text-secondary',
        disabled && 'hover:bg-transparent hover:text-dim'
      )}
      title={title}
    >
      {icon}
      {showBadge && (
        <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent-bg px-0.5 text-[9px] font-semibold leading-none text-accent-fg tabular-nums">
          {badge}
        </span>
      )}
    </button>
  )
}
