import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '../store'
import { useChatVisible } from '../hooks'
import { isHomeWorkspace, useHomePath } from '../utils/home-workspace'
import {
  arrowAction,
  baseName,
  clipboardFrom,
  createDestination,
  dragPastThreshold,
  dropDirectory,
  isInside,
  isSafeEntryName,
  joinRel,
  nameSelectionEnd,
  parentDir,
  pasteOps,
  rangeBetween,
  rowClick,
  selectionRoots,
  TREE_MENU_IDS,
  type ArrowKey,
  type ClipboardState,
} from '../utils/tree-selection'
import { TreeNameInput } from './tree-name-input'
import { buildOpenPathMenuItems, useContextMenu } from './context-menu'
import { createDebouncedBuffer } from '../utils/debounced-buffer'
import { createStaleGuard } from '../utils/stale-guard'
import { loadOpenFolders, type FolderListings } from '../utils/file-tree-listing'
import { toPreviewLoadError, type PreviewLoadError } from '../utils/preview-load-error'
import type { FileTreeNode, GitFileStatus, FileSearchResult } from '../../../shared/ipc-contracts'

/** A listed folder carries its entries; one not listed yet has none. */
type TreeNode = FileTreeNode & { children?: TreeNode[] }
import { toFileUrl } from '../../../shared/file-url'
import { HTML_PREVIEW_PARTITION, PDF_PREVIEW_PARTITION } from '../../../shared/preview-partitions'
import { CodeEditor } from './code-editor'
import { MarkdownRenderer } from './markdown-renderer'
import { isImagePath } from './chat-file-link'
import { clsx } from 'clsx'
import {
  FolderOpen,
  FolderClosed,
  File,
  Search,
  ChevronRight,
  ChevronDown,
  X,
  FileText,
  FilePlus,
  FolderPlus,
  Pencil,
  Copy,
  ClipboardPaste,
  Scissors,
  Trash2,
  GitBranch,
  Loader2,
  Save,
  RotateCcw,
  Eye,
  Code2,
  ShieldAlert,
} from 'lucide-react'
import { isImeComposing } from '../utils/ime-composing'
import { Webview } from './webview-tag'

// ─── File Tree ───────────────────────────────────────────────────────────────

// Disk changes refresh the tree instantly via the main-process watcher
// (window.piDesktop.onFileChange). This interval is only a safety net for
// environments where watching is unavailable (e.g. inotify limits), so it can
// be slow; focus also triggers an immediate refresh.
const SAFETY_POLL_MS = 15000

function norm(path: string): string {
  return path.replace(/\\/g, '/')
}

function findNode(nodes: TreeNode[] | undefined, relativePath: string): TreeNode | null {
  const target = norm(relativePath)
  for (const node of nodes ?? []) {
    const path = norm(node.relativePath)
    if (path === target) return node
    if (node.type === 'directory' && target.startsWith(`${path}/`)) {
      const found = findNode(node.children, target)
      if (found) return found
    }
  }
  return null
}

/** Nest the listed folders into one tree. A folder that was not listed has no children yet. */
function treeFromListings(listings: FolderListings): TreeNode {
  const attach = (nodes: TreeNode[]): TreeNode[] => nodes.map((node) => {
    if (node.type !== 'directory') return node
    const listed = listings.get(node.relativePath)
    return listed ? { ...node, children: attach(listed) } : node
  })
  return { name: '', path: '', relativePath: '', type: 'directory', children: attach(listings.get('') ?? []) }
}

function namesIn(nodes: TreeNode[] | undefined, dir: string): string[] {
  if (!dir) return (nodes ?? []).map((node) => node.name)
  return findNode(nodes, dir)?.children?.map((node) => node.name) ?? []
}

function visiblePaths(nodes: TreeNode[] | undefined, expanded: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const node of nodes ?? []) {
    const path = norm(node.relativePath)
    out.push(path)
    if (node.type === 'directory' && expanded.has(path)) out.push(...visiblePaths(node.children, expanded))
  }
  return out
}

function destinationDir(paths: readonly string[], nodes: TreeNode[] | undefined): string {
  const roots = selectionRoots(paths)
  const isDirectory = roots.length === 1 && findNode(nodes, roots[0])?.type === 'directory'
  return createDestination(paths, isDirectory)
}

function alertError(error: unknown): void {
  window.alert(error instanceof Error ? error.message : String(error))
}

type NameEditState =
  | { kind: 'root'; entryKind: 'file' | 'folder' }
  | { kind: 'create'; dir: string; entryKind: 'file' | 'folder' }
  | { kind: 'rename'; path: string; directory: boolean; initial: string }

