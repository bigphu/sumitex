/**
 * Moving on the Drive-style dashboard, as the server's rules have it
 * (app/src/folders/folder-rules.mjs):
 *
 * - Your own project lives in one folder: moving it takes it out of the one
 *   it was in; moving it to the top ("Your projects") takes it out of any.
 * - Someone else's project gets a shortcut in the folder. Moving it from
 *   the open folder moves that shortcut; to the top, removes it.
 * - A folder moves with everything in it (not into itself, at most five
 *   deep).
 * - Your projects can go in a folder shared with you, if you can add to it;
 *   they stay yours. Folders, and others' projects, can't.
 * - What moves is shared with whoever its new folder is shared with, and no
 *   longer with the old one's: the message says who, and offers Undo.
 */
import { useCallback, useMemo, useState } from 'react'
import { useProjectListContext } from '@/features/project-list/context/project-list-context'
import {
  addProjectsToTag,
  moveTag,
  removeProjectsFromTag,
} from '@/features/project-list/util/api'
import { debugConsole } from '@/utils/debugging'
import { homeOf, moveProblem, parentOf } from '../folders/folder-tree'
import { notify } from './drive-notice'
import { useOpenFolder, plural } from './drive-model'
import { carriesItems, droppedItems, type DraggedItems } from './drag-items'
import { accessChange, describeAccess } from './access-change'

const failed = (what: string) => (error: unknown) => {
  debugConsole.error(error)
  notify(`Could not ${what}. Reload the page and try again.`)
}

