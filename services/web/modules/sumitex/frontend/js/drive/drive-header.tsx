/**
 * The Drive-style dashboard's heading: the view's name, or in a folder the
 * path to it from "Your projects", each part a link up and a place to drop
 * items onto. A folder shared with you starts from "Shared with you", and
 * takes no drops (it isn't yours to add to).
 */
import { Fragment } from 'react'
import classNames from 'classnames'
import { useTranslation } from 'react-i18next'
import { CaretRight } from '@phosphor-icons/react'
import type { Tag } from '../../../../../app/src/Features/Tags/types'
import {
  UNCATEGORIZED_KEY,
  useProjectListContext,
} from '@/features/project-list/context/project-list-context'
import { parentOf } from '../folders/folder-tree'
import { isSharedFolder, useFolderListOf, useOpenFolder } from './drive-model'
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
  shared?: boolean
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

export default function DriveHeader() {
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
                shared={shared}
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
