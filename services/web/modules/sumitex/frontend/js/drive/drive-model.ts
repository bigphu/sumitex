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
  const { tags, selectedTagId } = useProjectListContext()
  if (!selectedTagId || selectedTagId === UNCATEGORIZED_KEY) return undefined
  return tags.find(tag => tag._id === selectedTagId)
}

/** The folders shown above the projects in the current view */
export function useDriveFolders(): Tag[] {
  const { tags, filter, selectedTagId, searchText, sort } =
    useProjectListContext()
  const driveVersion = useDriveVersion()

  return useMemo(() => {
    const query = searchText.trim().toLowerCase()
    let list: Tag[]
    if (selectedTagId && selectedTagId !== UNCATEGORIZED_KEY) {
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
      list = query ? tags : tags.filter(tag => parentOf(tags, tag) === null)
    } else if (filter === 'starred') {
      list = tags.filter(tag => isStarred('folder', tag._id))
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
  }, [tags, filter, selectedTagId, searchText, sort, driveVersion]) // eslint-disable-line react-hooks/exhaustive-deps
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