export function useDriveMoves() {
  const {
    tags: own,
    sharedFolders,
    visibleProjects,
    addProjectToTagInView,
    removeProjectFromTagInView,
    moveTagInView,
  } = useProjectListContext()
  const openFolder = useOpenFolder()
  // Your folders, and those shared with you: a project of yours lives in one
  const tags = useMemo(() => [...own, ...sharedFolders], [own, sharedFolders])

  // A project not on the page counts as yours, as the list does
  const owns = useCallback(
    (id: string) =>
      (visibleProjects.find(project => project.id === id)?.accessLevel ??
        'owner') === 'owner',
    [visibleProjects]
  )
  const isShortcutIn = (folderId: string, projectId: string) =>
    Boolean(
      tags
        .find(tag => tag._id === folderId)
        ?.shortcut_ids?.includes(projectId)
    )

  const moveTo = useCallback(
    (target: string | null, { projects, folders }: DraggedItems) => {
      let moved = 0
      const problems = new Set<string>()
      // The requests under way, and how to take each move back
      const requests: Promise<unknown>[] = []
      const undo: (() => Promise<unknown>)[] = []
      const movedItems: DraggedItems = { projects: [], folders: [] }
      const send = (request: Promise<unknown>, onFail: (error: unknown) => void) => {
        requests.push(request.catch(onFail))
      }
      const putBack = (folderId: string, ids: string[]) => {
        for (const id of ids) addProjectToTagInView(folderId, id)
        return addProjectsToTag(folderId, ids)
      }
      const takeOut = (folderId: string, ids: string[]) => {
        for (const id of ids) removeProjectFromTagInView(folderId, id)
        return removeProjectsFromTag(folderId, ids)
      }

      const here = tags.find(tag => tag._id === target)
      for (const id of folders) {
        const tag = tags.find(tag => tag._id === id)
        if (!tag || tag.shared) continue
        const problem = here?.shared
          ? 'A folder can’t go in one shared with you'
          : moveProblem(tags, id, target)
        if (problem) {
          if (problem !== 'It is already there') problems.add(problem)
          continue
        }
        const before = parentOf(tags, tag)
        moveTagInView(id, target)
        moved++
        movedItems.folders.push(id)
        send(moveTag(id, target), error => {
          moveTagInView(id, before)
          failed('move the folder')(error)
        })
        undo.push(() => {
          moveTagInView(id, before)
          return moveTag(id, before)
        })
      }

      const source = openFolder?._id
      if (target) {
        const ids = projects.filter(
          id =>
            !(here?.project_ids ?? []).includes(id) &&
            (!here?.shared || owns(id))
        )
        if (here?.shared && projects.some(id => !owns(id))) {
          problems.add('Only your own projects can go in a folder shared with you')
        }
        if (ids.length) {
          send(putBack(target, ids), failed('move the projects'))
          // Your own go back where they lived; new shortcuts go
          const homes = new Map<string | null, string[]>()
          for (const id of ids) {
            const home = owns(id) ? (homeOf(tags, id)?._id ?? null) : null
            homes.set(home, [...(homes.get(home) ?? []), id])
          }
          for (const [home, back] of homes) {
            undo.push(() => (home ? putBack(home, back) : takeOut(target, back)))
          }
          movedItems.projects.push(...ids)
        }
        // Someone else's project shown here by a shortcut: the shortcut moves
        const leaving = ids.filter(
          id => !owns(id) && source && source !== target && isShortcutIn(source, id)
        )
        if (source && leaving.length) {
          send(takeOut(source, leaving), failed('remove the shortcuts'))
          undo.push(() => putBack(source, leaving))
        }
        moved += ids.length
      } else {
        const byFolder = new Map<string, string[]>()
        for (const id of projects) {
          const from = owns(id)
            ? homeOf(tags, id)?._id
            : source && isShortcutIn(source, id)
              ? source
              : undefined
          if (from) byFolder.set(from, [...(byFolder.get(from) ?? []), id])
          else if (!owns(id) && source && here === undefined) {
            problems.add('That project is someone else’s, and lives in this folder')
          }
        }
        for (const [from, ids] of byFolder) {
          send(takeOut(from, ids), failed('move the projects'))
          undo.push(() => putBack(from, ids))
          movedItems.projects.push(...ids)
          moved += ids.length
        }
      }

      const where = target
        ? (tags.find(tag => tag._id === target)?.name ?? 'the folder')
        : 'Your projects'
      if (moved) {
        const change = accessChange(tags, movedItems, target, owns)
        notify(
          `Moved ${plural(moved, 'item')} to ${where}.` +
            (change ? ` ${describeAccess(change, true)}` : ''),
          {
            label: 'Undo',
            run: async () => {
              // Not before the moves themselves have reached the server
              await Promise.all(requests)
              const done = await Promise.allSettled(undo.map(step => step()))
              const error = done.find(result => result.status === 'rejected')
              if (error) failed('undo the move')(error.reason)
              else notify(`Moved ${plural(moved, 'item')} back`)
            },
          }
        )
      } else if (problems.size) notify([...problems].join('. '))
      else notify(`Already in ${where}`)
    },
    [
      tags,
      openFolder,
      owns,
      addProjectToTagInView,
      removeProjectFromTagInView,
      moveTagInView,
    ] // eslint-disable-line react-hooks/exhaustive-deps
  )

  /** Shortcuts to others' projects (your own live in one folder) */
  const addShortcuts = useCallback(
    (target: string, projectIds: string[]) => {
      const here = tags.find(tag => tag._id === target)
      const others = projectIds.filter(id => !owns(id))
      const ids = others.filter(id => !(here?.project_ids ?? []).includes(id))
      for (const id of ids) addProjectToTagInView(target, id)
      if (ids.length) {
        addProjectsToTag(target, ids).catch(failed('add the shortcuts'))
      }
      const name = here?.name ?? 'the folder'
      if (ids.length) notify(`Added ${plural(ids.length, 'shortcut')} in ${name}`)
      else if (others.length) notify(`Already in ${name}`)
      else notify('Your own projects live in one folder: use Move instead')
    },
    [tags, owns, addProjectToTagInView]
  )

  return { moveTo, addShortcuts, owns }
}

/**
 * A place items can be dropped on: a folder, or the top (null). `over` is
 * true while a drag hovers it.
 */
export function useDropTarget(
  target: string | null,
  moveTo: (target: string | null, items: DraggedItems) => void,
  enabled = true // a folder shared with you takes no drops
) {
  const [over, setOver] = useState(false)
  if (!enabled) return { over: false, props: {} }
  const props = {
    onDragOver: (event: React.DragEvent) => {
      if (!carriesItems(event)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      if (!over) setOver(true)
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node)) {
        setOver(false)
      }
    },
    onDrop: (event: React.DragEvent) => {
      if (!carriesItems(event)) return
      event.preventDefault()
      event.stopPropagation()
      setOver(false)
      const items = droppedItems(event)
      // Not onto itself
      items.folders = items.folders.filter(id => id !== target)
      if (items.projects.length || items.folders.length) moveTo(target, items)
    },
  }
  return { over, props }
}

/** "Your projects" in the sidebar: dropping there moves to the top */
export function useSidebarDrop(filter: string) {
  const { moveTo } = useDriveMoves()
  const drop = useDropTarget(null, moveTo)
  return filter === 'owned' ? drop : { over: false, props: {} }
}
