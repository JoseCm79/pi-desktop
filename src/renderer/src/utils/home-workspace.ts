import { useEffect, useState } from 'react'
import { pathsEqual } from '../../../shared/path-compare'
import type { Workspace } from '../../../shared/ipc-contracts'

/** The signed-in user's profile path, or null until the main process answers. */
export function useHomePath(): string | null {
  const [homePath, setHomePath] = useState<string | null>(null)
  useEffect(() => {
    let cancel = false
    void window.piDesktop.system.getPath('home').then((path) => {
      if (!cancel) setHomePath(path)
    })
    return () => {
      cancel = true
    }
  }, [])
  return homePath
}

/** The Home workspace is the user profile. Its tree is the whole disk of personal files. */
export function isHomeWorkspace(workspace: Pick<Workspace, 'path'> | null, homePath: string | null): boolean {
  if (!workspace || !homePath) return false
  return pathsEqual(workspace.path, homePath)
}
