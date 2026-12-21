/**
 * What can be done with a folder, in one place: its menu, and the dialogs
 * the menu opens. The dashboard's main area, the open folder's heading and
 * the sidebar's Folders panel all use it, so a folder has the same menu
 * everywhere:
 *
 *   const actions = useRef<FolderActionsHandle>(null)
 *   <FolderActions ref={actions} />
 *   actions.current?.openMenu(tag, x, y)
 *
 * - A folder of yours: share it (the link and "Editors can add" are switches
 *   right in the menu), make projects and folders in it, move, star, rename,
 *   duplicate, download, delete (with Undo).
 * - One shared with you: add to it, share or download it, as far as its
 *   owner lets you; star it, or take it off your dashboard. A folder you made in it is yours to
 *   rename, and to delete while it is empty.
 */
import {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react'
import {
  Copy,
  CopySimple,
  DownloadSimple,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSimple,
  Link,
  PencilSimple,
  Star,
  Trash,
  UserPlus,
  UsersThree,
  X,
} from '@phosphor-icons/react'
import type { SharedTo, Tag } from '../../../../../app/src/Features/Tags/types'
import { useProjectListContext } from '@/features/project-list/context/project-list-context'
import useTag from '@/features/project-list/hooks/use-tag'
import NewProjectButtonModal from '@/features/project-list/components/new-project-button/new-project-button-modal'
import { getJSON, postJSON } from '@/infrastructure/fetch-json'
import { useLocation } from '@/shared/hooks/use-location'
import { debugConsole } from '@/utils/debugging'
import {
  canAddSubfolder,
  folderAndDescendants,
  folderProjectIds,
  parentOf,
} from '../folders/folder-tree'
import { audienceOf, describeAudience, roleCan } from './access-change'
import DriveMenu, { tidy, type MenuEntry } from './drive-menu'
import { canShare, folderItemCount, plural } from './drive-model'
import { notify } from './drive-notice'
import { isStarred, setStarred, useDriveVersion } from './drive-store'
import MoveDialog from './move-dialog'
import ShareDialog, { sharedToOf, type Sharing } from './share-dialog'
import { useDriveMoves } from './use-drive-moves'

export type FolderActionsHandle = {
  /** withKeys: it is the selected item, which the keys act on */
  openMenu: (tag: Tag, x: number, y: number, withKeys?: boolean) => void
  share: (tag: Tag) => void
  rename: (tag: Tag) => void
  remove: (tag: Tag) => void
  /** Make a folder in this one (null: at the top) */
  newFolder: (parentId: string | null) => void
  newProject: (tag: Tag) => void
}

const click = { preventDefault() {} } as React.MouseEvent
const said = (error: any, fallback: string) => error?.data?.message || fallback

/** Copy a folder's link, as the browser knows this site */
async function copyFolderLink(folderId: string) {
  try {
    const { link } = await getJSON<Sharing>(`/sumitex/folders/${folderId}/sharing`)
    if (!link) return notify('Its link is off')
    await navigator.clipboard.writeText(window.location.origin + link.path)
    notify('Link copied')
  } catch (error) {
    debugConsole.error(error)
    notify('Could not copy the link. It is in Share… too.')
  }
}

type Props = {
  /** A folder was asked for inside this one (the sidebar unfolds it) */
  onNewInside?: (parentId: string) => void
}

const FolderActions = forwardRef<FolderActionsHandle, Props>(
  function FolderActions({ onNewInside }, ref) {
    const {
      tags,
      sharedFolders,
      selectTag,
      selectFilter,
      selectedTagId,
      setSelectedProjectIds,
      setFolderSharedOut,
      patchFolder,
      removeSharedFolder,
      refreshFolders,
    } = useProjectListContext()
    useDriveVersion()
    const location = useLocation()
    const { moveTo, owns } = useDriveMoves()

    const [menu, setMenu] = useState<{
      id: string
      x: number
      y: number
      withKeys: boolean
    } | null>(null)
    const [sharing, setSharing] = useState<Tag | null>(null)
    const [moving, setMoving] = useState<Tag | null>(null)
    const [projectIn, setProjectIn] = useState<Tag | null>(null)

    const refresh = useCallback(
      () => refreshFolders().catch(debugConsole.error),
      [refreshFolders]
    )

    const onDeleted = useCallback(
      (tag: Tag) => {
        const wasOpen = tag._id === selectedTagId
        if (wasOpen) {
          const up = parentOf(tag.shared ? sharedFolders : tags, tag)
          if (up) selectTag(up)
          else selectFilter(tag.shared ? 'shared' : 'owned')
        }
        // What others had put in it is no longer on your dashboard
        refresh()
        if (tag.shared) return notify(`Deleted “${tag.name}”`)
        notify(`Deleted “${tag.name}”. Its projects are kept.`, {
          label: 'Undo',
          run: async () => {
            try {
              await postJSON(`/sumitex/folders/${tag._id}/restore`)
              await refresh()
              if (wasOpen) selectTag(tag._id)
              notify(`“${tag.name}” is back`)
            } catch (error) {
              debugConsole.error(error)
              notify(said(error, 'Could not undo that'))
            }
          },
        })
      },
      [refresh, tags, sharedFolders, selectedTagId, selectTag, selectFilter]
    )
    const {
      openCreateTagModal,
      handleEditTag,
      handleDeleteTag,
      CreateTagModal,
      EditTagModal,
      DeleteTagModal,
    } = useTag(onDeleted)

    const newFolder = useCallback(
      (parentId: string | null) => {
        // Upstream's dialog puts the selected projects in the new folder
        setSelectedProjectIds(new Set())
        if (parentId) onNewInside?.(parentId)
        openCreateTagModal(parentId)
      },
      [openCreateTagModal, setSelectedProjectIds, onNewInside]
    )

    useImperativeHandle(
      ref,
      () => ({
        openMenu: (tag, x, y, withKeys = false) =>
          setMenu({ id: tag._id, x, y, withKeys }),
        share: setSharing,
        rename: tag => handleEditTag(click, tag._id),
        remove: tag => handleDeleteTag(click, tag._id),
        newFolder,
        newProject: setProjectIn,
      }),
      [handleEditTag, handleDeleteTag, newFolder]
    )

    // ---------- the switches ----------

    const changeLink = async (tag: Tag, role: 'viewer' | null) => {
      const before = tag.shared_to ?? null
      const people = before?.people ?? []
      // Shown at once; then as the server has it
      const next: SharedTo | null =
        role || people.length ? { people, link: role, joined: before?.joined } : null
      setFolderSharedOut(tag._id, next)
      const base = `/sumitex/folders/${tag._id}/sharing`
      try {
        await postJSON(`${base}/link`, { body: { role } })
        setFolderSharedOut(tag._id, sharedToOf(await getJSON<Sharing>(base)))
        if (role) {
          notify('Link sharing is on: anyone with the link can view', {
            label: 'Copy link',
            run: () => copyFolderLink(tag._id),
          })
        } else {
          notify('Link sharing is off')
          refresh() // what those people had put in it left with them
        }
      } catch (error) {
        debugConsole.error(error)
        setFolderSharedOut(tag._id, before)
        notify(said(error, 'Could not change the link. Try again.'))
      }
    }

    const switchLink = (tag: Tag) => {
      if (!tag.shared_to?.link) return changeLink(tag, 'viewer')
      const joined = tag.shared_to.joined ?? 0
      if (!joined) return changeLink(tag, null)
      // Others would lose the folder: not on one click
      setMenu(null)
      notify(
        `${plural(joined, 'person').replace('persons', 'people')} joined “${tag.name}” with its link, and would lose access.`,
        { label: 'Turn off', run: () => changeLink(tag, null) }
      )
    }

    const switchEditorsAdd = async (tag: Tag) => {
      const on = tag.editors_add === false
      patchFolder(tag._id, { editors_add: on ? undefined : false })
      try {
        await postJSON(`/sumitex/folders/${tag._id}/sharing/editors-add`, {
          body: { on },
        })
      } catch (error) {
        debugConsole.error(error)
        patchFolder(tag._id, { editors_add: tag.editors_add })
        notify('Could not change that. Try again.')
      }
    }

    // ---------- whole folders ----------

    const duplicate = async (tag: Tag) => {
      notify(`Copying “${tag.name}”…`, undefined, 10 * 60 * 1000)
      try {
        const { folder_id: id, copied, skipped, failed } = await postJSON<{
          folder_id: string
          copied: number
          skipped: number
          failed: string[]
        }>(`/sumitex/folders/${tag._id}/duplicate`)
        await refresh()
        notify(
          [
            `Copied “${tag.name}” with ${plural(copied, 'project')}. Only you can open the copy.`,
            skipped && `${plural(skipped, 'project')} of other people ${skipped === 1 ? 'was' : 'were'} left out.`,
            failed.length && `Could not copy ${failed.map(name => `“${name}”`).join(', ')}.`,
          ]
            .filter(Boolean)
            .join(' '),
          { label: 'Open', run: () => selectTag(id) }
        )
      } catch (error) {
        debugConsole.error(error)
        notify(said(error, 'Could not copy the folder. Try again.'))
      }
    }

    const download = async (tag: Tag) => {
      const url = `/sumitex/folders/${tag._id}/download`
      try {
        await getJSON(`${url}?check=1`) // is there something to download?
        notify(`Downloading “${tag.name}”…`)
        location.assign(url)
      } catch (error) {
        debugConsole.error(error)
        notify(said(error, 'Could not download the folder. Try again.'))
      }
    }

    const star = async (tag: Tag) => {
      const starred = !isStarred('folder', tag._id)
      const ok = await setStarred('folder', [tag._id], starred)
      notify(
        ok === false
          ? 'Could not change the star. Try again.'
          : starred
            ? `Starred “${tag.name}”`
            : `Removed the star of “${tag.name}”`
      )
    }

    const leave = async (tag: Tag) => {
      try {
        await postJSON(`/sumitex/folders/${tag._id}/sharing/leave`)
        removeSharedFolder(tag._id)
        notify(`Removed “${tag.name}” from Shared with you`)
      } catch (error) {
        debugConsole.error(error)
        notify('Could not remove it. Try again.')
      }
    }

    // ---------- the menu ----------

    const entriesOf = (tag: Tag): MenuEntry[] => {
      const list = tag.shared ? sharedFolders : tags
      const canAdd = !tag.shared || Boolean(tag.shared.can_add)
      const mine = !tag.shared || Boolean(tag.shared.made_by_you)
      const starred = isStarred('folder', tag._id)
      const entries: MenuEntry[] = []

      if (tag._id !== selectedTagId) {
        entries.push(
          { label: 'Open', icon: <FolderOpen />, keys: 'Enter', onSelect: () => selectTag(tag._id) },
          'divider'
        )
      }

      if (!tag.shared) {
        const link = tag.shared_to?.link
        const { people, link: anyLink } = audienceOf(tags, tag._id)
        entries.push(
          { label: 'Share…', icon: <UserPlus />, onSelect: () => setSharing(tag) },
          {
            label: 'Link sharing',
            hint: link
              ? `Anyone with the link ${roleCan(link)}`
              : undefined,
            icon: <Link />,
            on: Boolean(link),
            onSelect: () => switchLink(tag),
            beside: link
              ? { label: 'Copy link', icon: <Copy />, onSelect: () => copyFolderLink(tag._id) }
              : undefined,
          }
        )
        if (people.size || anyLink) {
          const offAbove = folderAbove(tags, tag, above => above.editors_add === false)
          entries.push({
            label: 'Editors can add',
            hint: offAbove
              ? `Off in “${offAbove.name}”`
              : tag.editors_add === false
                ? 'Only you add projects and folders'
                : 'Projects and folders of their own',
            icon: <UsersThree />,
            on: !offAbove && tag.editors_add !== false,
            disabled: Boolean(offAbove),
            onSelect: () => switchEditorsAdd(tag),
          })
        }
        entries.push('divider')
      }

      if (tag.shared && canShare(tag)) {
        entries.push({ label: 'Share…', icon: <UserPlus />, onSelect: () => setSharing(tag) }, 'divider')
      }
      if (canAdd) {
        entries.push({ label: 'New project here…', icon: <FilePlus />, onSelect: () => setProjectIn(tag) })
        if (canAddSubfolder(list, tag._id)) {
          entries.push({ label: 'New folder inside…', icon: <FolderPlus />, onSelect: () => newFolder(tag._id) })
        }
        entries.push('divider')
      }

      if (!tag.shared) {
        entries.push({ label: 'Move to…', icon: <FolderSimple />, keys: 'Z', onSelect: () => setMoving(tag) })
      }
      entries.push({
        label: starred ? 'Remove star' : 'Add star',
        icon: <Star weight={starred ? 'fill' : 'regular'} />,
        keys: 'S',
        onSelect: () => star(tag),
      })
      if (mine) {
        entries.push({ label: 'Rename…', icon: <PencilSimple />, keys: 'F2', onSelect: () => handleEditTag(click, tag._id) })
      }
      if (!tag.shared) {
        entries.push({ label: 'Duplicate', icon: <CopySimple />, onSelect: () => duplicate(tag) })
      }
      entries.push({
        label: 'Download',
        icon: <DownloadSimple />,
        disabled:
          folderProjectIds(list, tag._id).size === 0 ||
          tag.shared?.permissions?.includes('download') === false,
        onSelect: () => download(tag),
      })

      entries.push('divider')
      if (tag.shared && parentOf(sharedFolders, tag) === null) {
        entries.push({ label: 'Remove from Shared with you', icon: <X />, onSelect: () => leave(tag) })
      }
      if (mine) {
        const full = Boolean(tag.shared) && folderItemCount(list, tag) > 0
        entries.push({
          label: 'Delete folder…',
          hint: full
            ? 'Only when it’s empty'
            : folderAndDescendants(list, tag._id).length > 1
              ? 'The folders inside move up a level'
              : undefined,
          icon: <Trash />,
          keys: 'Delete',
          danger: true,
          disabled: full,
          onSelect: () => handleDeleteTag(click, tag._id),
        })
      }
      return tidy(
        menu?.withKeys
          ? entries
          : entries.map(entry =>
              entry === 'divider' ? entry : { ...entry, keys: undefined }
            )
      )
    }

    const menuTag = useMemo(
      () => menu && [...tags, ...sharedFolders].find(tag => tag._id === menu.id),
      [menu, tags, sharedFolders]
    )
    const closeMenu = useCallback(() => setMenu(null), [])

    return (
      <>
        {menu && menuTag && (
          <DriveMenu
            x={menu.x}
            y={menu.y}
            label={`Actions for ${menuTag.name}`}
            title={{
              name: menuTag.name,
              detail: describeAudience(tags, menuTag),
              icon: (
                <Folder
                  className="sx-drive-folder-icon"
                  aria-hidden="true"
                  weight={menuTag.color ? 'fill' : 'regular'}
                  style={menuTag.color ? { color: menuTag.color } : undefined}
                />
              ),
            }}
            entries={entriesOf(menuTag)}
            onClose={closeMenu}
          />
        )}
        {sharing && (
          <ShareDialog
            folder={sharing}
            onClose={() => setSharing(null)}
            onSharedChange={
              // (kept for your own folders only)
              sharing.shared ? undefined : to => setFolderSharedOut(sharing._id, to)
            }
            onEditorsAdd={on =>
              patchFolder(sharing._id, { editors_add: on ? undefined : false })
            }
          />
        )}
        {moving && (
          <MoveDialog
            mode="move"
            items={{ projects: [], folders: [moving._id] }}
            start={parentOf(tags, moving)}
            owns={owns}
            onClose={() => setMoving(null)}
            onDone={target => {
              setMoving(null)
              moveTo(target, { projects: [], folders: [moving._id] })
            }}
          />
        )}
        {projectIn && (
          <NewProjectButtonModal
            modal="blank_project"
            onHide={() => setProjectIn(null)}
            initialTags={[projectIn]}
          />
        )}
        <CreateTagModal id="create-tag-modal" />
        <EditTagModal id="edit-tag-modal" />
        <DeleteTagModal id="delete-tag-modal" />
      </>
    )
  }
)

/** The nearest folder above that is so, if any */
function folderAbove(tags: Tag[], tag: Tag, is: (tag: Tag) => boolean) {
  const seen = new Set<string>([tag._id])
  for (let id = parentOf(tags, tag); id && !seen.has(id); ) {
    seen.add(id)
    const above = tags.find(other => other._id === id)
    if (!above) return undefined
    if (is(above)) return above
    id = parentOf(tags, above)
  }
  return undefined
}

export default memo(FolderActions)
