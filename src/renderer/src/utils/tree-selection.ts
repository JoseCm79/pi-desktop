/** Paths the user picked, with children of a selected folder left out. */
export function selectionRoots(paths: readonly string[]): string[] {
  const unique = [...new Set(paths.map((path) => path.replace(/\\/g, '/')))].filter(Boolean)
  return unique.filter((path) => !unique.some((other) => other !== path && path.startsWith(`${other}/`)))
}

export function parentDir(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  return slash < 0 ? '' : normalized.slice(0, slash)
}

export function joinRel(dir: string, name: string): string {
  const clean = name.replace(/^[\\/]+|[\\/]+$/g, '')
  return dir ? `${dir.replace(/\\/g, '/')}/${clean}` : clean
}

/** True when `child` is `parent` or lives inside it. */
export function isInside(parent: string, child: string): boolean {
  const from = parent.replace(/\\/g, '/')
  const to = child.replace(/\\/g, '/')
  return to === from || to.startsWith(`${from}/`)
}

export function rangeBetween(order: readonly string[], from: string, to: string): string[] {
  const start = order.indexOf(from)
  const end = order.indexOf(to)
  if (start < 0 || end < 0) return [to]
  const [low, high] = start < end ? [start, end] : [end, start]
  return order.slice(low, high + 1)
}

export function baseName(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  return slash < 0 ? normalized : normalized.slice(slash + 1)
}

/** A single file or folder name. Nested paths and ".." stay rejected. */
export function isSafeEntryName(name: string): boolean {
  const trimmed = name.trim()
  return Boolean(trimmed) && trimmed !== '.' && trimmed !== '..' && !/[\\/]/.test(trimmed)
}

/**
 * Next free name for a paste. Files keep their extension (`note copy.txt`).
 * Folders are not split on a dot (`docs.old` -> `docs.old copy`).
 */
export function uniqueCopyName(name: string, taken: readonly string[], directory: boolean): string {
  const used = new Set(taken.map((item) => item.toLowerCase()))
  const dot = !directory ? name.lastIndexOf('.') : -1
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  const candidate = (index: number): string => {
    if (index === 0) return name
    if (index === 1) return `${stem} copy${ext}`
    return `${stem} copy ${index}${ext}`
  }
  for (let index = 0; index < 1000; index++) {
    const next = candidate(index)
    if (!used.has(next.toLowerCase())) return next
  }
  return `${stem} copy ${Date.now()}${ext}`
}

export type ClipboardMode = 'copy' | 'cut'

export type ClipboardState = {
  mode: ClipboardMode
  paths: string[]
}

export function clipboardFrom(mode: ClipboardMode, paths: readonly string[]): ClipboardState {
  return { mode, paths: selectionRoots(paths) }
}

export type PasteOp = {
  from: string
  to: string
}

function normRel(path: string): string {
  return path.replace(/\\/g, '/')
}

/** Planned copy/cut destinations before touching the filesystem. */
export function pasteOps(
  clipboard: ClipboardState,
  destDir: string,
  taken: readonly string[],
  isDirectory: (path: string) => boolean
): PasteOp[] {
  const dest = normRel(destDir)
  const ops: PasteOp[] = []
  const reserved = [...taken]

  for (const raw of clipboard.paths) {
    const from = normRel(raw)
    const directory = isDirectory(from)

    if (directory && isInside(from, dest) && dest !== from) {
      throw new Error('into-self')
    }

    if (clipboard.mode === 'cut') {
      if (parentDir(from) === dest) continue
      const name = baseName(from)
      const to = normRel(joinRel(dest, name))
      if (to === from) continue
      if (reserved.some((item) => item.toLowerCase() === name.toLowerCase())) continue
      ops.push({ from, to })
      continue
    }

    const name = uniqueCopyName(baseName(from), reserved, directory)
    reserved.push(name)
    ops.push({ from, to: normRel(joinRel(dest, name)) })
  }

  return ops
}

export type ArrowKey = 'ArrowDown' | 'ArrowUp' | 'ArrowLeft' | 'ArrowRight'

export type ArrowAction =
  | { kind: 'none' }
  | { kind: 'select'; path: string }
  | { kind: 'collapse'; path: string }
  | { kind: 'expand'; path: string }

