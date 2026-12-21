/**
 * The items of the Drive-style dashboard, as list rows or grid tiles:
 * folders (open on double-click, take drops) and projects (with their first
 * page as a picture in the grid).
 *
 * Click selects (Ctrl/Cmd adds, Shift a range), double-click or Enter opens,
 * right-click or "⋮" opens the menu, dragging moves (drive-view.tsx).
 */
import classNames from 'classnames'
import {
  ArrowBendUpRight,
  Check,
  DotsThreeVertical,
  Folder,
  Star,
  Users,
} from '@phosphor-icons/react'
import type { Tag } from '../../../../../app/src/Features/Tags/types'
import type { Project } from '../../../../../types/project/dashboard/api'
import { useProjectListContext } from '@/features/project-list/context/project-list-context'
import { getOwnerName } from '@/features/project-list/util/project'
import { formatDate, fromNowDate } from '@/utils/dates'
import LastUpdatedCell from '@/features/project-list/components/table/cells/last-updated-cell'
import ProjectThumbnail from '../thumbnails/project-thumbnail'
import FolderChips from '../folders/folder-chips'
import { folderPath, parentOf } from '../folders/folder-tree'
import {
  canAddTo,
  folderItemCount,
  isSharedFolder,
  plural,
  useFolderListOf,
  type DriveItem,
} from './drive-model'
import { roleCan } from './access-change'
import { isStarred, openedAt, useDriveVersion } from './drive-store'
import { useDriveUi, type DriveUi } from './drive-ui'
import { useDropTarget } from './use-drive-moves'

/** What every item does with the pointer and keyboard */
function itemProps(ui: DriveUi, item: DriveItem, className: string) {
  const selected = ui.selected.has(item.key)
  return {
    'data-drive-key': item.key,
    role: 'option',
    'aria-selected': selected,
    tabIndex: ui.tabbableKey === item.key ? 0 : -1,
    className: classNames(className, { 'sx-selected': selected }),
    onClick: (event: React.MouseEvent) => ui.onClick(event, item),
    onDoubleClick: () => ui.onOpen(item),
    onContextMenu: (event: React.MouseEvent) => ui.onMenu(event, item),
    onFocus: () => ui.onFocus(item),
    // Middle-click opens a project in a new tab
    onAuxClick: (event: React.MouseEvent) => {
      if (event.button === 1 && item.kind === 'project') {
        event.preventDefault()
        ui.onOpen(item, true)
      }
    },
    // A folder shared with you stays where its owner put it
    draggable: !(item.kind === 'folder' && isSharedFolder(item.tag)),
    onDragStart: (event: React.DragEvent) => ui.onDragStart(event, item),
    onDragEnd: ui.onDragEnd,
  }
}

function MenuButton({ item, name }: { item: DriveItem; name: string }) {
  const ui = useDriveUi()
  return (
    <button
      type="button"
      className="sx-drive-more"
      aria-label={`More actions for ${name}`}
      tabIndex={-1}
      onClick={event => {
        event.stopPropagation()
        ui.onMenu(event, item)
      }}
      onDoubleClick={event => event.stopPropagation()}
    >
      <DotsThreeVertical weight="bold" />
    </button>
  )
}

function CheckBox({ item, name }: { item: DriveItem; name: string }) {
  const ui = useDriveUi()
  return (
    <input
      type="checkbox"
      className="form-check-input sx-drive-check"
      aria-label={`Select ${name}`}
      tabIndex={-1}
      checked={ui.selected.has(item.key)}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onChange={() => ui.onCheck(item)}
    />
  )
}

function StarMark({ starred }: { starred: boolean }) {
  return starred ? (
    <Star className="sx-drive-star" weight="fill" aria-label="Starred" />
  ) : null
}

function FolderIcon({ tag }: { tag: Tag }) {
  return (
    <Folder
      className="sx-drive-folder-icon"
      aria-hidden="true"
      weight={tag.color ? 'fill' : 'regular'}
      style={tag.color ? { color: tag.color } : undefined}
    />
  )
}

export function FolderItem({ item }: { item: DriveItem & { kind: 'folder' } }) {
  const ui = useDriveUi()
  const listOf = useFolderListOf()
  useDriveVersion()
  const { tag } = item
  // yours, or shared with you (drops only if you can add to it; the owner's
  // name; its own path)
  const shared = isSharedFolder(tag)
  const tags = listOf(tag)
  const { over, props: drop } = useDropTarget(tag._id, ui.moveTo, canAddTo(tag))
  const props = itemProps(ui, item, ui.layout === 'grid' ? 'sx-drive-folder-tile' : 'sx-drive-row')
  const count = plural(folderItemCount(tags, tag), 'item')
  const starred = isStarred('folder', tag._id)
  const parent = parentOf(tags, tag)

  if (ui.layout === 'grid') {
    return (
      <div
        {...props}
        {...drop}
        className={classNames(props.className, { 'sx-drop': over })}
        aria-label={`${tag.name}, folder, ${count}`}
      >
        <FolderIcon tag={tag} />
        <span className="sx-drive-name" translate="no" title={folderPath(tags, tag._id)}>
          {tag.name}
        </span>
        <FolderSharedMark tag={tag} />
        <StarMark starred={starred} />
        <MenuButton item={item} name={tag.name} />
      </div>
    )
  }

  return (
    <div
      {...props}
      {...drop}
      className={classNames(props.className, { 'sx-drop': over })}
      aria-label={`${tag.name}, folder, ${count}`}
    >
      <span className="sx-drive-cell sx-drive-cell-check">
        <CheckBox item={item} name={tag.name} />
      </span>
      <span className="sx-drive-cell sx-drive-cell-name">
        <FolderIcon tag={tag} />
        <span className="sx-drive-name" translate="no">
          {tag.name}
        </span>
        <FolderSharedMark tag={tag} />
        <StarMark starred={starred} />
      </span>
      <span className="sx-drive-cell sx-drive-cell-owner" translate={shared ? 'no' : undefined}>
        {shared ? (tag.shared?.owner ?? '') : 'You'}
      </span>
      <span
        className="sx-drive-cell sx-drive-cell-date"
        title={tag.updated_at ? formatDate(tag.updated_at) : undefined}
      >
        {tag.updated_at ? fromNowDate(tag.updated_at) : count}
      </span>
      {ui.showLocation && (
        <span className="sx-drive-cell sx-drive-cell-where" translate="no">
          {parent
            ? folderPath(tags, parent)
            : shared
              ? 'Shared with you'
              : 'Your projects'}
        </span>
      )}
      <span className="sx-drive-cell sx-drive-cell-actions">
        <MenuButton item={item} name={tag.name} />
      </span>
    </div>
  )
}

