import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { GitBranch, Loader2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { t } from '../../../shared/i18n'
import type { GitConveyorStatus } from '../../../shared/ipc-contracts'
import { useAppStore } from '../store'
import { withGitOperation } from '../utils/git-operation'
import { formatIpcError } from '../utils/ipc-error'
import { createStaleGuard } from '../utils/stale-guard'
import { isImeComposing } from '../utils/ime-composing'

/**
 * Value of the "New branch" item in the branch menu. A colon can never be part
 * of a Git branch name, so it cannot collide with a real branch.
 */
export const NEW_BRANCH_OPTION_VALUE = ':new-branch'

/** Remote rows in the branch menu. A colon cannot appear in a Git branch name. */
export const REMOTE_BRANCH_OPTION_PREFIX = ':remote:'

/**
 * Create a branch from the current HEAD on the workspace the user is looking
 * at and switch to it. Unsaved editor text and uncommitted changes stay as
 * they are: the files do not change.
 */
export async function createProjectBranch(workspaceId: string, name: string): Promise<GitConveyorStatus> {
  const branch = name.trim()
  if (!branch) throw new Error(t('conveyor.branches.nameRequired'))
  return withGitOperation(async () => {
    if (useAppStore.getState().activeWorkspace?.id !== workspaceId) {
      throw new Error(t('conveyor.errors.workspaceChanged'))
    }
    const result = await window.piDesktop.git.createBranch(workspaceId, branch)
    if (!result.ok) throw new Error(result.error)
    return result.status
  })
}

export async function switchProjectBranch(workspaceId: string, branch: string, remote = false): Promise<GitConveyorStatus | null> {
  const assertWorkspace = (): void => {
    if (useAppStore.getState().activeWorkspace?.id !== workspaceId) {
      throw new Error(t('conveyor.errors.workspaceChanged'))
    }
  }
  return withGitOperation(async () => {
    assertWorkspace()
    const state = useAppStore.getState()
    if (state.editorDirty) throw new Error(t('conveyor.branches.saveEditor'))
    if (state.previewTarget && !(await state.setPreviewTarget(null))) return null
    assertWorkspace()
    if (useAppStore.getState().editorDirty) throw new Error(t('conveyor.branches.saveEditor'))
    const result = remote
      ? await window.piDesktop.git.switchRemote(workspaceId, branch)
      : await window.piDesktop.git.switchBranch(workspaceId, branch)
    if (!result.ok) throw new Error(result.error)
    return result.status
  })
}

export function ProjectBranchSelector({ workspaceId }: { workspaceId: string }): React.JSX.Element | null {
  const { t } = useTranslation()
  const [repository, setRepository] = useState<{
    branch: string | null
    head: string
    branches: string[]
    remotes: string[]
    hasUpstream: boolean
    ahead: number
    behind: number
  } | null>(null)
  const [gitAction, setGitAction] = useState<'pull' | 'push' | 'merge' | 'clone' | 'resolve' | 'finish' | null>(null)
  const [panel, setPanel] = useState<'merge' | 'clone' | 'conflicts' | null>(null)
  const [mergeState, setMergeState] = useState<{ merging: boolean; paths: string[]; message: string }>({ merging: false, paths: [], message: '' })
  const [commitMessage, setCommitMessage] = useState('')
  const messageEdited = useRef(false)
  const [mergeTarget, setMergeTarget] = useState('')
  const [cloneUrl, setCloneUrl] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const mounted = useRef(false)
  const guard = useRef(createStaleGuard())
  const [loadError, setLoadError] = useState<string | null>(null)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const error = switchError ?? loadError
  /** The inline "New branch" form: the typed name and the last refusal. */
  const [newBranch, setNewBranch] = useState<{ name: string; error: string | null } | null>(null)
  const newBranchInputId = useId()

  const sameWorkspace = useCallback((): boolean =>
    mounted.current && useAppStore.getState().activeWorkspace?.id === workspaceId, [workspaceId])

  const refresh = useCallback(async (): Promise<void> => {
    const isCurrent = guard.current.begin()
    setLoading(true)
    try {
      const [status, branches, remotes, conflicts] = await Promise.all([
        window.piDesktop.git.status(),
        window.piDesktop.git.localBranches(),
        window.piDesktop.git.remoteBranches(),
        window.piDesktop.git.conflicts(),
      ])
      if (!isCurrent() || !sameWorkspace()) return
      setMergeState(conflicts)
      if (!conflicts.merging) messageEdited.current = false
      if (!messageEdited.current) setCommitMessage(conflicts.message)
      setRepository({
        branch: status.branch,
        head: status.head,
        branches,
        remotes,
        hasUpstream: status.hasUpstream,
        ahead: status.ahead,
        behind: status.behind,
      })
      setLoadError(null)
    } catch (err) {
      if (isCurrent() && sameWorkspace()) setLoadError(formatIpcError(err))
    } finally {
      if (isCurrent() && sameWorkspace()) setLoading(false)
    }
  }, [sameWorkspace])

  useEffect(() => {
    if (mergeState.paths.length > 0) setPanel((current) => current ?? 'conflicts')
  }, [mergeState.paths.length])

  useEffect(() => {
    mounted.current = true
    const load = (): void => { void refresh() }
    load()
    window.addEventListener('focus', load)
    const unsubscribe = window.piDesktop.onFileChange(load)
    const requests = guard.current
    return () => {
      mounted.current = false
      requests.begin()
      unsubscribe()
      window.removeEventListener('focus', load)
    }
  }, [refresh])

  const createBranch = async (): Promise<void> => {
    if (busyRef.current || !newBranch) return
    busyRef.current = true
    setBusy(true)
    setSwitchError(null)
    try {
      await createProjectBranch(workspaceId, newBranch.name)
      if (sameWorkspace()) setNewBranch(null)
    } catch (err) {
      if (sameWorkspace()) setNewBranch((current) => current && { ...current, error: formatIpcError(err) })
    } finally {
      if (sameWorkspace()) {
        await refresh()
        setBusy(false)
      }
      busyRef.current = false
    }
  }

  const runGitAction = async (action: 'pull' | 'push' | 'merge' | 'clone' | 'resolve' | 'finish', work: () => Promise<unknown>): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setGitAction(action)
    setSwitchError(null)
    try {
      await work()
      if (sameWorkspace() && action !== 'resolve') setPanel(null)
    } catch (err) {
      if (sameWorkspace()) setSwitchError(formatIpcError(err))
    } finally {
      if (sameWorkspace()) {
        await refresh()
        setBusy(false)
        setGitAction(null)
      }
      busyRef.current = false
    }
  }

  const switchBranch = async (branch: string): Promise<void> => {
    if (branch === NEW_BRANCH_OPTION_VALUE) {
      setSwitchError(null)
      setPanel(null)
      setNewBranch({ name: '', error: null })
      return
    }
    const remote = branch.startsWith(REMOTE_BRANCH_OPTION_PREFIX)
    const name = remote ? branch.slice(REMOTE_BRANCH_OPTION_PREFIX.length) : branch
    if (busyRef.current || (!remote && name === repository?.branch)) return
    busyRef.current = true
    setBusy(true)
    setSwitchError(null)
    try {
      await switchProjectBranch(workspaceId, name, remote)
    } catch (err) {
      if (sameWorkspace()) setSwitchError(formatIpcError(err))
    } finally {
      if (sameWorkspace()) {
        await refresh()
        setBusy(false)
      }
      busyRef.current = false
    }
  }

  // An unborn branch (a new or freshly cloned empty repository) has a name but no HEAD yet.
  const hasRepository = repository && (repository.branch !== null || repository.head !== '')
  if (!hasRepository && !error) return null

  const currentBranch = repository?.branch ?? t('conveyor.detachedBranch')
  const sync = repository
    ? `${repository.ahead > 0 ? ` ↑${repository.ahead}` : ''}${repository.behind > 0 ? ` ↓${repository.behind}` : ''}`
    : ''
  const mergeBranches = repository?.branches.filter((branch) => branch !== repository.branch) ?? []
  const gitButton = 'shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted hover:bg-surface-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <div className="relative flex min-w-0 items-center gap-1 text-dim">
      {hasRepository && (
        <>
          <label className="flex min-w-0 items-center gap-1" title={t('statusBar.gitBranch', { branch: `${currentBranch}${sync}` })}>
            {busy ? <Loader2 size={11} className="animate-spin" /> : <GitBranch size={11} />}
            <select
              aria-label={t('conveyor.branches.label')}
              title={t('conveyor.branches.description')}
              value={repository.branch ?? ''}
              onChange={(event) => void switchBranch(event.target.value)}
              disabled={loading || busy || !!loadError}
              className="field-sizing-content max-w-48 rounded bg-app py-0.5 text-xs text-dim outline-none hover:text-secondary focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!repository.branch && <option value="" disabled>{t('conveyor.detachedBranch')}</option>}
              <optgroup label={t('conveyor.branches.local')}>
                {repository.branch && !repository.branches.includes(repository.branch) && <option value={repository.branch}>{repository.branch}</option>}
                {repository.branches.map((branch) => <option key={branch} value={branch}>{branch}</option>)}
                <option value={NEW_BRANCH_OPTION_VALUE}>{t('conveyor.branches.newBranchOption')}</option>
              </optgroup>
              {repository.remotes.length > 0 && (
                <optgroup label={t('conveyor.branches.remote')}>
                  {repository.remotes.map((branch) => (
                    <option key={branch} value={`${REMOTE_BRANCH_OPTION_PREFIX}${branch}`}>{branch}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {sync && <span className="shrink-0 text-[10px] text-muted">{sync.trim()}</span>}
          <button
            type="button"
            className={gitButton}
            disabled={busy || !repository.branch || !repository.hasUpstream}
            title={t('conveyor.pullButtonTitle')}
            onClick={() => void runGitAction('pull', () => window.piDesktop.git.pull())}
          >
            {t('conveyor.pull')}
          </button>
          <button
            type="button"
            className={gitButton}
            disabled={busy || !repository.branch || mergeState.merging}
            title={mergeState.merging ? t('conveyor.conflicts.pushAfterCommit') : repository.hasUpstream ? t('conveyor.pushButtonTitle') : t('conveyor.publishButtonTitle')}
            onClick={() => void runGitAction('push', () => window.piDesktop.git.push())}
          >
            {repository.hasUpstream ? t('conveyor.push') : t('conveyor.publish')}
          </button>
          <button
            type="button"
            className={gitButton}
            disabled={busy || !repository.branch || mergeBranches.length === 0}
            title={t('conveyor.branches.mergeTitle')}
            onClick={() => {
              setNewBranch(null)
              setMergeTarget(mergeBranches[0] ?? '')
              setPanel('merge')
            }}
          >
            {t('conveyor.branches.merge')}
          </button>
          {mergeState.merging && (
            <button
              type="button"
              className={`${gitButton} border-warning text-warning`}
              disabled={busy}
              title={t('conveyor.conflicts.title')}
              onClick={() => {
                setNewBranch(null)
                setPanel('conflicts')
              }}
            >
              {mergeState.paths.length > 0
                ? t('conveyor.conflicts.open', { count: mergeState.paths.length })
                : t('conveyor.conflicts.finish')}
            </button>
          )}
          <button
            type="button"
            className={gitButton}
            disabled={busy}
            title={t('conveyor.clone.title')}
            onClick={() => {
              setNewBranch(null)
              setPanel('clone')
            }}
          >
            {t('conveyor.clone.label')}
          </button>
        </>
      )}
      {newBranch && (
        <form
          aria-label={t('conveyor.branches.newBranchTitle')}
          className="absolute bottom-full left-0 z-50 mb-2 w-80 max-w-[80vw] rounded-lg border border-border-strong bg-surface p-3 text-xs shadow-lg"
          onSubmit={(event) => {
            event.preventDefault()
            void createBranch()
          }}
        >
          <label htmlFor={newBranchInputId} className="text-muted">{t('conveyor.branches.newBranchTitle')}</label>
          <input
            id={newBranchInputId}
            autoFocus
            value={newBranch.name}
            onChange={(event) => setNewBranch({ name: event.target.value, error: null })}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !isImeComposing(event.nativeEvent)) {
                event.preventDefault()
                setNewBranch(null)
              }
            }}
            placeholder={t('conveyor.branches.newBranchPlaceholder')}
            spellCheck={false}
            className="mt-1 w-full rounded border border-border-strong bg-app px-2 py-1 font-mono text-xs text-primary outline-none focus:border-focus"
          />
          <p className="mt-1 text-[11px] text-faint">
            {t('conveyor.branches.newBranchHint', { branch: repository?.branch ?? t('conveyor.detachedBranch') })}
          </p>
          {newBranch.error && <p role="alert" className="mt-1 whitespace-pre-wrap break-words text-[11px] text-error">{newBranch.error}</p>}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setNewBranch(null)} className="rounded border border-border px-2 py-1 text-muted hover:bg-surface-hover hover:text-primary">
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={busy || !newBranch.name.trim()}
              className="rounded bg-accent px-2 py-1 font-medium text-white hover:bg-accent/90 disabled:cursor-default disabled:opacity-50 disabled:hover:bg-accent"
            >
              {t('conveyor.branches.createBranch')}
            </button>
          </div>
        </form>
      )}
      {panel === 'merge' && repository?.branch && (
        <form
          aria-label={t('conveyor.branches.mergeTitle')}
          className="absolute bottom-full left-0 z-50 mb-2 w-80 max-w-[80vw] rounded-lg border border-border-strong bg-surface p-3 text-xs shadow-lg"
          onSubmit={(event) => {
            event.preventDefault()
            void runGitAction('merge', () => window.piDesktop.git.merge(mergeTarget))
          }}
        >
          <p className="text-muted">{t('conveyor.branches.mergeInto', { branch: mergeTarget, current: repository.branch })}</p>
          <select
            value={mergeTarget}
            onChange={(event) => setMergeTarget(event.target.value)}
            className="mt-1 w-full rounded border border-border-strong bg-app px-2 py-1 text-xs text-primary outline-none focus:border-focus"
          >
            {mergeBranches.map((branch) => <option key={branch} value={branch}>{branch}</option>)}
          </select>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setPanel(null)} className="rounded border border-border px-2 py-1 text-muted hover:bg-surface-hover hover:text-primary">
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={busy || !mergeTarget} className="rounded bg-accent px-2 py-1 font-medium text-white hover:bg-accent/90 disabled:opacity-50">
              {t('conveyor.branches.mergeAction')}
            </button>
          </div>
        </form>
      )}
      {panel === 'conflicts' && mergeState.merging && (
        <div
          aria-label={t('conveyor.conflicts.title')}
          className="absolute bottom-full left-0 z-50 mb-2 w-96 max-w-[80vw] rounded-lg border border-border-strong bg-surface p-3 text-xs shadow-lg"
        >
          <p className="text-muted">{mergeState.paths.length > 0 ? t('conveyor.conflicts.title') : t('conveyor.conflicts.ready')}</p>
          <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto">
            {mergeState.paths.map((filePath) => (
              <li key={filePath} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-mono" title={filePath}>{filePath}</span>
                <button
                  type="button"
                  className={gitButton}
                  disabled={busy}
                  title={t('conveyor.conflicts.currentTitle')}
                  onClick={() => void runGitAction('resolve', () => window.piDesktop.git.resolveConflict(filePath, 'current'))}
                >
                  {t('conveyor.conflicts.current')}
                </button>
                <button
                  type="button"
                  className={gitButton}
                  disabled={busy}
                  title={t('conveyor.conflicts.incomingTitle')}
                  onClick={() => void runGitAction('resolve', () => window.piDesktop.git.resolveConflict(filePath, 'incoming'))}
                >
                  {t('conveyor.conflicts.incoming')}
                </button>
              </li>
            ))}
          </ul>
          {mergeState.paths.length === 0 && (
            <form
              className="mt-2"
              onSubmit={(event) => {
                event.preventDefault()
                void runGitAction('finish', async () => {
                  await window.piDesktop.git.finishMerge(commitMessage)
                  await window.piDesktop.git.push()
                })
              }}
            >
              <label className="text-muted" htmlFor={`${newBranchInputId}-merge`}>{t('conveyor.conflicts.message')}</label>
              <textarea
                id={`${newBranchInputId}-merge`}
                value={commitMessage}
                onChange={(event) => {
                  messageEdited.current = true
                  setCommitMessage(event.target.value)
                }}
                rows={3}
                className="mt-1 w-full rounded border border-border-strong bg-app px-2 py-1 font-mono text-xs text-primary outline-none focus:border-focus"
              />
              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  className={gitButton}
                  disabled={busy || !commitMessage.trim()}
                  onClick={() => void runGitAction('finish', () => window.piDesktop.git.finishMerge(commitMessage))}
                >
                  {t('conveyor.commit')}
                </button>
                <button
                  type="submit"
                  className="rounded bg-accent px-2 py-1 font-medium text-white hover:bg-accent/90 disabled:opacity-50"
                  disabled={busy || !commitMessage.trim()}
                >
                  {t('conveyor.commitAndPush')}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
      {panel === 'clone' && (
        <form
          aria-label={t('conveyor.clone.title')}
          className="absolute bottom-full left-0 z-50 mb-2 w-80 max-w-[80vw] rounded-lg border border-border-strong bg-surface p-3 text-xs shadow-lg"
          onSubmit={(event) => {
            event.preventDefault()
            void runGitAction('clone', async () => {
              const parent = await window.piDesktop.system.openDialog({ title: t('conveyor.clone.pickFolder') })
              if (!parent) return
              const dest = await window.piDesktop.git.clone(cloneUrl.trim(), parent)
              await useAppStore.getState().openFolderAsWorkspace(dest)
            })
          }}
        >
          <label className="text-muted">{t('conveyor.clone.url')}</label>
          <input
            autoFocus
            value={cloneUrl}
            onChange={(event) => setCloneUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !isImeComposing(event.nativeEvent)) {
                event.preventDefault()
                setPanel(null)
              }
            }}
            placeholder="https://github.com/org/repo.git"
            spellCheck={false}
            className="mt-1 w-full rounded border border-border-strong bg-app px-2 py-1 font-mono text-xs text-primary outline-none focus:border-focus"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setPanel(null)} className="rounded border border-border px-2 py-1 text-muted hover:bg-surface-hover hover:text-primary">
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={busy || !cloneUrl.trim()} className="rounded bg-accent px-2 py-1 font-medium text-white hover:bg-accent/90 disabled:opacity-50">
              {t('conveyor.clone.action')}
            </button>
          </div>
        </form>
      )}
      {error && (
        <div role="alert" className="absolute bottom-full left-0 z-50 mb-2 flex w-80 max-w-[80vw] items-start gap-2 rounded-lg border border-error/20 bg-surface p-3 text-xs text-error shadow-lg">
          <span className="max-h-48 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words">{error}</span>
          <button
            type="button"
            onClick={() => { setSwitchError(null); setLoadError(null) }}
            aria-label={t('common.dismiss')}
            className="shrink-0 rounded p-1 hover:bg-error-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  )
}
