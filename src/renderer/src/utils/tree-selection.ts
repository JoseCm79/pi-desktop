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