export function FileTree(): React.JSX.Element {
  const { t } = useTranslation()
  const [tree, setTree] = useState<TreeNode | null>(null)
  const [gitStatus, setGitStatus] = useState<Record<string, GitFileStatus>>({})
  const [gitBranch, setGitBranch] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const anchor = useRef<string | null>(null)
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null)
  const dragging = useRef<string[]>([])
  const dragCopies = useRef(false)
  const dragPointer = useRef<{ x: number; y: number } | null>(null)
  const [nameEdit, setNameEdit] = useState<NameEditState | null>(null)
  const { show: showContextMenu, ContextMenuComponent } = useContextMenu()
  const [pathExists, setPathExists] = useState(true)
  const activeWorkspace = useAppStore((state) => state.activeWorkspace)
  const homePath = useHomePath()
  const homeTreeOff = isHomeWorkspace(activeWorkspace, homePath)
  // Path included: "Change folder…" repoints a workspace without changing its
  // id, and the tree must reload for that too.
  const workspaceKey = activeWorkspace ? `${activeWorkspace.id}:${activeWorkspace.path}` : null
  // Overlapping loads resolve out of order (a slow pre-switch tree scan can
  // land after a fast post-switch one); only the latest may commit state.
  const loadGuard = useMemo(() => createStaleGuard(), [])

  // Only the root and the open folders are listed; opening a folder lists it.
  const expandedRef = useRef(expanded)
  expandedRef.current = expanded

  const loadTree = useCallback(async (showLoading: boolean) => {
    const isCurrent = loadGuard.begin()
    if (showLoading) setLoading(true)
    try {
      const [treeData, status, branch] = await Promise.all([
        loadOpenFolders(
          (dir) => window.piDesktop.files.listDir(dir),
          (dir) => expandedRef.current.has(norm(dir)),
        ).then(treeFromListings),
        // A git failure must not take the whole tree down with it — the tree
        // is still useful without status badges.
        window.piDesktop.files.getGitStatus().catch(() => ({})),
        window.piDesktop.files.getGitBranch(),
      ])
      if (!isCurrent()) return
      setTree(treeData)
      setGitStatus(status)
      setGitBranch(branch)
      setPathExists(true)
    } catch {
      // The tree couldn't load — usually the workspace folder is missing or
      // unreadable. Record whether it exists so the UI can say which.
      let exists: boolean
      try {
        exists = await window.piDesktop.workspace.pathExists()
      } catch {
        exists = true
      }
      if (!isCurrent()) return
      setTree(null)
      setPathExists(exists)
    } finally {
      // Unconditional: gating this on isCurrent() would leave the spinner
      // stuck forever when a background refresh supersedes a visible load —
      // the stale load skips the clear and the background one never does it.
      if (showLoading) setLoading(false)
    }
  }, [loadGuard])

  // Keyed on the workspace id+path: switching (or repointing) workspaces must
  // reload immediately — main only watches the active workspace and attaches
  // its watcher with ignoreInitial, so no file-change event announces the
  // switch, and the 15s safety poll is far too slow to be the primary refresh.
  useEffect(() => {
    // The highlight belongs to the previous workspace's tree.
    setSelected(new Set())
    anchor.current = null
    setClipboard(null)
    // Wait until the home path is known, then refuse to walk the profile folder.
    if (homePath === null) return
    if (homeTreeOff) {
      setTree(null)
      setLoading(false)
      return
    }
    void loadTree(true)

    // Primary path: refresh the instant the main process reports a disk change
    // in the active workspace.
    const unsubscribe = window.piDesktop.onFileChange(() => {
      if (!document.hidden) void loadTree(false)
    })

    const interval = window.setInterval(() => {
      // Skip polling while the window is hidden/minimized; the 'focus' listener
      // below refreshes immediately when the user returns.
      if (!document.hidden) void loadTree(false)
    }, SAFETY_POLL_MS)

    const handleFocus = () => {
      void loadTree(false)
    }
    window.addEventListener('focus', handleFocus)

    return () => {
      unsubscribe()
      window.clearInterval(interval)
      window.removeEventListener('focus', handleFocus)
    }
  }, [loadTree, workspaceKey, homePath, homeTreeOff])

  // The disk watcher only runs while this panel is visible (see ChatPanel's
  // watch-demand effect): navigating away stops it, so coming back can land
  // on a stale tree. Treat the return as a focus event and reload once — the
  // 15s safety poll would otherwise be the only refresh for up to 15s.
  // The tree is on screen only inside a visible chat, so useChatVisible flips
  // exactly when ChatPanel's demand for this pane does (isFileWatchDemanded):
  // the reload edge and the watcher edge can never drift apart.
  const chatVisible = useChatVisible()
  const wasChatVisible = useRef(chatVisible)
  useEffect(() => {
    if (!homeTreeOff && chatVisible && !wasChatVisible.current) void loadTree(false)
    wasChatVisible.current = chatVisible
  }, [chatVisible, loadTree, homeTreeOff])

  useEffect(() => {
    if (homeTreeOff || !tree) return
    const unlisted = [...expanded].some((dir) => {
      const node = findNode(tree.children, dir)
      return node?.type === 'directory' && !node.children
    })
    if (unlisted) void loadTree(false)
  }, [expanded, homeTreeOff, loadTree, tree])

  const openFile = useCallback(async (node: TreeNode) => {
    // Open the preview first (images route to the image viewer); a dirty
    // editor may decline the change, and the highlight must only follow what
    // is actually on screen.
    const name = baseName(node.relativePath)
    const ok = await useAppStore.getState().setPreviewTarget({
      kind: isImagePath(name) ? 'image' : 'code',
      name,
      path: node.path,
      relativePath: node.relativePath,
    })
    if (ok) {
      const path = norm(node.relativePath)
      setSelected(new Set([path]))
      anchor.current = path
    }
  }, [])

  const followPreview = useCallback((from: string, to: string | null) => {
    const current = useAppStore.getState().previewTarget
    const rel = current?.relativePath
    if (!rel || !isInside(from, norm(rel))) return
    if (!to || !activeWorkspace) {
      void useAppStore.getState().setPreviewTarget(null)
      return
    }
    const nextRel = `${norm(to)}${norm(rel).slice(norm(from).length)}`
    const sep = activeWorkspace.path.includes('\\') ? '\\' : '/'
    const path = `${activeWorkspace.path.replace(/[\\/]+$/, '')}${sep}${nextRel.split('/').join(sep)}`
    void useAppStore.getState().setPreviewTarget({
      kind: current.kind,
      name: baseName(nextRel),
      relativePath: nextRel,
      path,
    })
  }, [activeWorkspace])

  const createEntry = useCallback((kind: 'file' | 'folder'): void => {
    setNameEdit({ kind: 'root', entryKind: kind })
  }, [])

  const createIn = useCallback((dir: string, kind: 'file' | 'folder') => {
    if (dir) setExpanded((prev) => new Set(prev).add(norm(dir)))
    setNameEdit({ kind: 'create', dir, entryKind: kind })
  }, [])

  const startRename = useCallback((relativePath: string) => {
    const directory = findNode(tree?.children, relativePath)?.type === 'directory'
    setNameEdit({
      kind: 'rename',
      path: norm(relativePath),
      directory: directory ?? false,
      initial: baseName(relativePath),
    })
  }, [tree?.children])

  const commitName = useCallback(async (raw: string) => {
    const name = raw.trim()
    const edit = nameEdit
    if (!edit) return
    if (!isSafeEntryName(name)) {
      window.alert(t('files.tree.invalidName'))
      return
    }
    const finish = (): void => setNameEdit(null)
    try {
      if (edit.kind === 'root') {
        if (edit.entryKind === 'folder') await window.piDesktop.files.mkdir(name)
        else {
          const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
          if (slash > 0) await window.piDesktop.files.mkdir(name.slice(0, slash))
          await window.piDesktop.files.write(name, '')
        }
        finish()
        await loadTree(false)
        return
      }
      if (edit.kind === 'create') {
        const rel = joinRel(edit.dir, name)
        if (edit.entryKind === 'folder') await window.piDesktop.files.mkdir(rel)
        else await window.piDesktop.files.write(rel, '')
        finish()
        setSelected(new Set([rel]))
        anchor.current = rel
        await loadTree(false)
        return
      }
      if (name === edit.initial) {
        finish()
        return
      }
      const dest = joinRel(parentDir(edit.path), name)
      await window.piDesktop.files.move(edit.path, dest)
      followPreview(edit.path, dest)
      finish()
      setSelected(new Set([dest]))
      anchor.current = dest
      await loadTree(false)
    } catch (error) {
      alertError(error)
    }
  }, [followPreview, loadTree, nameEdit, t])

  const isDirectoryPath = useCallback(
    (src: string) => findNode(tree?.children, src)?.type === 'directory',
    [tree?.children]
  )

  const applyPaste = useCallback(async (dir: string, clip: ClipboardState) => {
    const taken = namesIn(tree?.children, dir)
    const ops = pasteOps(clip, dir, taken, isDirectoryPath)
    const nextSelected: string[] = []
    for (const op of ops) {
      if (clip.mode === 'cut') {
        await window.piDesktop.files.move(op.from, op.to)
        followPreview(op.from, op.to)
      } else {
        await window.piDesktop.files.copy(op.from, op.to)
      }
      nextSelected.push(op.to)
    }
    if (clip.mode === 'cut') setClipboard(null)
    if (nextSelected.length > 0) {
      setSelected(new Set(nextSelected))
      anchor.current = nextSelected[0] ?? null
    }
    if (dir) setExpanded((prev) => new Set(prev).add(norm(dir)))
    await loadTree(false)
  }, [followPreview, isDirectoryPath, loadTree, tree?.children])

  const pasteInto = useCallback(async (dir: string) => {
    if (!clipboard?.paths.length) return
    try {
      await applyPaste(dir, clipboard)
    } catch (error) {
      alertError(error)
      await loadTree(false)
    }
  }, [applyPaste, clipboard, loadTree])

  const copyInto = useCallback(async (sources: readonly string[], dir: string) => {
    const clip = clipboardFrom('copy', sources)
    try {
      await applyPaste(dir, clip)
    } catch (error) {
      alertError(error)
      await loadTree(false)
    }
  }, [applyPaste, loadTree])

  const cancelName = useCallback(() => setNameEdit(null), [])

  const deletePaths = useCallback(async (paths: readonly string[]) => {
    const roots = selectionRoots(paths)
    if (roots.length === 0) return
    const ok = window.confirm(t('files.tree.deleteConfirm', { count: roots.length }))
    if (!ok) return
    try {
      for (const path of roots) await window.piDesktop.files.remove(path)
      for (const path of roots) followPreview(path, null)
      setSelected(new Set())
      anchor.current = null
      await loadTree(false)
    } catch (error) {
      alertError(error)
      await loadTree(false)
    }
  }, [followPreview, loadTree, t])

  const moveInto = useCallback(async (sources: readonly string[], dir: string) => {
    const roots = selectionRoots(sources)
    if (roots.some((src) => isInside(src, dir) && norm(src) !== norm(dir))) {
      window.alert(t('files.tree.cannotMoveIntoItself'))
      return
    }
    const moving = roots.filter((src) => parentDir(src) !== dir && norm(src) !== dir)
    if (moving.length === 0) return
    try {
      const next: string[] = []
      for (const src of moving) {
        const dest = joinRel(dir, baseName(src))
        await window.piDesktop.files.move(src, dest)
        followPreview(src, dest)
        next.push(dest)
      }
      setSelected(new Set(next))
      anchor.current = next[0] ?? null
      if (dir) setExpanded((prev) => new Set(prev).add(norm(dir)))
      await loadTree(false)
    } catch (error) {
      alertError(error)
      await loadTree(false)
    }
  }, [followPreview, loadTree, t])

  const performDrop = useCallback(
    (dir: string) => {
      setDropTarget(null)
      if (dragCopies.current) void copyInto(dragging.current, dir)
      else void moveInto(dragging.current, dir)
    },
    [copyInto, moveInto],
  )

  const toggleExpand = useCallback((path: string, open?: boolean) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      const shouldOpen = open ?? !next.has(path)
      if (shouldOpen) next.add(path)
      else next.delete(path)
      return next
    })
  }, [])

  const cutPaths = useMemo(() => {
    if (clipboard?.mode !== 'cut') return new Set<string>()
    return new Set(clipboard.paths.map((path) => norm(path)))
  }, [clipboard])

  const onSelect = useCallback((node: TreeNode, event: React.MouseEvent) => {
    const path = norm(node.relativePath)
    const click = rowClick(path, node.type === 'directory', {
      shiftKey: event.shiftKey,
      toggleKey: event.ctrlKey || event.metaKey,
      hasAnchor: anchor.current != null,
    })
    if (click.kind === 'range') {
      setSelected(new Set(rangeBetween(visiblePaths(tree?.children, expanded), anchor.current!, click.path)))
      return
    }
    if (click.kind === 'toggle') {
      setSelected((prev) => {
        const next = new Set(prev)
        if (next.has(click.path)) next.delete(click.path)
        else next.add(click.path)
        return next
      })
      anchor.current = click.path
      return
    }
    if (click.kind === 'select-dir') {
      setSelected(new Set([click.path]))
      anchor.current = click.path
      return
    }
    void openFile(node)
  }, [expanded, openFile, tree])

  const menuFor = useCallback((paths: string[], dir: string) => {
    const one = paths.length === 1
    const absolutePaths = paths
      .map((relative) => findNode(tree?.children, relative)?.path)
      .filter((value): value is string => Boolean(value))
    const items = {
      'new-file': {
        id: 'new-file',
        label: t('files.tree.newFile'),
        icon: <FilePlus size={14} />,
        action: () => createIn(dir, 'file'),
      },
      'new-folder': {
        id: 'new-folder',
        label: t('files.tree.newFolder'),
        icon: <FolderPlus size={14} />,
        action: () => createIn(dir, 'folder'),
      },
      cut: {
        id: 'cut',
        label: t('files.tree.cut'),
        icon: <Scissors size={14} />,
        shortcut: 'Ctrl+X',
        disabled: paths.length === 0,
        action: () => setClipboard(clipboardFrom('cut', paths)),
      },
      copy: {
        id: 'copy',
        label: t('files.tree.copy'),
        icon: <Copy size={14} />,
        shortcut: 'Ctrl+C',
        disabled: paths.length === 0,
        action: () => setClipboard(clipboardFrom('copy', paths)),
      },
      paste: {
        id: 'paste',
        label: t('files.tree.paste'),
        icon: <ClipboardPaste size={14} />,
        shortcut: 'Ctrl+V',
        disabled: !clipboard?.paths.length,
        action: () => void pasteInto(dir),
      },
      'copy-path': {
        id: 'copy-path',
        label: t('files.tree.copyPath'),
        icon: <Copy size={14} />,
        disabled: absolutePaths.length === 0,
        action: () => void navigator.clipboard.writeText(absolutePaths.join('\n')),
      },
      'copy-relative-path': {
        id: 'copy-relative-path',
        label: t('files.tree.copyRelativePath'),
        icon: <Copy size={14} />,
        disabled: paths.length === 0,
        action: () => void navigator.clipboard.writeText(paths.join('\n')),
      },
      rename: {
        id: 'rename',
        label: t('files.tree.rename'),
        icon: <Pencil size={14} />,
        shortcut: 'F2',
        disabled: !one,
        action: () => startRename(paths[0] ?? ''),
      },
      delete: {
        id: 'delete',
        label: t('files.tree.delete'),
        icon: <Trash2 size={14} />,
        shortcut: 'Del',
        disabled: paths.length === 0,
        action: () => void deletePaths(paths),
      },
    } as const
    const openPath = one && absolutePaths[0]
      ? [
          { id: 'divider-open-path', label: '', divider: true, action: () => {} },
          ...buildOpenPathMenuItems(async () => absolutePaths[0]),
        ]
      : []
    return [...TREE_MENU_IDS.map((id) => items[id]), ...openPath]
  }, [clipboard, createIn, deletePaths, pasteInto, startRename, t, tree?.children])

  const onNodeMenu = useCallback((node: TreeNode, event: React.MouseEvent) => {
    const path = norm(node.relativePath)
    const paths = selected.has(path) ? [...selected] : [path]
    if (!selected.has(path)) {
      setSelected(new Set(paths))
      anchor.current = path
    }
    const dir = node.type === 'directory' ? path : parentDir(path)
    showContextMenu(event, menuFor(paths, dir))
  }, [menuFor, selected, showContextMenu])

  const onRowPointerDown = useCallback((event: React.PointerEvent) => {
    dragPointer.current = { x: event.clientX, y: event.clientY }
  }, [])

  const onDragStart = useCallback((node: TreeNode, event: React.DragEvent) => {
    const origin = dragPointer.current
    if (origin) {
      const dx = event.clientX - origin.x
      const dy = event.clientY - origin.y
      if (!dragPastThreshold(dx, dy)) {
        event.preventDefault()
        return
      }
    }
    const path = norm(node.relativePath)
    const paths = selected.has(path) ? [...selected] : [path]
    if (!selected.has(path)) {
      setSelected(new Set([path]))
      anchor.current = path
    }
    dragging.current = selectionRoots(paths)
    dragCopies.current = event.ctrlKey || event.metaKey
    event.dataTransfer.effectAllowed = dragCopies.current ? 'copy' : 'move'
    event.dataTransfer.setData('text/plain', dragging.current.join('\n'))
  }, [selected])

  const onTreeKeyDown = useCallback((event: React.KeyboardEvent) => {
    if (isImeComposing(event)) return
    const target = event.target
    if (target instanceof HTMLElement && target.closest('input, textarea, [contenteditable="true"]')) return
    if (event.key === 'F2' && selected.size === 1) {
      event.preventDefault()
      startRename([...selected][0])
      return
    }
    if (event.key === 'Delete' && selected.size > 0) {
      event.preventDefault()
      void deletePaths([...selected])
      return
    }
    const key = event.key.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && key === 'x' && selected.size > 0) {
      event.preventDefault()
      setClipboard(clipboardFrom('cut', [...selected]))
      return
    }
    if ((event.ctrlKey || event.metaKey) && key === 'c' && selected.size > 0) {
      event.preventDefault()
      setClipboard(clipboardFrom('copy', [...selected]))
      return
    }
    if ((event.ctrlKey || event.metaKey) && key === 'v') {
      event.preventDefault()
      void pasteInto(destinationDir([...selected], tree?.children))
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const visible = visiblePaths(tree?.children, expanded)
      const focus = selected.size === 1 ? [...selected][0] : null
      const firstChild = (dir: string) => {
        const child = findNode(tree?.children, dir)?.children?.[0]
        return child ? norm(child.relativePath) : null
      }
      const action = arrowAction(event.key as ArrowKey, {
        visible,
        selected: focus,
        expanded,
        isDirectory: isDirectoryPath,
        firstChild,
      })
      if (action.kind === 'select') {
        setSelected(new Set([action.path]))
        anchor.current = action.path
      } else if (action.kind === 'collapse') {
        toggleExpand(action.path, false)
      } else if (action.kind === 'expand') {
        toggleExpand(action.path, true)
      }
    }
  }, [deletePaths, expanded, isDirectoryPath, pasteInto, selected, startRename, toggleExpand, tree?.children])

  if (homeTreeOff) {
    return (
      <div className="flex flex-col items-center justify-center px-4 py-8 text-center text-dim">
        <FolderOpen size={24} className="mb-2 text-faint" />
        <p className="text-xs">{t('files.tree.homeUnavailable')}</p>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 size={20} className="animate-spin text-dim" />
      </div>
    )
  }

  if (!tree) {
    // Active workspace whose folder is missing/unreadable — say so explicitly
    // (e.g. the folder was moved/deleted or the saved path is wrong).
    if (activeWorkspace && !pathExists) {
      return (
        <div className="flex flex-col items-center justify-center px-4 py-8 text-center text-dim">
          <FolderOpen size={24} className="mb-2 text-warning/70" />
          <p className="text-xs text-warning">{t('files.tree.folderNotFound')}</p>
          <p className="mt-1 break-all text-[11px] text-dim">{activeWorkspace.path}</p>
          <p className="mt-2 text-[11px] text-faint">
            {t('files.tree.folderMissingHint')}
          </p>
        </div>
      )
    }
    return (
      <div className="flex flex-col items-center justify-center px-4 py-8 text-center text-dim">
        <FolderOpen size={24} className="mb-2 text-faint" />
        <p className="text-xs">{t('files.tree.noWorkspaceOpen')}</p>
        <p className="mt-1 text-[11px] text-faint">
          {t('files.tree.noWorkspaceHint')}
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      {/* Branch indicator */}
      <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border px-3 text-xs text-dim">
        {gitBranch && (
          <>
            <GitBranch size={12} />
            <span className="min-w-0 flex-1 truncate">{gitBranch}</span>
          </>
        )}
        {!gitBranch && <span className="flex-1" />}
        <button type="button" className="rounded p-1 hover:bg-surface-hover hover:text-secondary" title={t('files.tree.newFile')} aria-label={t('files.tree.newFile')} onClick={() => void createEntry('file')}>
          <FilePlus size={12} />
        </button>
        <button type="button" className="rounded p-1 hover:bg-surface-hover hover:text-secondary" title={t('files.tree.newFolder')} aria-label={t('files.tree.newFolder')} onClick={() => void createEntry('folder')}>
          <FolderPlus size={12} />
        </button>
      </div>

      {/* Tree */}
      <div
        className={clsx('flex-1 overflow-y-auto py-1 outline-none', dropTarget === '' && 'bg-accent-bg/20')}
        tabIndex={0}
        onKeyDown={onTreeKeyDown}
        onMouseDown={(event) => {
          if (event.button === 0 && event.target === event.currentTarget) {
            setSelected(new Set())
            anchor.current = null
          }
        }}
        onContextMenu={(event) => {
          if (event.target !== event.currentTarget) return
          showContextMenu(event, menuFor([], ''))
        }}
        onDragOver={(event) => {
          if (dragging.current.length === 0) return
          event.preventDefault()
          setDropTarget('')
        }}
        onDrop={(event) => {
          event.preventDefault()
          performDrop('')
        }}
      >
        {nameEdit?.kind === 'root' && (
          <CreateNameRow
            depth={0}
            entryKind={nameEdit.entryKind}
            label={t('files.tree.nameLabel')}
            onCommit={(value) => void commitName(value)}
            onCancel={cancelName}
          />
        )}
        {nameEdit?.kind === 'create' && !nameEdit.dir && (
          <CreateNameRow
            depth={0}
            entryKind={nameEdit.entryKind}
            label={t('files.tree.nameLabel')}
            onCommit={(value) => void commitName(value)}
            onCancel={cancelName}
          />
        )}
        {tree.children?.map((child) => (
          <TreeNodeComponent
            key={child.relativePath}
            node={child}
            gitStatus={gitStatus}
            depth={0}
            selected={selected}
            expanded={expanded}
            dropTarget={dropTarget}
            cutPaths={cutPaths}
            nameEdit={nameEdit}
            nameLabel={t('files.tree.nameLabel')}
            dragCopies={dragCopies}
            onSelect={onSelect}
            onContextMenu={onNodeMenu}
            onDragStart={onDragStart}
            onRowPointerDown={onRowPointerDown}
            onToggleExpand={toggleExpand}
            onCommitName={(value) => void commitName(value)}
            onCancelName={cancelName}
            onDragOverPath={setDropTarget}
            onDropOn={performDrop}
            onDragEnd={() => setDropTarget(null)}
          />
        ))}
      </div>
      {ContextMenuComponent}
    </div>
  )
}

