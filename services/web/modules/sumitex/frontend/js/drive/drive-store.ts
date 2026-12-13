/**
 * The dashboard's stars and your recent opens (the server's side:
 * app/src/drive/). A small store outside React, so the project list's
 * filters ("Starred", "Recent") can read it; components follow changes with
 * useDriveVersion().
 *
 * Starring is shown at once and undone if the server refuses.
 */
import { useSyncExternalStore } from 'react'
import { getJSON, postJSON } from '@/infrastructure/fetch-json'
import { debugConsole } from '@/utils/debugging'

export type StarKind = 'project' | 'folder'

type DriveData = {
  stars: Record<StarKind, string[]>
  recent: { project_id: string; opened_at: string }[]
}

const stars: Record<StarKind, Set<string>> = {
  project: new Set(),
  folder: new Set(),
}
const opened = new Map<string, string>()
let version = 0
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

function changed() {
  version++
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  loadDrive()
  return () => {
    listeners.delete(listener)
  }
}

/** Re-renders when stars or opens change; the number is only a version */
export function useDriveVersion() {
  return useSyncExternalStore(subscribe, () => version)
}

/** Fetch once per page */
export function loadDrive() {
  loading ??= getJSON<DriveData>('/sumitex/drive')
    .then(data => {
      for (const kind of ['project', 'folder'] as StarKind[]) {
        stars[kind] = new Set(data.stars?.[kind] ?? [])
      }
      opened.clear()
      for (const open of data.recent ?? []) {
        opened.set(open.project_id, open.opened_at)
      }
      changed()
    })
    .catch(error => {
      debugConsole.error(error)
      loading = null
    })
  return loading
}

export const isStarred = (kind: StarKind, id: string) => stars[kind].has(id)

/** When you last opened the project (ISO time), if you have */
export const openedAt = (projectId: string) => opened.get(projectId)

/** Star or unstar; resolves false if the server refused */
export async function setStarred(
  kind: StarKind,
  ids: string[],
  starred: boolean
): Promise<boolean> {
  const before = new Set(stars[kind])
  for (const id of ids) {
    if (starred) stars[kind].add(id)
    else stars[kind].delete(id)
  }
  changed()
  try {
    await postJSON('/sumitex/drive/stars', { body: { kind, ids, starred } })
    return true
  } catch (error) {
    debugConsole.error(error)
    stars[kind] = before
    changed()
    return false
  }
}
