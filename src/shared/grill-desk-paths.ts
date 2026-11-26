import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

/** Same layout as pi-grill `sessionPaths` (directory + json path). */
export function grillStatePath(cwd: string, content: string): string {
  const paths = grillStatePaths(cwd, content)
  return paths.json
}

export function grillProjectDirectory(cwd: string, tempRoot = os.tmpdir()): string {
  const project = `${path.basename(cwd) || 'root'}-${createHash('sha1').update(cwd).digest('hex').slice(0, 8)}`
  return path.join(tempRoot, 'grill', project)
}

export function grillStatePaths(
  cwd: string,
  content: string,
  tempRoot = os.tmpdir(),
): { directory: string; json: string } {
  const directory = grillProjectDirectory(cwd, tempRoot)
  const digest = createHash('sha1').update(content).digest('hex')
  return {
    directory,
    json: path.join(directory, `${digest}.json`),
  }
}
