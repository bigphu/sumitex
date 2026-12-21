/**
 * Moving on the dashboard can share something, or stop sharing it: a project
 * is shared with whoever the folder it lives in, or a folder above, is
 * shared with (app/src/sharing/share-rules.mjs). This works out who gains
 * or loses it, and says so in a sentence.
 *
 * Who else has a folder shared with you isn't known here: putting your
 * project in one shares it with its owner, "and everyone in" it.
 *
 * Someone's own invitation to a project isn't known here, so it says
 * "shared" and never that they can't open it any more.
 */
import type { SharedTo, Tag } from '../../../../../app/src/Features/Tags/types'
import { homeOf, parentOf } from '../folders/folder-tree'
import type { DraggedItems } from './drag-items'

type Role = 'viewer' | 'reviewer' | 'editor'
const RANK = { viewer: 1, reviewer: 2, editor: 3 }
type Audience = {
  people: Map<string, { name: string; role: Role }>
  link: Role | null
}

export type AccessChange = {
  gained: string[] // names, each once
  lost: string[]
  editing: string[] // could view, can now edit
  viewing: string[] // could edit, no longer can
  linkOn: boolean
  linkOff: boolean
}

const better = (a: Role | null | undefined, b: Role | null) =>
  a && b ? (RANK[b] > RANK[a] ? b : a) : (a ?? b ?? null)

const add = (to: Audience, more: SharedTo | undefined) => {
  if (!more) return
  for (const person of more.people) {
    to.people.set(person.id, {
      name: person.name,
      role: better(to.people.get(person.id)?.role, person.role)!,
    })
  }
  to.link = better(to.link, more.link)
}

/** Who a folder is shared with, through it and the folders above */
export function audienceOf(tags: Tag[], folderId: string | null): Audience {
  const audience: Audience = { people: new Map(), link: null }
  const seen = new Set<string>()
  for (let at = folderId; at && !seen.has(at); ) {
    seen.add(at)
    const tag = tags.find(tag => tag._id === at)
    if (!tag) break
    add(audience, tag.shared_to)
    const up = parentOf(tags, tag)
    if (tag.shared && !up) {
      audience.people.set(tag.user_id, {
        name: tag.shared.owner ?? 'its owner',
        role: 'editor',
      })
      audience.people.set(`in:${at}`, {
        name: `everyone in “${tag.name}”`,
        role: tag.shared.role,
      })
    }
    if (tag.shared?.link) audience.link = better(audience.link, 'viewer')
    at = up
  }
  return audience
}

export const roleCan = (role: Role) =>
  ({ viewer: 'can view', reviewer: 'can suggest', editor: 'can edit' })[role]

/** A folder's sharing in a few words, for its menu and heading */
export function describeAudience(tags: Tag[], tag: Tag): string {
  if (tag.shared) {
    const can = roleCan(tag.shared.role)
    return `${tag.shared.owner ? `Shared by ${tag.shared.owner}` : 'Shared with you'} · you ${can}`
  }
  const { people, link } = audienceOf(tags, tag._id)
  const n = people.size
  if (!n && !link) return 'Only you'
  return [
    n && `Shared with ${n === 1 ? [...people.values()][0].name : `${n} people`}`,
    link && `${n ? 'and by' : 'Shared by'} link`,
  ]
    .filter(Boolean)
    .join(' ')
}

/**
 * Who gains and loses access when items move to a folder (null: the top).
 * @param owns is the project yours? Others' get shortcuts, which share nothing
 */
export function accessChange(
  tags: Tag[],
  { projects, folders }: DraggedItems,
  target: string | null,
  owns: (projectId: string) => boolean
): AccessChange | null {
  const moves: { before: Audience; after: Audience }[] = []
  for (const id of projects) {
    if (!owns(id)) continue
    moves.push({
      before: audienceOf(tags, homeOf(tags, id)?._id ?? null),
      after: audienceOf(tags, target),
    })
  }
  for (const id of folders) {
    const tag = tags.find(tag => tag._id === id)
    if (!tag) continue
    // Its own sharing goes with it
    const after = audienceOf(tags, target)
    add(after, tag.shared_to)
    moves.push({ before: audienceOf(tags, id), after })
  }

  const gained = new Map<string, string>()
  const lost = new Map<string, string>()
  const editing = new Map<string, string>()
  const viewing = new Map<string, string>()
  let linkOn = false
  let linkOff = false
  for (const { before, after } of moves) {
    for (const [id, { name, role }] of after.people) {
      const was = before.people.get(id)
      if (!was) gained.set(id, name)
      else if (was.role !== role) {
        if (role === 'editor') editing.set(id, name)
        else if (was.role === 'editor') viewing.set(id, name)
      }
    }
    for (const [id, { name }] of before.people) {
      if (!after.people.has(id)) lost.set(id, name)
    }
    if (after.link && !before.link) linkOn = true
    if (before.link && !after.link) linkOff = true
  }
  const change = {
    gained: [...gained.values()],
    lost: [...lost.values()],
    editing: [...editing.values()],
    viewing: [...viewing.values()],
    linkOn,
    linkOff,
  }
  return change.gained.length ||
    change.lost.length ||
    change.editing.length ||
    change.viewing.length ||
    linkOn ||
    linkOff
    ? change
    : null
}

/** "An", "An and Bình", "An, Bình and 3 others", and "anyone with the link" */
function listOf(names: string[], link = false) {
  const shown = names.length > 3 ? names.slice(0, 2) : names
  const parts = [
    ...shown,
    ...(names.length > shown.length
      ? [`${names.length - shown.length} others`]
      : []),
    ...(link ? ['anyone with the folder’s link'] : []),
  ]
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
    : parts[0]
}

/** The change as sentences: before moving, or once `done` */
export function describeAccess(change: AccessChange, done: boolean): string {
  const { gained, lost, editing, viewing, linkOn, linkOff } = change
  return [
    (gained.length || linkOn) &&
      `${done ? 'Now shared with' : 'This shares it with'} ${listOf(gained, linkOn)}.`,
    (lost.length || linkOff) &&
      `${done ? 'No longer shared with' : 'This stops sharing it with'} ${listOf(lost, linkOff)}.`,
    editing.length && `${listOf(editing)} can ${done ? 'now ' : ''}edit it.`,
    viewing.length && `${listOf(viewing)} can no longer edit it.`,
  ]
    .filter(Boolean)
    .join(' ')
}
