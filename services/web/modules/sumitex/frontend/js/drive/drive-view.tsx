/**
 * The dashboard's main area, as Google Drive manages files (in place of
 * upstream's project table: project-list-ds-nav.tsx, a marked edit).
 *
 * - Folders come first, then projects; as a list (sortable columns) or a
 *   grid of tiles with each project's first page. The choice is remembered.
 * - Click selects, Ctrl/Cmd-click adds, Shift-click selects a range, and a
 *   box dragged over the empty space selects what it touches. Double-click
 *   or Enter opens.
 * - Right-click (or "⋮", or Shift+F10) opens the menu for the selection:
 *   open, move, shortcut, star, rename, copy, download, archive, trash…
 * - Drag items onto a folder (here, in the path at the top, or in the
 *   sidebar) to move them there.
 * - Keys: arrows move, Shift+arrows extend, Enter opens, F2 renames,
 *   Delete trashes, Z moves, Shift+Z adds a shortcut, S stars, V switches
 *   list and grid, / searches, Ctrl+A selects all, Esc clears.
 *
 * The view (which projects, their order, the folders) is the project list's
 * (project-list-context.tsx); this adds the Drive-style handling on top.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import classNames from 'classnames'
import {
  Archive,
  ArrowBendUpRight,
  ArrowCounterClockwise,
  ArrowSquareOut,
  CaretDown,
  Check,
  CheckSquare,
  Copy,
  DownloadSimple,
  FilePdf,
  FolderOpen,
  FilePlus,
  FolderPlus,
  FolderSimple,
  GridFour,
  ListBullets,
  PencilSimple,
  SignOut,
  SortAscending,
  SortDescending,
  Star,
  Trash,
  X,
} from '@phosphor-icons/react'
import {
  useProjectListContext,
} from '@/features/project-list/context/project-list-context'
import type { Project, Sort } from '../../../../../types/project/dashboard/api'
import SearchForm from '@/features/project-list/components/search-form'
import LoadMore from '@/features/project-list/components/load-more'
import NavigationDropdown from '@/features/project-list/components/dropdown/navigation-dropdown'
import TrashPageTabs from '@/features/project-list/components/trash/trash-page-tabs'
import TrashProjectModal from '@/features/project-list/components/modals/trash-project-modal'
import ArchiveProjectModal from '@/features/project-list/components/modals/archive-project-modal'
import LeaveProjectModal from '@/features/project-list/components/modals/leave-project-modal'
import DeleteProjectModal from '@/features/project-list/components/modals/delete-project-modal'
import RenameProjectButton from '@/features/project-list/components/table/cells/action-buttons/rename-project-button'
import CopyProjectButton from '@/features/project-list/components/table/cells/action-buttons/copy-project-button'
import CompileAndDownloadProjectPDFButton from '@/features/project-list/components/table/cells/action-buttons/compile-and-download-project-pdf-button'
import {
  archiveProject,
  deleteProject,
  leaveProject,
  removeProjectsFromTag,
  trashProject,
  unarchiveProject,
  untrashProject,
} from '@/features/project-list/util/api'
import usePersistedState from '@/shared/hooks/use-persisted-state'
import { useLocation } from '@/shared/hooks/use-location'
import { debugConsole } from '@/utils/debugging'
import {
  OLDropdown,
  OLDropdownItem,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import { homeProjectIds } from '../folders/folder-tree'
import {
  driveItems,
  isFolderKey,
  keyId,
  plural,
  useDriveFolders,
  useOpenFolder,
  canAddTo,
  isSharedFolder,
  newAbove,
  type DriveItem,
} from './drive-model'
import { isStarred, setStarred, useDriveVersion } from './drive-store'
import { dismissNotice, notify, useNotice } from './drive-notice'
import FolderActions, { type FolderActionsHandle } from './folder-actions'
import { postJSON } from '@/infrastructure/fetch-json'
import { endItemsDrag, startItemsDrag } from './drag-items'
import { useDriveMoves } from './use-drive-moves'
import { useBoxSelect } from './use-box-select'
import {
  DriveUiContext,
  type DriveLayout,
  type DriveUi,
} from './drive-ui'
import { FolderItem, ProjectItem } from './drive-items'
import DriveHeader, { DriveHeaderActions } from './drive-header'
import DriveMenu, { tidy, type MenuEntry } from './drive-menu'
import MoveDialog, { type MoveMode } from './move-dialog'

const LAYOUT_KEY = 'sumitex.dashboard.layout'

// A project action that opens one of upstream's own dialogs
type ProjectActionInput =
  | { type: 'rename' | 'copy' | 'pdf'; project: Project }
  | { type: 'trash' | 'archive' | 'leave' | 'delete'; projects: Project[] }
type ProjectAction = ProjectActionInput & { n: number }

type MenuState = { x: number; y: number; keys: string[] } | null

/** Runs once when mounted: opens an upstream button's dialog */
function Run({ action }: { action: () => void }) {
  const ran = useRef(false)
  useEffect(() => {
    if (!ran.current) {
      ran.current = true
      action()
    }
  }, [action])
  return null
}

const typing = (target: EventTarget | null) => {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('input, textarea, select, [contenteditable=true], .modal, [role=menu], .dropdown-menu')
  )
}