function CreateNameRow({
  depth,
  entryKind,
  label,
  onCommit,
  onCancel,
}: {
  depth: number
  entryKind: 'file' | 'folder'
  label: string
  onCommit: (value: string) => void
  onCancel: () => void
}): React.JSX.Element {
  return (
    <div
      className="flex w-full select-none items-center gap-1 py-0.5 px-2 text-sm text-muted"
      style={{ paddingLeft: `${depth * 12 + 20}px` }}
    >
      {entryKind === 'folder' ? (
        <FolderClosed size={12} className="shrink-0 text-dim" />
      ) : (
        <File size={12} className="shrink-0 text-dim" />
      )}
      <TreeNameInput initial="" selectEnd={0} label={label} onCommit={onCommit} onCancel={onCancel} />
    </div>
  )
}

function TreeNodeComponent({
  node,
  gitStatus,
  depth,
  selected,
  expanded,
  dropTarget,
  cutPaths,
  nameEdit,
  nameLabel,
  dragCopies,
  onSelect,
  onContextMenu,
  onDragStart,
  onRowPointerDown,
  onToggleExpand,
  onCommitName,
  onCancelName,
  onDragOverPath,
  onDropOn,
  onDragEnd,
}: {
  node: TreeNode
  gitStatus: Record<string, GitFileStatus>
  depth: number
  selected: ReadonlySet<string>
  expanded: ReadonlySet<string>
  dropTarget: string | null
  cutPaths: ReadonlySet<string>
  nameEdit: NameEditState | null
  nameLabel: string
  dragCopies: React.MutableRefObject<boolean>
  onSelect: (node: TreeNode, event: React.MouseEvent) => void
  onContextMenu: (node: TreeNode, event: React.MouseEvent) => void
  onDragStart: (node: TreeNode, event: React.DragEvent) => void
  onRowPointerDown: (event: React.PointerEvent) => void
  onToggleExpand: (path: string, open?: boolean) => void
  onCommitName: (value: string) => void
  onCancelName: () => void
  onDragOverPath: (dir: string) => void
  onDropOn: (dir: string) => void
  onDragEnd: () => void
}): React.JSX.Element {
  const path = norm(node.relativePath)
  const isDir = node.type === 'directory'
  const isOpen = expanded.has(path)
  const isSelected = selected.has(path)
  const dir = dropDirectory(path, isDir)
  const status = gitStatus[node.relativePath]
  const isCut = cutPaths.has(path)
  const isRenaming = nameEdit?.kind === 'rename' && nameEdit.path === path
  const createInFolder = nameEdit?.kind === 'create' && norm(nameEdit.dir) === path && isDir

  const row = (
    <div
      draggable
      onPointerDown={onRowPointerDown}
      onDragStart={(event) => onDragStart(node, event)}
      onDragEnd={onDragEnd}
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = dragCopies.current ? 'copy' : 'move'
        onDragOverPath(dir)
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onDropOn(dir)
      }}
      className={clsx(
        'flex w-full select-none items-center gap-0.5 py-0.5 px-2 text-sm transition-colors',
        isSelected
          ? 'bg-accent-bg text-accent-fg'
          : 'text-muted hover:bg-surface-hover/50 hover:text-secondary',
        isDir && dropTarget === path && 'ring-1 ring-inset ring-accent-fg',
        isCut && 'opacity-50',
      )}
      style={{ paddingLeft: `${depth * 12 + 8}px` }}
    >
      {isDir ? (
        <button
          type="button"
          className="shrink-0 rounded p-0.5 hover:bg-surface-hover/80"
          aria-expanded={isOpen}
          onClick={(event) => {
            event.stopPropagation()
            onToggleExpand(path)
          }}
        >
          {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
      ) : (
        <span className="w-[18px] shrink-0" />
      )}
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-1 text-left"
        onClick={(event) => onSelect(node, event)}
        onDoubleClick={(event) => {
          if (!isDir) return
          event.preventDefault()
          onToggleExpand(path, true)
        }}
        onContextMenu={(event) => onContextMenu(node, event)}
      >
        {isDir ? (
          isOpen ? (
            <FolderOpen size={12} className="shrink-0 text-accent-fg" />
          ) : (
            <FolderClosed size={12} className="shrink-0 text-dim" />
          )
        ) : (
          <File size={12} className="shrink-0 text-dim" />
        )}
        {isRenaming ? (
          <TreeNameInput
            initial={nameEdit.initial}
            selectEnd={nameSelectionEnd(nameEdit.initial, nameEdit.directory)}
            label={nameLabel}
            onCommit={onCommitName}
            onCancel={onCancelName}
          />
        ) : (
          <span className="truncate">{node.name}</span>
        )}
        {!isDir && status && <GitStatusBadge status={status} />}
      </button>
    </div>
  )

  if (!isDir) return row
  return (
    <div>
      {row}
      {isOpen && (
        <>
          {createInFolder && (
            <CreateNameRow
              depth={depth + 1}
              entryKind={nameEdit.entryKind}
              label={nameLabel}
              onCommit={onCommitName}
              onCancel={onCancelName}
            />
          )}
          {node.children?.map((child) => (
            <TreeNodeComponent
              key={child.relativePath}
              node={child}
              gitStatus={gitStatus}
              depth={depth + 1}
              selected={selected}
              expanded={expanded}
              dropTarget={dropTarget}
              cutPaths={cutPaths}
              nameEdit={nameEdit}
              nameLabel={nameLabel}
              dragCopies={dragCopies}
              onSelect={onSelect}
              onContextMenu={onContextMenu}
              onDragStart={onDragStart}
              onRowPointerDown={onRowPointerDown}
              onToggleExpand={onToggleExpand}
              onCommitName={onCommitName}
              onCancelName={onCancelName}
              onDragOverPath={onDragOverPath}
              onDropOn={onDropOn}
              onDragEnd={onDragEnd}
            />
          ))}
        </>
      )}
    </div>
  )
}

