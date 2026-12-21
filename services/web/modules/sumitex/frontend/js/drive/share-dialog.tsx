/**
 * "Share…" on a folder: the Share popup (sharing/share-popup.tsx) with a
 * folder's people and link. For its owner, and for those given "Share with
 * others". Sharing reaches every folder inside it and the projects that live
 * there; shortcuts to others' projects are listed as not shared.
 * (The server: modules/sumitex/app/src/sharing/.)
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { UsersThree } from '@phosphor-icons/react'
import { deleteJSON, getJSON, postJSON } from '@/infrastructure/fetch-json'
import getMeta from '@/utils/meta'
import type { SharedTo, Tag } from '../../../../../app/src/Features/Tags/types'
import { dismissNotice } from './drive-notice'
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  describePermissions,
  holds,
  isPlainRole,
  roleOf,
  type Permission,
  type Role,
} from '../sharing/permissions'
import { useQueue } from '../sharing/use-queue'
import SharePopup, { type ShareEntry, type ShareSource } from '../sharing/share-popup'

const ROLES: Role[] = ['viewer', 'reviewer', 'editor']
// Never through a link: anyone could let anyone in
const LINK_PERMISSIONS = PERMISSIONS.filter(item => item !== 'share')
const LINK_CAN: Record<Role, string> = {
  viewer: 'Anyone who has it can view',
  reviewer: 'Anyone who has it can suggest changes',
  editor: 'Anyone who has it can edit',
}

type Person = {
  user_id: string
  email: string
  name: string
  role: Role
  permissions: Permission[]
}

export type Sharing = {
  folder: { _id: string; name: string }
  mine: Permission[] // what you may do in it, and so give at most
  isOwner: boolean
  owner: { email: string; name: string } | null
  people: Person[]
  // the link, and who opened it signed in (without those invited)
  link: {
    role: Role
    permissions: Permission[]
    url: string
    path: string
    people: Person[]
  } | null
  above: {
    people: number
    link: boolean
    folders: string[]
    editorsAdd: boolean
  }
  editorsAdd: boolean // may its editors put projects and folders in it?
  notShared: {
    project_id: string
    name: string
    owner: string | null
    folder: string | null
  }[]
  anonymousEditing: boolean
  publicAccess: boolean
}

/** Who the folder is shared with now, as the dashboard keeps it */
export const sharedToOf = ({ people, link }: Sharing): SharedTo | null =>
  people.length || link
    ? {
        people: [...people, ...(link?.people ?? [])].map(person => ({
          id: person.user_id,
          name: person.name,
          role: person.role,
        })),
        link: link?.role ?? null,
        joined: link?.people.length ?? 0,
      }
    : null