/** Shared: with you (by someone), or by you with others */
function FolderSharedMark({ tag }: { tag: Tag }) {
  if (tag.shared) {
    const isNew = tag.shared.is_new
    const who = tag.shared.owner ? ` by ${tag.shared.owner}` : ''
    const label = `Shared with you${who} (${roleCan(tag.shared.role)})`
    return (
      <>
        <Users className="sx-drive-mark" aria-label={label} alt={label} weight="bold" />
        {isNew && <span className="sx-new-mark">New</span>}
      </>
    )
  }
  if (tag.shared_out) {
    return <Users className="sx-drive-mark" aria-label="Shared" alt="Shared" />
  }
  return null
}

function ProjectMarks({ project }: { project: Project }) {
  const ui = useDriveUi()
  const { tags } = useProjectListContext()
  const shortcut =
    ui.openFolderId &&
    tags.find(tag => tag._id === ui.openFolderId)?.shortcut_ids?.includes(project.id)
  return (
    <>
      {shortcut ? (
        <ArrowBendUpRight
          className="sx-drive-mark"
          aria-label="Shortcut"
          weight="bold"
        />
      ) : project.accessLevel !== 'owner' ? (
        <Users className="sx-drive-mark" aria-label="Shared with you" />
      ) : null}
      <StarMark starred={isStarred('project', project.id)} />
    </>
  )
}

/** When it was changed, or (in Recent) when you opened it */
// short: the date alone (a grid tile names the owner already)
function When({ project, short }: { project: Project; short?: boolean }) {
  const { filter, selectedTagId } = useProjectListContext()
  const opened = openedAt(project.id)
  if (filter === 'recent' && selectedTagId === undefined && opened) {
    return <span title={formatDate(opened)}>You opened {fromNowDate(opened)}</span>
  }
  if (short) {
    return (
      <span title={formatDate(project.lastUpdated)}>
        {fromNowDate(project.lastUpdated)}
      </span>
    )
  }
  return <LastUpdatedCell project={project} />
}

export function ProjectItem({ item }: { item: DriveItem & { kind: 'project' } }) {
  const ui = useDriveUi()
  useDriveVersion()
  const { project } = item
  const owner = getOwnerName(project)

  if (ui.layout === 'grid') {
    const props = itemProps(ui, item, 'sx-drive-tile')
    const selected = ui.selected.has(item.key)
    return (
      <div {...props} aria-label={project.name}>
        <div className="sx-drive-tile-preview">
          <ProjectThumbnail projectId={project.id} large />
          {selected && (
            <span className="sx-drive-tile-check" aria-hidden="true">
              <Check weight="bold" />
            </span>
          )}
        </div>
        <div className="sx-drive-tile-name">
          <span className="sx-drive-name" translate="no" title={project.name}>
            {project.name}
          </span>
          <ProjectMarks project={project} />
          <MenuButton item={item} name={project.name} />
        </div>
        <div className="sx-drive-tile-meta">
          {project.accessLevel !== 'owner' && owner && (
            <span className="sx-drive-tile-owner" translate="no">
              {owner} ·{' '}
            </span>
          )}
          <When project={project} short />
        </div>
      </div>
    )
  }

  const props = itemProps(ui, item, 'sx-drive-row')
  return (
    <div {...props} aria-label={project.name}>
      <span className="sx-drive-cell sx-drive-cell-check">
        <CheckBox item={item} name={project.name} />
      </span>
      <span className="sx-drive-cell sx-drive-cell-name">
        <ProjectThumbnail projectId={project.id} />
        <a
          href={`/project/${project.id}`}
          className="sx-drive-name"
          translate="no"
          tabIndex={-1}
          draggable={false}
          // Clicking selects, as on any item; double-click opens
          onClick={event => event.preventDefault()}
        >
          {project.name}
        </a>
        <ProjectMarks project={project} />
      </span>
      <span className="sx-drive-cell sx-drive-cell-owner" translate="no">
        {owner}
      </span>
      <span className="sx-drive-cell sx-drive-cell-date">
        <When project={project} />
      </span>
      {ui.showLocation && (
        <span className="sx-drive-cell sx-drive-cell-where">
          <FolderChips projectId={project.id} own={project.accessLevel === 'owner'} />
        </span>
      )}
      <span className="sx-drive-cell sx-drive-cell-actions">
        <MenuButton item={item} name={project.name} />
      </span>
    </div>
  )
}