function GitStatusBadge({ status }: { status: GitFileStatus }): React.JSX.Element {
  const label = status.isStaged ? status.index : status.worktree
  if (label === ' ' || label === '?') {
    if (label === '?') {
      return (
        <span className="ml-auto rounded px-1 py-0.5 text-[9px] bg-success-bg text-success">
          U
        </span>
      )
    }
    return <></>
  }

  const colorMap: Record<string, string> = {
    M: 'bg-warning-bg text-warning',
    A: 'bg-success-bg text-success',
    D: 'bg-error-bg text-error',
    R: 'bg-special-bg text-special',
    C: 'bg-accent-bg text-accent-fg',
  }

  return (
    <span className={clsx('ml-auto rounded px-1 py-0.5 text-[9px]', colorMap[label] ?? 'bg-card text-dim')}>
      {label}
    </span>
  )
}

// ─── File Search ─────────────────────────────────────────────────────────────

interface FileSearchProps {
  isOpen: boolean
  onClose: () => void
}

export function FileSearch({ isOpen, onClose }: FileSearchProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<FileSearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [contentMode, setContentMode] = useState(false)

  useEffect(() => {
    if (!isOpen) {
      setQuery('')
      setResults([])
    }
  }, [isOpen])

  // Close on Escape. Capture phase + stopPropagation so it preempts the
  // window-level Escape-to-abort handler while the modal is open.
  useEffect(() => {
    if (!isOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isImeComposing(e)) {
        // A confirm dialog stacked on top (dirty-editor discard) owns Escape;
        // swallowing it here would close the palette and leave the dialog.
        if (useAppStore.getState().confirmRequest) return
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [isOpen, onClose])

  useEffect(() => {
    if (!query.trim()) {
      setResults([])
      return
    }

    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const searchResults = contentMode
          ? await window.piDesktop.files.searchContent(query)
          : await window.piDesktop.files.search(query)
        setResults(searchResults)
      } catch {
        setResults([])
      } finally {
        setLoading(false)
      }
    }, 200)

    return () => clearTimeout(timer)
  }, [query, contentMode])

  const handleSelect = async (result: FileSearchResult) => {
    const ok = await useAppStore.getState().setPreviewTarget({
      kind: isImagePath(result.name) ? 'image' : 'code',
      name: result.name,
      path: result.path,
      relativePath: result.relativePath,
    })
    // A declined dirty-editor discard keeps the palette open for a re-pick.
    // onClose is a toggle: only fire it while the palette is still open, or a
    // palette the user closed during the confirm would pop back up.
    if (ok && useAppStore.getState().fileSearchOpen) onClose()
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh] bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-lg rounded-xl border border-border-strong bg-surface shadow-2xl overflow-hidden">
        {/* Search input */}
        <div className="flex items-center border-b border-border px-4 py-3">
          <Search size={16} className="text-dim shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={contentMode ? t('files.search.contentPlaceholder') : t('files.search.namePlaceholder')}
            className="flex-1 ml-3 bg-transparent text-sm text-primary placeholder:text-faint outline-none"
            autoFocus
          />
          <button
            onClick={() => setContentMode(!contentMode)}
            className={clsx(
              'rounded px-2 py-0.5 text-[10px] transition-colors',
              contentMode
                ? 'bg-accent-bg text-accent-fg'
                : 'bg-card text-dim hover:text-secondary'
            )}
          >
            {contentMode ? t('files.search.contentToggle') : t('files.search.filesToggle')}
          </button>
          <button
            onClick={onClose}
            className="ml-2 rounded p-1 text-dim hover:text-secondary"
          >
            <X size={14} />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-80 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 size={20} className="animate-spin text-dim" />
            </div>
          ) : results.length === 0 ? (
            <div className="py-8 text-center text-xs text-faint">
              {query.trim() ? t('files.search.noResults') : t('files.search.typeToSearch')}
            </div>
          ) : (
            <div className="py-1">
              {results.map((result, i) => (
                <button
                  key={`${result.path}-${i}`}
                  onClick={() => void handleSelect(result)}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-hover transition-colors"
                >
                  <FileText size={14} className="shrink-0 text-dim" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-primary truncate">
                      {result.relativePath}
                    </div>
                    {result.matchType === 'content' && result.snippet && (
                      <div className="text-xs text-dim truncate mt-0.5">
                        {t('files.search.lineSnippet', { line: result.line, snippet: result.snippet })}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-border px-4 py-2 flex items-center justify-between text-xs text-faint">
          <span>{t('files.search.resultCount', { count: results.length })}</span>
          <span>{t('files.search.escToClose')}</span>
        </div>
      </div>
    </div>
  )
}

// ─── File Preview ────────────────────────────────────────────────────────────

// Quiet period after the last keystroke before the editor text commits to
// state (smoothing markdown/HTML preview re-renders). Save, revert, and file
// switches flush or discard the buffer instead of racing this timer.
const EDITOR_INPUT_DEBOUNCE_MS = 150

/** CodeMirror stores LF. A Windows file read as CRLF must not look edited. */
function editorText(value: string): string {
  return value.replace(/\r\n/g, '\n')
}

type FilePreviewError = PreviewLoadError<'readFailed' | 'saveFailed'>

export function FilePreview(): React.JSX.Element | null {
  const { t } = useTranslation()
  const target = useAppStore((state) => state.previewTarget)
  const file = target?.kind === 'code' ? target : null
  const [content, setContent] = useState<string | null>(null)
  const [savedContent, setSavedContent] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<FilePreviewError | null>(null)
  const [saveSuccess, setSaveSuccess] = useState(false)
  const [viewMode, setViewMode] = useState<'source' | 'preview'>('preview')
  // Bumped after a save so the HTML <webview> remounts and reloads from disk.
  const [reloadKey, setReloadKey] = useState(0)
  // null until resolved; false means the HTML preview runs without scripts.
  const [workspaceTrusted, setWorkspaceTrusted] = useState<boolean | null>(null)
  const editBuffer = useMemo(() => createDebouncedBuffer(EDITOR_INPUT_DEBOUNCE_MS, setContent), [])
  const setEditorDirty = useAppStore((state) => state.setEditorDirty)
  const isDirty = content !== null && savedContent !== null && editorText(content) !== editorText(savedContent)

  const displayPath = file?.relativePath ?? file?.name ?? ''
  const isMarkdown = /\.(md|markdown|mdx)$/i.test(displayPath)
  const isHtml = /\.(html?|htm)$/i.test(displayPath)
  // PDFs render in Chromium's built-in viewer via the <webview> — binary, so we
  // never read them as text or offer editing.
  const isPdf = /\.pdf$/i.test(displayPath)
  const canPreview = isMarkdown || isHtml
  const path = file?.path ?? null

  // Mirror the dirty flag into the store so actions that would destroy this
  // buffer (new preview target, diff pane, workspace switch) can ask first;
  // the cleanup keeps the flag honest when the pane unmounts.
  useEffect(() => {
    setEditorDirty(isDirty)
    return () => setEditorDirty(false)
  }, [isDirty, setEditorDirty])

  useEffect(() => {
    // Both the pending keystrokes and the committed text belong to the
    // previous file. The buffer firing after this load would put the old
    // file's text into the new one; the old content surviving into the error
    // path would leave a live Save button writing it to the new file's path.
    editBuffer.cancel()
    setContent(null)
    setSavedContent(null)
    if (!path || isPdf) return

    let cancelled = false

    const load = async () => {
      setLoading(true)
      setError(null)
      try {
        const data = await window.piDesktop.files.read(path)
        if (!cancelled) {
          setContent(data)
          setSavedContent(data)
        }
      } catch (err) {
        if (!cancelled) {
          setError(toPreviewLoadError(err, 'readFailed'))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()

    return () => {
      cancelled = true
    }
  }, [path, isPdf, editBuffer])

  // Default to the rendered preview for markdown/HTML, source otherwise.
  useEffect(() => {
    setViewMode(canPreview ? 'preview' : 'source')
  }, [path, canPreview])

  // The HTML preview runs scripts only for a trusted workspace; fetch that state
  // so we can offer to trust it when scripts are disabled.
  useEffect(() => {
    if (!isHtml) {
      setWorkspaceTrusted(null)
      return
    }
    let cancelled = false
    void window.piDesktop.permissionRules.workspaceStatus().then((status) => {
      if (!cancelled) setWorkspaceTrusted(status.trusted)
    })
    return () => {
      cancelled = true
    }
  }, [isHtml, path])

  const handleTrustWorkspace = useCallback(async () => {
    const status = await window.piDesktop.permissionRules.setWorkspaceTrust(true)
    setWorkspaceTrusted(status.trusted)
    // Remount the <webview> so it re-attaches with scripts enabled.
    setReloadKey((k) => k + 1)
  }, [])

  // Discard any pending keystrokes when the pane closes.
  useEffect(() => {
    return () => {
      editBuffer.cancel()
    }
  }, [editBuffer])

  const handleChange = useCallback(
    (value: string) => {
      editBuffer.push(value)
      // The store flag must not lag the debounce window: a file switch inside
      // it would otherwise discard these keystrokes without asking.
      setEditorDirty(savedContent !== null && editorText(value) !== editorText(savedContent))
    },
    [editBuffer, savedContent, setEditorDirty]
  )

  if (!file || !path) return null

  const handleSave = async () => {
    // Flush keystrokes still inside the debounce window so the newest text is
    // written, not the state snapshot from before the timer fired.
    const text = editBuffer.flush() ?? content
    if (text === null) return

    setSaving(true)
    setError(null)
    setSaveSuccess(false)
    try {
      await window.piDesktop.files.write(path, text)
      setSavedContent(text)
      setSaveSuccess(true)
      setReloadKey((k) => k + 1)
      setTimeout(() => setSaveSuccess(false), 2000)
    } catch (err) {
      setError(toPreviewLoadError(err, 'saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleRevert = () => {
    if (savedContent !== null) {
      // Pending keystrokes are part of what is being reverted.
      editBuffer.cancel()
      setContent(savedContent)
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--color-app)]">
      {/* Header */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-3">
        <div className="flex items-center gap-2 min-w-0">
          <FileText size={14} className="shrink-0 text-dim" />
          <span className="text-xs text-secondary truncate">{displayPath}</span>
          {saveSuccess ? (
            <span className="rounded bg-success-bg px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-success">
              {t('files.preview.savedBadge')}
            </span>
          ) : isDirty ? (
            <span className="rounded bg-warning-bg px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-warning">
              {t('files.preview.modifiedBadge')}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {canPreview && (
            <div className="mr-1 flex items-center rounded bg-surface p-0.5">
              <button
                onClick={() => setViewMode('source')}
                className={clsx(
                  'rounded p-1 transition-colors',
                  viewMode === 'source' ? 'bg-elevated text-primary' : 'text-dim hover:text-secondary'
                )}
                title={t('files.preview.sourceViewTitle')}
              >
                <Code2 size={12} />
              </button>
              <button
                onClick={() => setViewMode('preview')}
                className={clsx(
                  'rounded p-1 transition-colors',
                  viewMode === 'preview' ? 'bg-elevated text-primary' : 'text-dim hover:text-secondary'
                )}
                title={t('files.preview.previewViewTitle')}
              >
                <Eye size={12} />
              </button>
            </div>
          )}
          {!isPdf && (
            <>
              <button
                onClick={handleRevert}
                disabled={!isDirty || saving}
                className="rounded p-1 text-dim transition-colors hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40"
                title={t('files.preview.revertTitle')}
              >
                <RotateCcw size={12} />
              </button>
              <button
                onClick={handleSave}
                disabled={!isDirty || saving}
                className="rounded p-1 text-dim transition-colors hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40"
                title={t('files.preview.saveTitle')}
              >
                <Save size={12} />
              </button>
            </>
          )}
          <button
            onClick={() => void useAppStore.getState().setPreviewTarget(null)}
            className="rounded p-1 text-dim hover:text-secondary"
            title={t('files.preview.closeTitle')}
          >
            <X size={12} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex flex-1 flex-col overflow-auto">
        {isPdf ? (
          <Webview
            // Ask Chromium's PDF viewer to open with both the thumbnail/bookmark
            // sidebar and the top toolbar hidden, for a clean embedded preview.
            src={`${toFileUrl(path)}#toolbar=0&navpanes=0`}
            partition={PDF_PREVIEW_PARTITION}
            plugins
            className="flex-1"
            style={{ display: 'flex', width: '100%', height: '100%', border: 'none' }}
          />
        ) : loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 size={20} className="animate-spin text-dim" />
          </div>
        ) : error ? (
          <div className="p-4 text-xs text-error">
            {error.kind === 'message'
              ? error.text
              : error.kind === 'readFailed'
                ? t('files.preview.readFailed')
                : t('files.preview.saveFailed')}
          </div>
        ) : content === null || savedContent === null ? null : viewMode === 'preview' && isMarkdown ? (
          <div className="markdown-body text-sm p-4">
            <MarkdownRenderer content={content} />
          </div>
        ) : viewMode === 'preview' && isHtml ? (
          <div className="flex flex-1 flex-col">
            {workspaceTrusted === false && (
              <div className="flex items-center justify-between gap-2 border-b border-warning-bg bg-warning-bg px-3 py-1.5 text-xs text-warning">
                <span className="flex items-center gap-1.5">
                  <ShieldAlert size={13} className="shrink-0" />
                  {t('files.preview.scriptsDisabledNotice')}
                </span>
                <button
                  type="button"
                  onClick={() => void handleTrustWorkspace()}
                  className="shrink-0 rounded-md border border-border-strong bg-surface px-2 py-1 text-primary transition-colors hover:border-border-strong-hover"
                >
                  {t('permissionRules.trustWorkspaceButton')}
                </button>
              </div>
            )}
            <Webview
              key={reloadKey}
              src={toFileUrl(path)}
              partition={HTML_PREVIEW_PARTITION}
              className="flex-1"
              style={{ display: 'flex', width: '100%', height: '100%', border: 'none' }}
            />
          </div>
        ) : (
          <CodeEditor
            filePath={displayPath}
            value={content}
            savedValue={savedContent}
            readOnly={false}
            onChange={handleChange}
          />
        )}
      </div>
    </div>
  )
}
