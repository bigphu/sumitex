/**
 * The Drive-style dashboard's heading: the view's name, or in a folder the
 * path to it from "Your projects", each part a link up and a place to drop
 * items onto. A folder shared with you starts from "Shared with you", and
 * takes drops only if you can add to it.
 *
 * To its right, what you do where you are: who has the open folder, Share,
 * and "+ New", which makes projects and folders in it.
 */
import { Fragment } from 'react'
import classNames from 'classnames'
import { useTranslation } from 'react-i18next'
import { CaretRight, DotsThreeVertical, UserPlus } from '@phosphor-icons/react'
import type { Tag } from '../../../../../app/src/Features/Tags/types'
import {
  UNCATEGORIZED_KEY,
  useProjectListContext,
} from '@/features/project-list/context/project-list-context'
import NewProjectButton from '@/features/project-list/components/new-project-button'
import { parentOf } from '../folders/folder-tree'
import { audienceOf, describeAudience } from './access-change'
import type { FolderActionsHandle } from './folder-actions'
import { Avatar } from '../sharing/share-popup'
import { canAddTo, canShare, isSharedFolder, useFolderListOf, useOpenFolder } from './drive-model'
import { useDriveMoves, useDropTarget } from './use-drive-moves'

function Crumb({
  target,
  label,
  onOpen,
  shared,
}: {
  target: string | null
  label: string
  onOpen: () => void
  shared?: boolean // nothing can be dropped on it
}) {
  if (shared) {
    return (
      <button
        type="button"
        className="sx-drive-crumb"
        translate={target ? 'no' : undefined}
        onClick={onOpen}
      >
        {label}
      </button>
    )
  }
  return <DropCrumb target={target} label={label} onOpen={onOpen} />
}

function DropCrumb({
  target,
  label,
  onOpen,
}: {
  target: string | null
  label: string
  onOpen: () => void
}) {
  const { moveTo } = useDriveMoves()
  const { over, props } = useDropTarget(target, moveTo)
  return (
    <button
      type="button"
      className={classNames('sx-drive-crumb', { 'sx-drop': over })}
      translate={target ? 'no' : undefined}
      onClick={onOpen}
      {...props}
    >
      {label}
    </button>
  )
}

const MAX_FACES = 3

/** Who has the open folder: the first few, and how many more */
function People({ tag, onOpen }: { tag: Tag; onOpen?: () => void }) {
  const { tags } = useProjectListContext()
  const names = tag.shared
    ? [tag.shared.owner ?? '?']
    : [...audienceOf(tags, tag._id).people.values()].map(person => person.name)
  const label = describeAudience(tags, tag)
  if (!names.length) return null
  const faces = (
    <span className="sx-drive-faces" aria-hidden="true">
      {names.slice(0, MAX_FACES).map((name, i) => (
        <Avatar key={`${i}${name}`} name={name} />
      ))}
      {names.length > MAX_FACES && (
        <span className="sx-share-avatar sx-drive-faces-more">
          +{names.length - MAX_FACES}
        </span>
      )}
    </span>
  )
  return onOpen ? (
    <button
      type="button"
      className="sx-drive-people"
      aria-label={label}
      title={label}
      onClick={onOpen}
    >
      {faces}
    </button>
  ) : (
    <span className="sx-drive-people" title={label}>
      {faces}
      <span className="sx-drive-people-text">{label}</span>
    </span>
  )
}

/** Share and "+ New", for where you are */
export function DriveHeaderActions({ actions }: { actions: Actions }) {
  const { filter, selectedTagId } = useProjectListContext()
  const open = useOpenFolder()
  const canMake = open
    ? canAddTo(open)
    : selectedTagId === UNCATEGORIZED_KEY ||
      !['shared', 'archived', 'trashed'].includes(filter)
  return (
    <div className="sx-drive-head-actions">
      {open && (
        <People
          tag={open}
          onOpen={canShare(open) ? () => actions.current?.share(open) : undefined}
        />
      )}
      {open && canShare(open) && (
        <button
          type="button"
          className="sx-drive-share-button"
          onClick={() => actions.current?.share(open)}
        >
          <UserPlus aria-hidden="true" />
          Share
        </button>
      )}
      {canMake && (
        <div className="sx-new-wrapper">
          <NewProjectButton
            id="sx-new-button"
            buttonText="New"
            align="end"
            onNewFolder={() => actions.current?.newFolder(open?._id ?? null)}
          />
        </div>
      )}
    </div>
  )
}

type Actions = React.RefObject<FolderActionsHandle | null>

export default function DriveHeader({ actions }: { actions: Actions }) {
  const { t } = useTranslation()
  const { filter, selectedTagId, selectTag, selectFilter } =
    useProjectListContext()
  const open = useOpenFolder()
  const listOf = useFolderListOf()

  if (open) {
    const tags = listOf(open)
    const shared = isSharedFolder(open)
    const ancestors: Tag[] = []
    for (let cur = parentOf(tags, open); cur && ancestors.length < tags.length; ) {
      const parent = tags.find(tag => tag._id === cur)
      if (!parent) break
      ancestors.unshift(parent)
      cur = parentOf(tags, parent)
    }
    return (
      <div className="sx-drive-heading">
        <nav className="sx-drive-crumbs" aria-label="Folder path">
          <Crumb
            target={null}
            label={shared ? t('shared_with_you') : t('your_projects')}
            onOpen={() => selectFilter(shared ? 'shared' : 'owned')}
            shared={shared}
          />
          {ancestors.map(parent => (
            <Fragment key={parent._id}>
              <CaretRight className="sx-drive-crumb-sep" aria-hidden="true" />
              <Crumb
                target={parent._id}
                label={parent.name}
                onOpen={() => selectTag(parent._id)}
                shared={!canAddTo(parent)}
              />
            </Fragment>
          ))}
          <CaretRight className="sx-drive-crumb-sep" aria-hidden="true" />
        </nav>
        <h1
          id="main-content"
          tabIndex={-1}
          className="project-list-title sx-drive-title"
          translate="no"
        >
          {open.name}
        </h1>
        <button
          type="button"
          className="sx-drive-icon-button sx-drive-title-more"
          aria-label={`More actions for ${open.name}`}
          title="More actions"
          onClick={event => {
            const box = event.currentTarget.getBoundingClientRect()
            actions.current?.openMenu(open, box.left, box.bottom + 4)
          }}
        >
          <DotsThreeVertical weight="bold" />
        </button>
      </div>
    )
  }

  const titles: Record<string, string> = {
    all: 'Home',
    owned: t('your_projects'),
    shared: t('shared_with_you'),
    recent: 'Recent',
    starred: 'Starred',
    archived: t('archived_projects'),
    trashed: t('trash'),
  }
  return (
    <div className="sx-drive-heading">
      <h1 id="main-content" tabIndex={-1} className="project-list-title sx-drive-title">
        {selectedTagId === UNCATEGORIZED_KEY
          ? t('uncategorized_projects')
          : (titles[filter] ?? t('projects'))}
      </h1>
    </div>
  )
}
