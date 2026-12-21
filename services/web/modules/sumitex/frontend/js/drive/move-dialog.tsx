/**
 * "Move to…" and "Add shortcut" on the Drive-style dashboard: browse your
 * folders from "Your projects" down, pick one (or make one there), then
 * move or add the shortcut. Opens where you are. Folders an item can't go
 * into (itself, inside itself, too deep) are greyed out with the reason.
 *
 * Folders shared with you that you can add to are listed under your own:
 * your projects can go in them.
 */
import { useMemo, useState } from 'react'
import classNames from 'classnames'
import { ArrowLeft, CaretRight, Folder, FolderPlus, Users } from '@phosphor-icons/react'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import { useProjectListContext } from '@/features/project-list/context/project-list-context'
import { createTag } from '@/features/project-list/util/api'
import { debugConsole } from '@/utils/debugging'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import {
  MAX_FOLDER_DEPTH,
  folderDepth,
  homeOf,
  moveProblem,
  parentOf,
} from '../folders/folder-tree'
import { plural } from './drive-model'
import type { DraggedItems } from './drag-items'
import { accessChange, describeAccess } from './access-change'

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export type MoveMode = 'move' | 'shortcut'

export default function MoveDialog({
  mode,
  items,
  start,
  owns,
  onClose,
  onDone,
}: {
  mode: MoveMode
  items: DraggedItems
  owns: (projectId: string) => boolean
  start: string | null
  onClose: () => void
  onDone: (target: string | null) => void
}) {
  const { tags: own, sharedFolders, addTag } = useProjectListContext()
  // Those shared with you, where these items can go
  const others = useMemo(
    () =>
      mode === 'move' && !items.folders.length && items.projects.every(owns)
        ? sharedFolders.filter(tag => tag.shared?.can_add)
        : [],
    [mode, items, owns, sharedFolders]
  )
  const tags = useMemo(() => [...own, ...others], [own, others])
  const themed = useFeatureFlag('themed-modals')
  const [at, setAt] = useState<string | null>(
    start && tags.some(tag => tag._id === start) ? start : null
  )
  const [chosen, setChosen] = useState<string | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const here = tags.find(tag => tag._id === at)
  const children = useMemo(
    () =>
      tags
        .filter(tag => parentOf(tags, tag) === at)
        // Yours first
        .sort(
          (a, b) =>
            Number(Boolean(a.shared)) - Number(Boolean(b.shared)) ||
            byName.compare(a.name, b.name)
        ),
    [tags, at]
  )

  // Why the items can't go into a folder (null: they can)
  const problemWith = (target: string | null) => {
    for (const id of items.folders) {
      const problem = moveProblem(tags, id, target)
      if (problem && problem !== 'It is already there') return problem
    }
    return null
  }

  // Is everything already in that folder (or at the top)?
  const alreadyIn = (target: string | null) => {
    const folder = tags.find(tag => tag._id === target)
    return (
      items.folders.every(id => {
        const tag = tags.find(other => other._id === id)
        return tag && parentOf(tags, tag) === target
      }) &&
      items.projects.every(id =>
        folder
          ? (folder.project_ids ?? []).includes(id)
          : // At the top: not living in a folder, nor a shortcut in this one
            !homeOf(tags, id) &&
            !tags.find(tag => tag._id === start)?.shortcut_ids?.includes(id)
      )
    )
  }

  const target = chosen ?? at
  const targetName =
    target === null ? 'Your projects' : (tags.find(tag => tag._id === target)?.name ?? '')
  const targetProblem =
    mode === 'shortcut' && target === null
      ? 'Shortcuts go in a folder'
      : (problemWith(target) ??
        (alreadyIn(target) ? `Already in ${targetName}` : null))

  // Moving can share the items, or stop sharing them: say so first
  const change =
    mode === 'move' && !targetProblem
      ? accessChange(tags, items, target, owns)
      : null

  const count = items.projects.length + items.folders.length
  const title =
    mode === 'move'
      ? `Move ${plural(count, 'item')}`
      : `Add ${plural(items.projects.length, 'shortcut')}`
  const makeFolder = async () => {
    const name = naming?.trim()
    if (!name) return
    setBusy(true)
    setError(null)
    try {
      const tag = await createTag(name, undefined, at)
      addTag(tag)
      setNaming(null)
      setChosen(tag._id)
    } catch (err) {
      debugConsole.error(err)
      setError('Could not make the folder.')
    } finally {
      setBusy(false)
    }
  }

  const canMakeHere = at === null || folderDepth(tags, at) < MAX_FOLDER_DEPTH

  return (
    <OLModal
      show
      animation
      onHide={onClose}
      id="sx-move-dialog"
      backdrop="static"
      themed={themed}
    >
      <OLModalHeader>
        <OLModalTitle>{title}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <div className="sx-move-where">
          {at !== null && (
            <button
              type="button"
              className="sx-move-back"
              aria-label="Up a level"
              onClick={() => {
                setChosen(null) // the place itself, which can be the top
                setAt(here ? parentOf(tags, here) : null)
              }}
            >
              <ArrowLeft />
            </button>
          )}
          <span className="sx-move-where-name" translate="no">
            {here ? here.name : 'Your projects'}
          </span>
        </div>
        <ul className="sx-move-list" role="listbox" aria-label="Folders">
          {children.length === 0 && naming === null && (
            <li className="sx-move-empty">No folders here</li>
          )}
          {children.map(tag => {
            const problem = problemWith(tag._id)
            return (
              <li
                key={tag._id}
                role="option"
                aria-selected={chosen === tag._id}
                aria-disabled={Boolean(problem)}
                title={problem ?? undefined}
                className={classNames('sx-move-row', {
                  'sx-move-chosen': chosen === tag._id,
                  'sx-move-off': problem,
                })}
                tabIndex={0}
                onClick={() => !problem && setChosen(chosen === tag._id ? null : tag._id)}
                onDoubleClick={() => {
                  setAt(tag._id)
                  setChosen(null)
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === 'ArrowRight') {
                    event.preventDefault()
                    setAt(tag._id)
                    setChosen(null)
                  } else if (event.key === ' ') {
                    event.preventDefault()
                    if (!problem) setChosen(tag._id)
                  }
                }}
              >
                <Folder
                  aria-hidden="true"
                  weight={tag.color ? 'duotone' : 'regular'}
                  style={tag.color ? { color: tag.color } : undefined}
                />
                <span className="sx-move-name" translate="no">
                  {tag.name}
                </span>
                {tag.shared && at === null && (
                  <span className="sx-move-owner">
                    <Users aria-hidden="true" />
                    {tag.shared.owner ?? 'Shared with you'}
                  </span>
                )}
                <button
                  type="button"
                  className="sx-move-open"
                  aria-label={`Open ${tag.name}`}
                  onClick={event => {
                    event.stopPropagation()
                    setAt(tag._id)
                    setChosen(null)
                  }}
                >
                  <CaretRight />
                </button>
              </li>
            )
          })}
          {naming !== null && (
            <li className="sx-move-row sx-move-naming">
              <FolderPlus aria-hidden="true" />
              <input
                className="form-control form-control-sm"
                aria-label="New folder name"
                autoFocus
                maxLength={50}
                value={naming}
                disabled={busy}
                onChange={event => setNaming(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    makeFolder()
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    setNaming(null)
                  }
                }}
              />
              <OLButton size="sm" variant="secondary" disabled={busy || !naming.trim()} onClick={makeFolder}>
                Make
              </OLButton>
            </li>
          )}
        </ul>
        {error && <p className="sx-move-error">{error}</p>}
        <p className="sx-move-note" aria-live="polite">
          {!canMakeHere && naming === null
            ? `Folders can be at most ${MAX_FOLDER_DEPTH} levels deep. `
            : ''}
          {targetProblem
            ? targetProblem
            : `${mode === 'move' ? 'Moves to' : 'Adds the shortcut in'} ${targetName}`}
        </p>
        {change && (
          <p className="sx-move-access" role="status">
            <Users aria-hidden="true" />
            <span>{describeAccess(change, false)}</span>
          </p>
        )}
      </OLModalBody>
      <OLModalFooter>
        <OLButton
          variant="ghost"
          className="me-auto"
          disabled={!canMakeHere || naming !== null}
          onClick={() => setNaming('')}
        >
          <FolderPlus aria-hidden="true" /> New folder
        </OLButton>
        <OLButton variant="secondary" onClick={onClose}>
          Cancel
        </OLButton>
        <OLButton
          variant="primary"
          disabled={Boolean(targetProblem)}
          onClick={() => onDone(target)}
        >
          {mode === 'move' ? 'Move' : 'Add shortcut'}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}