/** The item next to `from` in a direction, by where they are on screen */
function neighbour(
  container: HTMLElement,
  fromKey: string,
  direction: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
): string | null {
  const els = Array.from(container.querySelectorAll<HTMLElement>('[data-drive-key]'))
  const from = els.find(el => el.dataset.driveKey === fromKey)
  if (!from) return els[0]?.dataset.driveKey ?? null
  const a = from.getBoundingClientRect()
  const ax = a.left + a.width / 2
  const ay = a.top + a.height / 2
  let best: { key: string; score: number } | null = null
  for (const el of els) {
    if (el === from) continue
    const b = el.getBoundingClientRect()
    const bx = b.left + b.width / 2
    const by = b.top + b.height / 2
    let score: number | null = null
    if (direction === 'ArrowDown' && b.top >= a.bottom - 2) {
      score = (b.top - a.bottom) * 1000 + Math.abs(bx - ax)
    } else if (direction === 'ArrowUp' && b.bottom <= a.top + 2) {
      score = (a.top - b.bottom) * 1000 + Math.abs(bx - ax)
    } else if (direction === 'ArrowRight' && b.left >= a.right - 2 && Math.abs(by - ay) < a.height / 2) {
      score = b.left - a.right
    } else if (direction === 'ArrowLeft' && b.right <= a.left + 2 && Math.abs(by - ay) < a.height / 2) {
      score = a.left - b.right
    }
    if (score !== null && (!best || score < best.score)) {
      best = { key: el.dataset.driveKey!, score }
    }
  }
  return best?.key ?? null
}

// The order of a view, as Drive has it: what to sort by and which way,
// in one menu (a tick on the chosen ones), and a button to reverse it.
// In both layouts; the list's column heads sort too.
function SortMenu() {
  const { t } = useTranslation()
  const { sort, setSort, filter } = useProjectListContext()
  const names: Record<Sort['by'], string> = {
    title: 'Name',
    owner: t('owner'),
    lastUpdated: t('last_modified'),
  }
  // Which way, in words that fit what it's sorted by
  const ways: Record<Sort['order'], string> =
    sort.by === 'lastUpdated'
      ? { desc: 'Newest first', asc: 'Oldest first' }
      : { asc: 'A to Z', desc: 'Z to A' }
  if (filter === 'recent') {
    return <span className="sx-drive-sort-note">Most recently opened first</span>
  }
  const tick = (on: boolean) => (
    <span className="sx-drive-sort-tick" aria-hidden="true">
      {on && <Check weight="bold" />}
    </span>
  )
  return (
    <div className="sx-drive-sort">
      <OLDropdown align="end">
        <OLDropdownToggle
          variant="ghost"
          size="sm"
          id="sx-drive-sort-toggle"
          className="sx-drive-sort-toggle"
          aria-label={`Sort by ${names[sort.by]}, ${ways[sort.order]}`}
        >
          <span>{names[sort.by]}</span>
          <CaretDown aria-hidden="true" />
        </OLDropdownToggle>
        <OLDropdownMenu className="sx-drive-sort-menu">
          <li role="none" className="sx-drive-sort-label">
            Sort by
          </li>
          {(Object.keys(names) as Sort['by'][]).map(by => (
            <li role="none" key={by}>
              <OLDropdownItem
                role="menuitemradio"
                aria-checked={sort.by === by}
                onClick={() =>
                  setSort(prev => ({
                    by,
                    // dates newest first, names A to Z, when you switch
                    order:
                      prev.by === by
                        ? prev.order
                        : by === 'lastUpdated'
                          ? 'desc'
                          : 'asc',
                  }))
                }
              >
                {tick(sort.by === by)}
                {names[by]}
              </OLDropdownItem>
            </li>
          ))}
          <li role="separator" className="sx-drive-sort-divider" />
          <li role="none" className="sx-drive-sort-label">
            Order
          </li>
          {(Object.keys(ways) as Sort['order'][]).map(order => (
            <li role="none" key={order}>
              <OLDropdownItem
                role="menuitemradio"
                aria-checked={sort.order === order}
                onClick={() => setSort(prev => ({ by: prev.by, order }))}
              >
                {tick(sort.order === order)}
                {ways[order]}
              </OLDropdownItem>
            </li>
          ))}
        </OLDropdownMenu>
      </OLDropdown>
      <button
        type="button"
        className="sx-drive-icon-button"
        aria-label={`Reverse the order (now ${ways[sort.order]})`}
        title={`${ways[sort.order]}: reverse`}
        onClick={() =>
          setSort(prev => ({ by: prev.by, order: prev.order === 'asc' ? 'desc' : 'asc' }))
        }
      >
        {sort.order === 'asc' ? <SortAscending /> : <SortDescending />}
      </button>
    </div>
  )
}

function ColumnHead({
  by,
  label,
  className,
}: {
  by?: Sort['by']
  label: string
  className: string
}) {
  const { sort, setSort, filter } = useProjectListContext()
  if (!by || filter === 'recent') {
    return <span className={classNames('sx-drive-cell', className)}>{label}</span>
  }
  const active = sort.by === by
  return (
    <span
      className={classNames('sx-drive-cell', className)}
      aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button
        type="button"
        className={classNames('sx-drive-sort-head', { active })}
        onClick={() =>
          setSort(prev => ({
            by,
            order: prev.by === by ? (prev.order === 'asc' ? 'desc' : 'asc') : prev.order,
          }))
        }
      >
        {label}
        {active && (sort.order === 'asc' ? <SortAscending /> : <SortDescending />)}
      </button>
    </span>
  )
}