const count = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`

export default function ShareDialog({
  folder,
  onClose,
  onSharedChange,
  onEditorsAdd,
}: {
  folder: Tag
  onClose: () => void
  // who the folder is shared with now, or null (for the dashboard)
  onSharedChange?: (to: SharedTo | null) => void
  onEditorsAdd: (on: boolean) => void
}) {
  const base = `/sumitex/folders/${folder._id}/sharing`
  const myId = getMeta('ol-user_id')
  const [sharing, setSharing] = useState<Sharing | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const sharedChange = useRef(onSharedChange)
  sharedChange.current = onSharedChange

  const load = useCallback(async () => {
    const next = await getJSON<Sharing>(base)
    setSharing(next)
    sharedChange.current?.(sharedToOf(next))
  }, [base])

  // A message about something else would cover the popup
  useEffect(dismissNotice, [])
  useEffect(() => {
    load().catch(err =>
      setFailed(err?.data?.message || 'Could not load the sharing settings.')
    )
  }, [load])

  // Several quick changes are shown at once; what the server has, after the
  // last (also when one failed: a switch goes back)
  const running = useRef(0)
  const inTurn = useQueue()
  const run = async <T,>(work: () => Promise<T>): Promise<T> => {
    running.current++
    try {
      return await inTurn(work)
    } finally {
      if (--running.current === 0) await load().catch(() => {})
    }
  }
  const show = (change: (now: Sharing) => Sharing) =>
    setSharing(now => now && change(now))

  const mine = sharing?.mine ?? PERMISSIONS
  const isOwner = sharing?.isOwner ?? true
  const link = sharing?.link ?? null
  const canAdd = !sharing || (sharing.editorsAdd && sharing.above.editorsAdd)

  const entry = (person: Person, via?: 'link'): ShareEntry => ({
    id: person.user_id,
    name: person.name,
    email: person.email,
    permissions: person.permissions,
    via,
    isYou: person.user_id === myId,
    locked:
      !isOwner && (person.user_id === myId || !holds(mine, person.permissions)),
  })
  const undo = (what: string) => () =>
    run(() => postJSON(`${base}/undo/${what}`))

  const changePerson = (
    id: string,
    permissions: Permission[],
    body: { role: Role } | { permissions: Permission[] }
  ) => {
    show(now => ({
      ...now,
      people: now.people.map(other =>
        other.user_id === id
          ? { ...other, permissions, role: roleOf(permissions) }
          : other
      ),
    }))
    return run(() => postJSON(`${base}/people/${id}`, { body })).then(() => {})
  }
  const changeLink = (
    permissions: Permission[],
    body: { role: Role } | { permissions: Permission[] }
  ) => {
    show(now =>
      now.link
        ? {
            ...now,
            link: { ...now.link, permissions, role: roleOf(permissions) },
          }
        : now
    )
    return run(() => postJSON(`${base}/link`, { body })).then(() => {})
  }

  const setEditorsAdd = async (on: boolean) => {
    show(now => ({ ...now, editorsAdd: on }))
    await run(() => postJSON(`${base}/editors-add`, { body: { on } }))
    onEditorsAdd(on)
  }

  const linkCustom = Boolean(link && !isPlainRole(link.permissions, LINK_PERMISSIONS))
  const source: ShareSource = {
    name: folder.name,
    ready: Boolean(sharing),
    failed: sharing ? null : failed,
    canShare: true,
    owner: sharing?.owner ? { ...sharing.owner, isYou: isOwner } : null,
    people: [
      ...(sharing?.people ?? []).map(person => entry(person)),
      ...(link?.people ?? []).map(person => entry(person, 'link')),
    ],
    mine,
    roles: ROLES,
    shown: PERMISSIONS,
    notes: canAdd ? undefined : { add: 'Turned off for the whole folder' },
    async add(emails, role) {
      const { added, notFound } = await run(() =>
        postJSON<{ added: number; notFound: string[] }>(`${base}/people`, {
          body: { emails, role },
        })
      )
      return {
        text: added ? `Shared with ${count(added)}` : undefined,
        left: notFound,
        problem: notFound.length
          ? `No account for ${notFound.join(', ')}. They need to sign up first.`
          : added
            ? undefined
            : 'They have access already.',
      }
    },
    setRole: (person, role) =>
      changePerson(person.id, ROLE_PERMISSIONS[role], { role }),
    setPermissions: (person, permissions) =>
      changePerson(person.id, permissions, { permissions }),
    async remove(person) {
      await run(() => deleteJSON(`${base}/people/${person.id}`))
      return { text: `Removed ${person.name}`, undo: undo(person.id) }
    },
    link: sharing && {
      on: Boolean(link),
      canChange: !link || isOwner || holds(mine, link.permissions),
      async setOn(on) {
        const lost = link?.people.length ?? 0
        await run(() =>
          postJSON(`${base}/link`, { body: { role: on ? 'viewer' : null } })
        )
        if (on) return { text: 'Link on' }
        return {
          text: lost ? `Link off for ${count(lost)}` : 'Link off',
          undo: undo('link'),
        }
      },
      description: !link
        ? 'Only people you add can open it'
        : linkCustom
          ? describePermissions(link.permissions, LINK_PERMISSIONS)
          : LINK_CAN[link.role],
      role: link?.role ?? 'viewer',
      custom: linkCustom,
      roles: ROLES,
      setRole: role => changeLink(ROLE_PERMISSIONS[role], { role }),
      // The address in the browser: the same site the people you share with use
      url: link ? `${window.location.origin}${link.path}` : '',
      note: !sharing.publicAccess
        ? 'They need an account here to open it.'
        : link && !holds(['download'], link.permissions) && !sharing.anonymousEditing
          ? 'Without an account, people can only view.'
          : undefined,
      access: link
        ? {
            permissions: link.permissions,
            shown: LINK_PERMISSIONS,
            set: permissions => changeLink(permissions, { permissions }),
          }
        : undefined,
    },
    manageExtra: save => sharing && (
      <>
        {sharing.above.folders.length > 0 &&
          (sharing.above.people > 0 || sharing.above.link) && (
            <p className="sx-share-note">
              Also shared through “
              <span translate="no">{sharing.above.folders.join('”, “')}</span>”, the
              folder above
              {sharing.above.people > 0 && ` (${count(sharing.above.people)})`}
              {sharing.above.link && ', and by its link'}. Change that there.
            </p>
          )}
        {isOwner &&
          (sharing.people.length > 0 || link || sharing.above.folders.length > 0) && (
            <div className="sx-share-box sx-share-option">
              <div className="sx-share-general">
                <span className="sx-share-general-icon" aria-hidden="true">
                  <UsersThree />
                </span>
                <label className="sx-share-general-text" htmlFor="sx-editors-add">
                  <span className="sx-share-name">
                    Editors can add projects and folders
                  </span>
                  <span className="sx-share-muted">
                    {sharing.above.editorsAdd
                      ? 'What they add stays theirs'
                      : 'Off in a folder above this one'}
                  </span>
                </label>
                <button
                  type="button"
                  id="sx-editors-add"
                  role="switch"
                  className={`sx-switch${canAdd ? ' sx-switch-on' : ''}`}
                  aria-checked={canAdd}
                  disabled={!sharing.above.editorsAdd}
                  onClick={() => save(() => setEditorsAdd(!sharing.editorsAdd))}
                />
              </div>
            </div>
          )}
        {sharing.notShared.length > 0 && (
          <details className="sx-share-more">
            <summary>
              {sharing.notShared.length === 1
                ? '1 shortcut isn’t shared'
                : `${sharing.notShared.length} shortcuts aren’t shared`}
            </summary>
            <p className="sx-share-note">
              These belong to someone else, who decides who can open them.
            </p>
            <ul className="sx-share-unshared list-unstyled">
              {sharing.notShared.map(item => (
                <li key={`${item.folder}:${item.project_id}`}>
                  <span translate="no">{item.name}</span>
                  {item.owner && (
                    <span className="sx-share-muted" translate="no">
                      {' '}
                      · {item.owner}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </>
    ),
  }
  return <SharePopup source={source} onClose={onClose} />
}