export type ArrowContext = {
  visible: readonly string[]
  selected: string | null
  expanded: ReadonlySet<string>
  isDirectory: (path: string) => boolean
  /** First child path in tree order when the folder is expanded in the UI model. */
  firstChild: (path: string) => string | null
}

/** Keyboard navigation over the flattened visible rows of the file tree. */
export function arrowAction(key: ArrowKey, ctx: ArrowContext): ArrowAction {
  const { visible, selected, expanded, isDirectory, firstChild } = ctx

  if (key === 'ArrowDown' || key === 'ArrowUp') {
    if (visible.length === 0) return { kind: 'none' }
    if (selected == null) {
      return {
        kind: 'select',
        path: normRel(key === 'ArrowDown' ? visible[0] : visible[visible.length - 1]),
      }
    }
    const index = visible.findIndex((row) => normRel(row) === normRel(selected))
    if (index < 0) {
      return { kind: 'select', path: normRel(visible[0]) }
    }
    if (key === 'ArrowDown') {
      if (index >= visible.length - 1) return { kind: 'none' }
      return { kind: 'select', path: normRel(visible[index + 1]) }
    }
    if (index <= 0) return { kind: 'none' }
    return { kind: 'select', path: normRel(visible[index - 1]) }
  }

  if (selected == null) return { kind: 'none' }

  const path = normRel(selected)

  if (key === 'ArrowLeft') {
    if (isDirectory(path) && expanded.has(path)) {
      return { kind: 'collapse', path }
    }
    const parent = parentDir(path)
    if (parent) {
      return { kind: 'select', path: normRel(parent) }
    }
    return { kind: 'none' }
  }

  if (key === 'ArrowRight') {
    if (!isDirectory(path)) return { kind: 'none' }
    if (!expanded.has(path)) {
      return { kind: 'expand', path }
    }
    const child = firstChild(path)
    if (child) {
      return { kind: 'select', path: normRel(child) }
    }
    return { kind: 'none' }
  }

  return { kind: 'none' }
}

/** Caret selection end on rename focus: file stem, or full name for folders and dotfiles. */
export function nameSelectionEnd(name: string, directory: boolean): number {
  if (directory) return name.length
  const dot = name.lastIndexOf('.')
  return dot > 0 ? dot : name.length
}

/** Stable context-menu id order for the file tree. */
export const TREE_MENU_IDS = [
  'new-file',
  'new-folder',
  'cut',
  'copy',
  'paste',
  'copy-path',
  'copy-relative-path',
  'rename',
  'delete',
] as const

export type TreeMenuId = (typeof TREE_MENU_IDS)[number]

const DRAG_THRESHOLD_PX = 4

/** True once the pointer has moved at least four pixels on either axis (drag, not click). */
export function dragPastThreshold(dx: number, dy: number): boolean {
  return Math.max(Math.abs(dx), Math.abs(dy)) >= DRAG_THRESHOLD_PX
}

export type RowClickAction =
  | { kind: 'range'; path: string }
  | { kind: 'toggle'; path: string }
  | { kind: 'select-dir'; path: string }
  | { kind: 'open-file'; path: string }

/** Plain click on a folder selects it without toggling expand; files open on click. */
export function rowClick(
  path: string,
  isDirectory: boolean,
  modifiers: { shiftKey: boolean; toggleKey: boolean; hasAnchor: boolean }
): RowClickAction {
  const normalized = normRel(path)
  if (modifiers.shiftKey && modifiers.hasAnchor) return { kind: 'range', path: normalized }
  if (modifiers.toggleKey) return { kind: 'toggle', path: normalized }
  if (isDirectory) return { kind: 'select-dir', path: normalized }
  return { kind: 'open-file', path: normalized }
}

/** Target folder for create/paste when the selection is a file vs folder. */
export function createDestination(paths: readonly string[], isDirectory: boolean): string {
  const roots = selectionRoots(paths)
  if (roots.length !== 1) return roots[0] ? parentDir(roots[0]) : ''
  if (isDirectory) return normRel(roots[0])
  return parentDir(roots[0])
}

/** Folder that should receive a drop for this row (the row itself or its parent). */
export function dropDirectory(path: string, isDirectory: boolean): string {
  return isDirectory ? normRel(path) : parentDir(path)
}
