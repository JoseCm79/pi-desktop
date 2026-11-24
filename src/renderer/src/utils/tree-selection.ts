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