export default function DriveView() {
  const { t } = useTranslation()
  const location = useLocation()
  const {
    sharedFolders,
    markFolderSeen,
    filter,
    selectedTagId,
    selectTag,
    searchText,
    setSearchText,
    visibleProjects,
    selectedProjectIds,
    setSelectedProjectIds,
    toggleSelectedProject,
    updateProjectViewData,
    removeProjectFromView,
    removeProjectFromTagInView,
    isLoading,
    hiddenProjectsCount,
  } = useProjectListContext()
  useDriveVersion()
  const folders = useDriveFolders()
  const openFolder = useOpenFolder()
  const inShared = isSharedFolder(openFolder)
  const canAddHere = canAddTo(openFolder)
  // A folder's menu and dialogs, here and in the heading
  const actions = useRef<FolderActionsHandle>(null)
  const sharedIds = useMemo(
    () => new Set(sharedFolders.map(tag => tag._id)),
    [sharedFolders]
  )
  // Opening it: no longer "New" (inside it too, reached by a search)
  const newFolderId = openFolder && newAbove(sharedFolders, openFolder)
  useEffect(() => {
    if (!newFolderId) return
    markFolderSeen(newFolderId)
    postJSON(`/sumitex/folders/${newFolderId}/sharing/seen`).catch(
      debugConsole.error
    )
  }, [newFolderId, markFolderSeen])
  const { moveTo, addShortcuts, owns } = useDriveMoves()
  const [layout, setLayout] = usePersistedState<DriveLayout>(LAYOUT_KEY, 'grid')
  const [selectedFolderIds, setSelectedFolderIds] = useState(() => new Set<string>())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [menu, setMenu] = useState<MenuState>(null)
  const [moveDialog, setMoveDialog] = useState<{
    mode: MoveMode
    projects: string[]
    folders: string[]
  } | null>(null)
  const [action, setAction] = useState<ProjectAction | null>(null)
  const actionCount = useRef(0)
  const contentRef = useRef<HTMLDivElement>(null)
  const notice = useNotice()

  const items = useMemo(
    () => driveItems(folders, visibleProjects),
    [folders, visibleProjects]
  )
  const order = useMemo(() => items.map(item => item.key), [items])
  const byKey = useMemo(() => new Map(items.map(item => [item.key, item])), [items])

  const selected = useMemo(() => {
    const keys = new Set<string>()
    for (const item of items) {
      if (item.kind === 'folder' ? selectedFolderIds.has(item.id) : selectedProjectIds.has(item.id)) {
        keys.add(item.key)
      }
    }
    return keys
  }, [items, selectedFolderIds, selectedProjectIds])

  const setSelection = useCallback(
    (keys: Iterable<string>) => {
      const nextFolders = new Set<string>()
      const nextProjects = new Set<string>()
      for (const key of keys) (isFolderKey(key) ? nextFolders : nextProjects).add(keyId(key))
      setSelectedFolderIds(nextFolders)
      setSelectedProjectIds(nextProjects)
    },
    [setSelectedProjectIds]
  )

  // A new place starts with nothing selected
  useEffect(() => {
    setSelection([])
    setAnchor(null)
    setFocusKey(null)
    setMenu(null)
  }, [filter, selectedTagId]) // eslint-disable-line react-hooks/exhaustive-deps

  const focusItem = (key: string) => {
    setFocusKey(key)
    const el = contentRef.current?.querySelector<HTMLElement>(
      `[data-drive-key="${CSS.escape(key)}"]`
    )
    el?.focus({ preventScroll: true })
    el?.scrollIntoView({ block: 'nearest' })
  }

  const rangeTo = (key: string, add: boolean) => {
    const from = anchor && order.includes(anchor) ? anchor : key
    const [a, b] = [order.indexOf(from), order.indexOf(key)].sort((x, y) => x - y)
    const range = order.slice(a, b + 1)
    setSelection(add ? [...selected, ...range] : range)
    if (!anchor) setAnchor(key)
  }

  const open = useCallback(
    (item: DriveItem, newTab = false) => {
      if (item.kind === 'folder') {
        selectTag(item.id)
      } else if (newTab) {
        window.open(`/project/${item.id}`, '_blank', 'noopener')
      } else {
        location.assign(`/project/${item.id}`)
      }
    },
    [selectTag, location]
  )

  // ---------- what an action works on ----------

  const selectionOf = (keys: string[]) => {
    const projects: Project[] = []
    const folderIds: string[] = []
    for (const key of keys) {
      const item = byKey.get(key)
      if (item?.kind === 'project') projects.push(item.project)
      else if (item?.kind === 'folder') folderIds.push(item.id)
    }
    // ownFolderIds: those yours to rename, move and delete
    const ownFolderIds = folderIds.filter(id => !sharedIds.has(id))
    return { projects, folderIds, ownFolderIds }
  }

  const runProject = (next: ProjectActionInput) =>
    setAction({ ...next, n: ++actionCount.current })

  // Folders, your own projects and shortcuts in the open folder move;
  // anyone else's project can only get a shortcut
  const canMove = (projects: Project[], folderIds: string[]) =>
    folderIds.some(id => !sharedIds.has(id)) ||
    projects.some(
      p => owns(p.id) || Boolean(openFolder?.shortcut_ids?.includes(p.id))
    )

  const doMove = (keys: string[], wanted: MoveMode) => {
    const { projects, folderIds } = selectionOf(keys)
    const mode =
      wanted === 'move' && !canMove(projects, folderIds) ? 'shortcut' : wanted
    if (mode === 'shortcut') {
      const others = projects.filter(project => !owns(project.id)).map(p => p.id)
      if (!others.length) {
        notify('Your own projects live in one folder: use Move instead')
        return
      }
      setMoveDialog({ mode, projects: others, folders: [] })
      return
    }
    const folders = folderIds.filter(id => !sharedIds.has(id))
    if (!projects.length && !folders.length) return
    setMoveDialog({ mode, projects: projects.map(p => p.id), folders })
  }

  const doStar = (keys: string[]) => {
    const { projects, folderIds } = selectionOf(keys)
    const all =
      projects.every(p => isStarred('project', p.id)) &&
      folderIds.every(id => isStarred('folder', id))
    const starred = !all
    Promise.all([
      projects.length && setStarred('project', projects.map(p => p.id), starred),
      folderIds.length && setStarred('folder', folderIds, starred),
    ]).then(results => {
      if (results.some(ok => ok === false)) notify('Could not change the stars. Try again.')
      else notify(starred ? `Starred ${plural(keys.length, 'item')}` : `Removed ${plural(keys.length, 'star')}`)
    })
  }

  const doRename = (keys: string[]) => {
    if (keys.length !== 1) return
    const item = byKey.get(keys[0])
    if (item?.kind === 'folder' && (!item.tag.shared || item.tag.shared.made_by_you)) {
      actions.current?.rename(item.tag)
    }
    else if (item?.kind === 'project' && item.project.accessLevel === 'owner' && !item.project.trashed) {
      runProject({ type: 'rename', project: item.project })
    }
  }

  const doTrash = (keys: string[]) => {
    const { projects, folderIds, ownFolderIds } = selectionOf(keys)
    const live = projects.filter(p => !p.trashed)
    if (live.length) runProject({ type: 'trash', projects: live })
    else if (ownFolderIds.length === 1 && folderIds.length === 1 && !projects.length) {
      const item = byKey.get(keys[0])
      if (item?.kind === 'folder') actions.current?.remove(item.tag)
    }
  }

  const download = (projects: Project[]) => {
    if (projects.length === 1) location.assign(`/project/${projects[0].id}/download/zip`)
    else location.assign(`/project/download/zip?project_ids=${projects.map(p => p.id).join(',')}`)
  }

  const restore = async (projects: Project[], from: 'trashed' | 'archived') => {
    for (const project of projects) {
      try {
        if (from === 'trashed') {
          await untrashProject(project.id)
          updateProjectViewData({ ...project, trashed: false })
        } else {
          await unarchiveProject(project.id)
          updateProjectViewData({ ...project, archived: false })
        }
        toggleSelectedProject(project.id, false)
      } catch (error) {
        debugConsole.error(error)
        notify(`Could not restore ${project.name}`)
        return
      }
    }
    notify(`Restored ${plural(projects.length, 'project')}`)
  }

  const removeShortcuts = (projects: Project[]) => {
    if (!openFolder) return
    const ids = projects.map(p => p.id)
    for (const id of ids) removeProjectFromTagInView(openFolder._id, id)
    removeProjectsFromTag(openFolder._id, ids)
      .then(() => notify(`Removed ${plural(ids.length, 'shortcut')}`))
      .catch(error => {
        debugConsole.error(error)
        notify('Could not remove the shortcuts. Reload the page and try again.')
      })
  }

  // What someone else put in your folder: it leaves, and only they can put
  // it back, so not on one click
  const takeOutOthers = (projects: Project[]) => {
    if (!openFolder) return
    const folder = openFolder
    const run = () => {
      removeProjectsFromTag(folder._id, projects.map(p => p.id))
        .then(() => {
          for (const project of projects) {
            removeProjectFromTagInView(folder._id, project.id)
            // It was on your dashboard through the folder alone
            if (project.source === 'folder') removeProjectFromView(project)
          }
          notify(`Took ${plural(projects.length, 'project')} out of ${folder.name}`)
        })
        .catch(error => {
          debugConsole.error(error)
          notify('Could not take it out. Reload the page and try again.')
        })
    }
    const one = projects.length === 1
    notify(
      `${one ? `“${projects[0].name}” isn’t` : 'These aren’t'} yours. Out of this folder, you and the people in it lose ${one ? 'it' : 'them'}; ${one ? 'its owner keeps it' : 'their owners keep them'}.`,
      { label: 'Take out', run }
    )
  }

  // ---------- the menu ----------

  // (a folder's own: folder-actions.tsx)
  const menuEntries = (keys: string[]): MenuEntry[] => {
    if (keys.length === 0) {
      const canMake = filter === 'owned' || canAddHere
      return [
        ...(canMake
          ? [
              ...(openFolder
                ? [{ label: 'New project here…', icon: <FilePlus />, onSelect: () => actions.current?.newProject(openFolder) }]
                : []),
              { label: 'New folder…', icon: <FolderPlus />, onSelect: () => actions.current?.newFolder(openFolder?._id ?? null) },
              'divider' as const,
            ]
          : []),
        {
          label: layout === 'grid' ? 'Show as a list' : 'Show as a grid',
          icon: layout === 'grid' ? <ListBullets /> : <GridFour />,
          keys: 'V',
          onSelect: () => setLayout(layout === 'grid' ? 'list' : 'grid'),
        },
        {
          label: 'Select all',
          icon: <CheckSquare />,
          keys: 'Ctrl+A',
          onSelect: () => setSelection(order),
          disabled: order.length === 0,
        },
      ]
    }
    const { projects, folderIds } = selectionOf(keys)
    const single = keys.length === 1 ? byKey.get(keys[0]) : undefined
    const trashed = projects.filter(p => p.trashed)
    const archived = projects.filter(p => p.archived && !p.trashed)
    const live = projects.filter(p => !p.trashed && !p.archived)
    const inBin = trashed.length > 0 || archived.length > 0
    const others = projects.filter(p => !owns(p.id))
    const shortcutsHere = openFolder
      ? projects.filter(p => openFolder.shortcut_ids?.includes(p.id))
      : []
    // Living in the open folder: yours, or put there by someone else
    const living = new Set(openFolder ? homeProjectIds(openFolder) : [])
    const livingHere =
      projects.length > 0 && !folderIds.length && projects.every(p => living.has(p.id))
    const allStarred =
      projects.every(p => isStarred('project', p.id)) &&
      folderIds.every(id => isStarred('folder', id))

    const entries: MenuEntry[] = []
    if (single) {
      entries.push({ label: 'Open', icon: <FolderOpen />, keys: 'Enter', onSelect: () => open(single) })
      if (single.kind === 'project') {
        entries.push({ label: 'Open in a new tab', icon: <ArrowSquareOut />, onSelect: () => open(single, true) })
      }
      entries.push('divider')
    }
    if (!inBin && canMove(projects, folderIds)) {
      entries.push({ label: 'Move to…', icon: <FolderSimple />, keys: 'Z', onSelect: () => doMove(keys, 'move') })
    }
    if (!inBin) {
      if (others.length && !folderIds.length) {
        entries.push({ label: 'Add shortcut…', icon: <ArrowBendUpRight />, keys: 'Shift+Z', onSelect: () => doMove(keys, 'shortcut') })
      }
      if (shortcutsHere.length && shortcutsHere.length === projects.length && !folderIds.length) {
        entries.push({ label: shortcutsHere.length === 1 ? 'Remove shortcut' : 'Remove shortcuts', icon: <X />, onSelect: () => removeShortcuts(shortcutsHere) })
      }
      if (livingHere && !others.length) {
        entries.push({ label: 'Take out of this folder', icon: <X />, onSelect: () => moveTo(null, { projects: projects.map(p => p.id), folders: [] }) })
      } else if (livingHere && !inShared && others.length === projects.length) {
        entries.push({ label: 'Take out of this folder…', icon: <X />, onSelect: () => takeOutOthers(projects) })
      }
    }
    if (!trashed.length) {
      entries.push({
        label: allStarred ? 'Remove star' : 'Add star',
        icon: <Star weight={allStarred ? 'fill' : 'regular'} />,
        keys: 'S',
        onSelect: () => doStar(keys),
      })
    }
    entries.push('divider')
    if (single?.kind === 'project') {
      const p = single.project
      if (p.accessLevel === 'owner' && !p.trashed) {
        entries.push({ label: 'Rename', icon: <PencilSimple />, keys: 'F2', onSelect: () => doRename(keys) })
      }
      if (!p.trashed && !p.archived && !p.noDownload) {
        entries.push({ label: 'Make a copy', icon: <Copy />, onSelect: () => runProject({ type: 'copy', project: p }) })
      }
    }
    if (projects.length && !folderIds.length) {
      if (!projects.some(p => p.noDownload)) {
        entries.push({ label: projects.length === 1 ? 'Download source' : 'Download sources', icon: <DownloadSimple />, onSelect: () => download(projects) })
      }
      if (single?.kind === 'project' && !single.project.trashed) {
        entries.push({ label: 'Download PDF', icon: <FilePdf />, onSelect: () => runProject({ type: 'pdf', project: single.project }) })
      }
    }
    entries.push('divider')
    if (live.length && !folderIds.length) {
      entries.push({ label: 'Archive', icon: <Archive />, onSelect: () => runProject({ type: 'archive', projects: live }) })
    }
    if (archived.length) {
      entries.push({ label: 'Restore from archive', icon: <ArrowCounterClockwise />, onSelect: () => restore(archived, 'archived') })
    }
    if (trashed.length) {
      entries.push({ label: 'Restore from trash', icon: <ArrowCounterClockwise />, onSelect: () => restore(trashed, 'trashed') })
      if (single?.kind === 'project') {
        const p = single.project
        if (p.accessLevel === 'owner') {
          entries.push({ label: 'Delete forever', icon: <Trash />, danger: true, onSelect: () => runProject({ type: 'delete', projects: [p] }) })
        } else {
          entries.push({ label: 'Leave', icon: <SignOut />, danger: true, onSelect: () => runProject({ type: 'leave', projects: [p] }) })
        }
      }
    }
    if (projects.length > trashed.length && !folderIds.length) {
      entries.push({ label: 'Move to trash', icon: <Trash />, keys: 'Delete', danger: true, onSelect: () => doTrash(keys) })
    }
    return tidy(entries)
  }

  const openMenuAt = (x: number, y: number, keys: string[]) => {
    const only = keys.length === 1 ? byKey.get(keys[0]) : undefined
    if (only?.kind === 'folder') {
      setMenu(null)
      actions.current?.openMenu(only.tag, x, y, true)
    } else setMenu({ x, y, keys })
  }

  const ui: DriveUi = {
    layout,
    selected,
    tabbableKey: focusKey && byKey.has(focusKey) ? focusKey : (order[0] ?? null),
    showLocation:
      layout === 'list' &&
      ((!openFolder && filter !== 'owned') || searchText.trim().length > 0),
    openFolderId: openFolder?._id,
    onClick: (event, item) => {
      if (event.shiftKey) rangeTo(item.key, event.ctrlKey || event.metaKey)
      else if (event.ctrlKey || event.metaKey) {
        const next = new Set(selected)
        if (next.has(item.key)) next.delete(item.key)
        else next.add(item.key)
        setSelection(next)
        setAnchor(item.key)
      } else {
        setSelection([item.key])
        setAnchor(item.key)
      }
      setFocusKey(item.key)
    },
    onCheck: item => {
      const next = new Set(selected)
      if (next.has(item.key)) next.delete(item.key)
      else next.add(item.key)
      setSelection(next)
      setAnchor(item.key)
      setFocusKey(item.key)
    },
    onOpen: open,
    onMenu: (event, item) => {
      event.preventDefault()
      let keys = [...selected]
      if (!selected.has(item.key)) {
        setSelection([item.key])
        setAnchor(item.key)
        keys = [item.key]
      }
      setFocusKey(item.key)
      if (event.type === 'contextmenu') openMenuAt(event.clientX, event.clientY, keys)
      else {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
        openMenuAt(box.left, box.bottom + 4, keys)
      }
    },
    onDragStart: (event, item) => {
      const keys = selected.has(item.key) ? [...selected] : [item.key]
      if (!selected.has(item.key)) {
        setSelection([item.key])
        setAnchor(item.key)
      }
      const { projects, folderIds } = selectionOf(keys)
      const label =
        keys.length === 1
          ? item.kind === 'folder'
            ? item.tag.name
            : item.project.name
          : plural(keys.length, 'item')
      startItemsDrag(event, { projects: projects.map(p => p.id), folders: folderIds }, label)
    },
    onDragEnd: endItemsDrag,
    onFocus: item => setFocusKey(item.key),
    moveTo,
  }

  // ---------- keys ----------

  const keyState = useRef({ ui, menuEntries, selected, order, focusKey, anchor })
  keyState.current = { ui, menuEntries, selected, order, focusKey, anchor }
  const handlers = useRef({ setSelection, setAnchor, focusItem, open, doMove, doStar, doRename, doTrash, setLayout, layout, rangeTo, byKey, openMenuAt })
  handlers.current = { setSelection, setAnchor, focusItem, open, doMove, doStar, doRename, doTrash, setLayout, layout, rangeTo, byKey, openMenuAt }

  const busy = Boolean(menu || moveDialog)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (busy || event.defaultPrevented || typing(event.target)) return
      if (document.querySelector('.modal.show')) return
      const { selected, order, focusKey } = keyState.current
      const h = handlers.current
      const keys = [...selected]
      const mod = event.ctrlKey || event.metaKey
      const key = event.key

      if (key === '/' && !mod) {
        const search = document.querySelector<HTMLInputElement>('.sx-drive .project-search input')
        if (search) {
          event.preventDefault()
          search.focus()
        }
        return
      }
      // The rest only with focus on the items (or nowhere): a focused
      // button in the sidebar or toolbar keeps its own keys
      const target = event.target as Node | null
      if (
        target !== document.body &&
        !(target && contentRef.current?.contains(target))
      ) {
        return
      }
      if (mod && key.toLowerCase() === 'a') {
        event.preventDefault()
        h.setSelection(order)
        return
      }
      if (mod || event.altKey) return
      if (key === 'Escape') {
        if (keys.length) h.setSelection([])
        return
      }
      if (key.startsWith('Arrow')) {
        const container = contentRef.current
        if (!container || order.length === 0) return
        event.preventDefault()
        const current = focusKey && order.includes(focusKey) ? focusKey : null
        const next = current
          ? neighbour(container, current, key as 'ArrowUp')
          : order[0]
        if (!next) return
        if (event.shiftKey) h.rangeTo(next, false)
        else {
          h.setSelection([next])
          h.setAnchor(next)
        }
        h.focusItem(next)
        return
      }
      if (key === 'Enter' && focusKey) {
        const item = h.byKey.get(focusKey)
        if (item) {
          event.preventDefault()
          h.open(item)
        }
        return
      }
      if ((key === 'F10' && event.shiftKey) || key === 'ContextMenu') {
        const target = focusKey && contentRef.current?.querySelector<HTMLElement>(`[data-drive-key="${CSS.escape(focusKey)}"]`)
        if (target) {
          event.preventDefault()
          const box = target.getBoundingClientRect()
          h.openMenuAt(box.left + 16, box.top + box.height / 2, keys.length ? keys : [focusKey!])
        }
        return
      }
      if (key === 'v' || key === 'V') {
        h.setLayout(h.layout === 'grid' ? 'list' : 'grid')
        return
      }
      if (!keys.length) return
      if (key === 'F2') {
        event.preventDefault()
        h.doRename(keys)
      } else if (key === 'Delete' || key === 'Backspace') {
        event.preventDefault()
        h.doTrash(keys)
      } else if (event.code === 'KeyZ') {
        event.preventDefault()
        h.doMove(keys, event.shiftKey ? 'shortcut' : 'move')
      } else if (key === 's' || key === 'S') {
        event.preventDefault()
        h.doStar(keys)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy])

  // ---------- box select ----------

  const boxBase = useRef<string[]>([])
  const onBoxStart = useCallback(() => {
    boxBase.current = [...keyState.current.selected]
    setMenu(null)
  }, [])
  const onBoxSelect = useCallback(
    (keys: string[], additive: boolean) => {
      handlers.current.setSelection(additive ? [...boxBase.current, ...keys] : keys)
    },
    []
  )
  const { box, onMouseDown, justBoxed } = useBoxSelect(contentRef, onBoxSelect, onBoxStart)

  // ---------- what's shown ----------

  const folderItems = items.filter(item => item.kind === 'folder') as (DriveItem & { kind: 'folder' })[]
  const projectItems = items.filter(item => item.kind === 'project') as (DriveItem & { kind: 'project' })[]
  const query = searchText.trim()
  const selectionCount = selected.size
  const { projects: selectedProjects, folderIds: selectedFolders } = selectionOf([...selected])

  const emptyText = () => {
    if (query) return `Nothing here matches “${query}”`
    if (openFolder && !canAddHere) return 'This folder is empty.'
    if (openFolder) {
      return `This folder is empty. Drag ${inShared ? 'your ' : ''}projects here, or use New.`
    }
    switch (filter) {
      case 'starred':
        return 'Nothing starred yet. Star projects and folders (S) to find them here.'
      case 'recent':
        return 'Projects you open will show up here.'
      case 'shared':
        return 'Nothing has been shared with you yet.'
      case 'archived':
        return 'No archived projects.'
      case 'trashed':
        return 'Trash is empty.'
      default:
        return 'No projects yet. Use New to make one.'
    }
  }

  return (
    <DriveUiContext.Provider value={ui}>
      <div className="sx-drive">
        <div className="sx-drive-top">
          <DriveHeader actions={actions} />
          <DriveHeaderActions actions={actions} />
          <div className="d-md-none sx-drive-mobile-nav">
            <NavigationDropdown activePage="projects" />
          </div>
        </div>
        {filter === 'trashed' && !openFolder && <TrashPageTabs activeTab="projects" />}

        <div className="sx-drive-toolbar">
          <SearchForm
            inputValue={searchText}
            setInputValue={setSearchText}
            filter={filter}
            selectedTag={openFolder}
            className="sx-drive-search"
          />
          {selectionCount > 0 ? (
            <div className="sx-drive-selection" role="toolbar" aria-label={t('toolbar_selected_projects')}>
              <button type="button" className="sx-drive-icon-button" aria-label="Clear the selection" title="Clear (Esc)" onClick={() => setSelection([])}>
                <X />
              </button>
              <span className="sx-drive-selection-count" aria-live="polite">
                {selectionCount} selected
              </span>
              {!(selectedProjects.some(p => p.trashed || p.archived)) && (
                canMove(selectedProjects, selectedFolders) ? (
                  <button type="button" className="sx-drive-icon-button" aria-label="Move to…" title="Move to… (Z)" onClick={() => doMove([...selected], 'move')}>
                    <FolderSimple />
                  </button>
                ) : (
                  <button type="button" className="sx-drive-icon-button" aria-label="Add shortcut…" title="Add shortcut… (Shift+Z)" onClick={() => doMove([...selected], 'shortcut')}>
                    <ArrowBendUpRight />
                  </button>
                )
              )}
              {!selectedProjects.some(p => p.trashed) && (
                <button type="button" className="sx-drive-icon-button" aria-label="Star" title="Add or remove star (S)" onClick={() => doStar([...selected])}>
                  <Star />
                </button>
              )}
              {selectedProjects.length > 0 && selectedFolders.length === 0 && !selectedProjects.some(p => p.noDownload) && (
                <button type="button" className="sx-drive-icon-button" aria-label="Download" title="Download source" onClick={() => download(selectedProjects)}>
                  <DownloadSimple />
                </button>
              )}
              {selectedProjects.some(p => !p.trashed) && selectedFolders.length === 0 && (
                <button type="button" className="sx-drive-icon-button" aria-label="Move to trash" title="Move to trash (Delete)" onClick={() => doTrash([...selected])}>
                  <Trash />
                </button>
              )}
              <button
                type="button"
                className="sx-drive-icon-button"
                aria-label="More actions"
                title="More actions"
                onClick={event => {
                  const box = event.currentTarget.getBoundingClientRect()
                  openMenuAt(box.left, box.bottom + 4, [...selected])
                }}
              >
                <span aria-hidden="true">⋯</span>
              </button>
            </div>
          ) : (
            <div className="sx-drive-controls">
              <SortMenu />
              <div className="sx-drive-layout" role="group" aria-label="Layout">
                <button
                  type="button"
                  className={classNames('sx-drive-icon-button', { active: layout === 'list' })}
                  aria-pressed={layout === 'list'}
                  aria-label="List"
                  title="List (V)"
                  onClick={() => setLayout('list')}
                >
                  <ListBullets />
                </button>
                <button
                  type="button"
                  className={classNames('sx-drive-icon-button', { active: layout === 'grid' })}
                  aria-pressed={layout === 'grid'}
                  aria-label="Grid"
                  title="Grid (V)"
                  onClick={() => setLayout('grid')}
                >
                  <GridFour />
                </button>
              </div>
            </div>
          )}
        </div>

        <div
          ref={contentRef}
          className={classNames('sx-drive-content', `sx-drive-${layout}`)}
          onMouseDown={onMouseDown}
          onClick={event => {
            if (justBoxed.current) return
            if (!(event.target as HTMLElement).closest('[data-drive-key], button, a, input')) {
              setSelection([])
            }
          }}
          onContextMenu={event => {
            if ((event.target as HTMLElement).closest('[data-drive-key]')) return
            event.preventDefault()
            setSelection([])
            openMenuAt(event.clientX, event.clientY, [])
          }}
        >
          {items.length === 0 && !isLoading ? (
            <p className="sx-drive-empty">{emptyText()}</p>
          ) : layout === 'grid' ? (
            <>
              {folderItems.length > 0 && (
                <section aria-label="Folders">
                  <h2 className="sx-drive-section">Folders</h2>
                  <div className="sx-drive-folder-grid" role="listbox" aria-multiselectable="true" aria-label="Folders">
                    {folderItems.map(item => (
                      <FolderItem key={item.key} item={item} />
                    ))}
                  </div>
                </section>
              )}
              {projectItems.length > 0 && (
                <section aria-label={t('projects')}>
                  <h2 className="sx-drive-section">{t('projects')}</h2>
                  <div className="sx-drive-tile-grid" role="listbox" aria-multiselectable="true" aria-label={t('projects')}>
                    {projectItems.map(item => (
                      <ProjectItem key={item.key} item={item} />
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : (
            <div className={classNames('sx-drive-table', { 'sx-drive-with-where': ui.showLocation })}>
              <div className="sx-drive-row sx-drive-head" aria-hidden="false">
                <span className="sx-drive-cell sx-drive-cell-check">
                  <input
                    type="checkbox"
                    className="form-check-input sx-drive-check"
                    aria-label={t('select_all_projects')}
                    checked={order.length > 0 && selected.size === order.length}
                    ref={el => {
                      if (el) el.indeterminate = selected.size > 0 && selected.size < order.length
                    }}
                    onChange={event => setSelection(event.target.checked ? order : [])}
                  />
                </span>
                <ColumnHead by="title" label="Name" className="sx-drive-cell-name" />
                <ColumnHead by="owner" label={t('owner')} className="sx-drive-cell-owner" />
                <ColumnHead
                  by="lastUpdated"
                  label={filter === 'recent' && !openFolder ? 'Opened' : t('last_modified')}
                  className="sx-drive-cell-date"
                />
                {ui.showLocation && <ColumnHead label="Location" className="sx-drive-cell-where" />}
                <span className="sx-drive-cell sx-drive-cell-actions" />
              </div>
              <div role="listbox" aria-multiselectable="true" aria-label={t('projects')}>
                {items.map(item =>
                  item.kind === 'folder' ? (
                    <FolderItem key={item.key} item={item} />
                  ) : (
                    <ProjectItem key={item.key} item={item} />
                  )
                )}
              </div>
            </div>
          )}
          {box && (
            <div
              className="sx-drive-box"
              style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            />
          )}
        </div>
        {hiddenProjectsCount > 0 && (
          <div className="mt-3">
            <LoadMore />
          </div>
        )}
      </div>

      {menu && (
        <DriveMenu
          x={menu.x}
          y={menu.y}
          label={menu.keys.length ? 'Actions' : 'View'}
          entries={menuEntries(menu.keys)}
          onClose={() => setMenu(null)}
        />
      )}

      {moveDialog && (
        <MoveDialog
          mode={moveDialog.mode}
          items={{ projects: moveDialog.projects, folders: moveDialog.folders }}
          start={openFolder && canAddHere ? openFolder._id : null}
          owns={owns}
          onClose={() => setMoveDialog(null)}
          onDone={target => {
            const { mode, projects, folders } = moveDialog
            setMoveDialog(null)
            if (mode === 'shortcut' && target) addShortcuts(target, projects)
            else moveTo(target, { projects, folders })
          }}
        />
      )}

      {/* Upstream's own dialogs, opened from the menu or keys */}
      {action?.type === 'rename' && (
        <RenameProjectButton key={action.n} project={action.project}>
          {(_text, openModal) => <Run action={openModal} />}
        </RenameProjectButton>
      )}
      {action?.type === 'copy' && (
        <CopyProjectButton key={action.n} project={action.project}>
          {(_text, openModal) => <Run action={() => openModal()} />}
        </CopyProjectButton>
      )}
      {action?.type === 'pdf' && (
        <CompileAndDownloadProjectPDFButton key={action.n} project={action.project}>
          {(_text, _pending, downloadPdf) => <Run action={() => downloadPdf()} />}
        </CompileAndDownloadProjectPDFButton>
      )}
      {action && 'projects' in action && (
        <>
          <TrashProjectModal
            projects={action.projects}
            showModal={action.type === 'trash'}
            handleCloseModal={() => setAction(null)}
            actionHandler={async project => {
              await trashProject(project.id)
              toggleSelectedProject(project.id, false)
              updateProjectViewData({ ...project, trashed: true, archived: false })
            }}
          />
          <ArchiveProjectModal
            projects={action.projects}
            showModal={action.type === 'archive'}
            handleCloseModal={() => setAction(null)}
            actionHandler={async project => {
              await archiveProject(project.id)
              toggleSelectedProject(project.id, false)
              updateProjectViewData({ ...project, archived: true, trashed: false })
            }}
          />
          <LeaveProjectModal
            projects={action.projects}
            showModal={action.type === 'leave'}
            handleCloseModal={() => setAction(null)}
            actionHandler={async project => {
              await leaveProject(project.id)
              removeProjectFromView(project)
            }}
          />
          <DeleteProjectModal
            projects={action.projects}
            showModal={action.type === 'delete'}
            handleCloseModal={() => setAction(null)}
            actionHandler={async project => {
              await deleteProject(project.id)
              removeProjectFromView(project)
            }}
          />
        </>
      )}
      <FolderActions ref={actions} />

      {notice && (
        <div className="sx-drive-notice" role="status" key={notice.id}>
          <span>{notice.text}</span>
          {notice.action && (
            <button
              type="button"
              className="sx-drive-notice-action"
              onClick={() => {
                const { run } = notice.action!
                dismissNotice()
                run()
              }}
            >
              {notice.action.label}
            </button>
          )}
        </div>
      )}
    </DriveUiContext.Provider>
  )
}

