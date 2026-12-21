/**
 * What the Drive-style dashboard shows (drive-view.tsx): which folders sit
 * above the projects in each view, and how items are named for selection.
 *
 * - An open folder: its subfolders (a search: every folder inside it whose
 *   name matches).
 * - "Your projects" (My projects): the top-level folders (a search: any).
 * - "Starred": your starred folders.
 * - Elsewhere (Home, Shared with me, Recent, Archived, Trash): no folders.
 *
 * Folders are sorted by name (by when they last changed when the list is
 * sorted by date); they always come before the projects, as in Drive.
 */
import { useMemo } from 'react'
import type { Tag } from '../../../../../app/src/Features/Tags/types'
import type { Project } from '../../../../../types/project/dashboard/api'
import {
  UNCATEGORIZED_KEY,
  useProjectListContext,
} from '@/features/project-list/context/project-list-context'
import { folderAndDescendants, parentOf } from '../folders/folder-tree'
import { isStarred, useDriveVersion } from './drive-store'

export type DriveItem =
  | { kind: 'folder'; key: string; id: string; tag: Tag }
  | { kind: 'project'; key: string; id: string; project: Project }

export const folderKey = (id: string) => `f:${id}`
export const projectKey = (id: string) => `p:${id}`
export const keyId = (key: string) => key.slice(2)
export const isFolderKey = (key: string) => key.startsWith('f:')

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The open folder, if one is open */
export function useOpenFolder(): Tag | undefined {
  const { tags, sharedFolders, selectedTagId } = useProjectListContext()
  if (!selectedTagId || selectedTagId === UNCATEGORIZED_KEY) return undefined
  return (
    tags.find(tag => tag._id === selectedTagId) ??
    sharedFolders.find(tag => tag._id === selectedTagId)
  )
}

/** Is it a folder someone shared with you (not one of your own)? */
export const isSharedFolder = (tag: Tag | undefined) => Boolean(tag?.shared)

/** May you put projects and folders in it? Yours, or shared with you so */
export const canAddTo = (tag: Tag | undefined) =>
  Boolean(tag && (!tag.shared || tag.shared.can_add))

/** May you share it? Yours, or one whose owner lets you */
export const canShare = (tag: Tag) =>
  !tag.shared || Boolean(tag.shared.permissions?.includes('share'))

/** The folder that is still new to you: this one, or one above it */
export function newAbove(sharedFolders: Tag[], tag: Tag): string | undefined {
  const seen = new Set<string>()
  for (let at: Tag | undefined = tag; at && !seen.has(at._id); ) {
    if (at.shared?.is_new) return at._id
    seen.add(at._id)
    const up: string | null = parentOf(sharedFolders, at)
    at = sharedFolders.find(other => other._id === up)
  }
  return undefined
}

/** The folder list a folder belongs to: yours, or those shared with you */
export function useFolderListOf() {
  const { tags, sharedFolders } = useProjectListContext()
  return (tag: Tag | undefined) => (isSharedFolder(tag) ? sharedFolders : tags)
}

/** The folders shown above the projects in the current view */
export function useDriveFolders(): Tag[] {
  const { tags: own, sharedFolders, filter, selectedTagId, searchText, sort } =
    useProjectListContext()
  const driveVersion = useDriveVersion()

  return useMemo(() => {
    const query = searchText.trim().toLowerCase()
    let list: Tag[]
    if (selectedTagId && selectedTagId !== UNCATEGORIZED_KEY) {
      // the open folder's own list: yours, or the shared ones
      const tags = own.some(tag => tag._id === selectedTagId)
        ? own
        : sharedFolders
      if (!tags.some(tag => tag._id === selectedTagId)) return []
      list = query
        ? folderAndDescendants(tags, selectedTagId)
            .filter(id => id !== selectedTagId)
            .map(id => tags.find(tag => tag._id === id))
            .filter((tag): tag is Tag => Boolean(tag))
        : tags.filter(tag => parentOf(tags, tag) === selectedTagId)
    } else if (selectedTagId === UNCATEGORIZED_KEY) {
      return []
    } else if (filter === 'owned') {
      list = query ? own : own.filter(tag => parentOf(own, tag) === null)
    } else if (filter === 'shared') {
      // as Drive's "Shared with me": the folders shared with you
      list = query
        ? sharedFolders
        : sharedFolders.filter(tag => parentOf(sharedFolders, tag) === null)
    } else if (filter === 'starred') {
      list = [...own, ...sharedFolders].filter(tag =>
        isStarred('folder', tag._id)
      )
    } else {
      return []
    }
    if (query) list = list.filter(tag => tag.name.toLowerCase().includes(query))
    // By name; by date (newest first, as projects) when sorted by date
    const sorted = [...list].sort((a, b) => byName.compare(a.name, b.name))
    if (sort.by === 'lastUpdated' && filter !== 'recent') {
      sorted.sort((a, b) =>
        (a.updated_at ?? '').localeCompare(b.updated_at ?? '')
      )
      if (sort.order === 'desc') sorted.reverse()
    } else if (sort.by === 'title' && sort.order === 'desc') {
      sorted.reverse()
    }
    return sorted
    // driveVersion: stars changed
  }, [own, sharedFolders, filter, selectedTagId, searchText, sort, driveVersion]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Folders, then projects, as shown */
export function driveItems(folders: Tag[], projects: Project[]): DriveItem[] {
  return [
    ...folders.map(tag => ({
      kind: 'folder' as const,
      key: folderKey(tag._id),
      id: tag._id,
      tag,
    })),
    ...projects.map(project => ({
      kind: 'project' as const,
      key: projectKey(project.id),
      id: project.id,
      project,
    })),
  ]
}

/** What a folder holds directly: its subfolders and projects */
export function folderItemCount(tags: Tag[], tag: Tag) {
  const subfolders = tags.filter(other => parentOf(tags, other) === tag._id)
  return subfolders.length + (tag.project_ids?.length ?? 0)
}

export const plural = (n: number, word: string) =>
  `${n} ${word}${n === 1 ? '' : 's'}`
