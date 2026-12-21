/**
 * "Share" in the editor: the Share popup (share-popup.tsx) with a project's
 * members, invitations and link, in place of Overleaf's own. The owner
 * changes all of it; members given "Share with others" manage the others, as
 * far as their own permissions go; everyone else sees who is in it.
 *
 * Members, invitations and link sharing are Overleaf's, by its own routes.
 * Single permissions and Undo: app/src/sharing/ProjectPermissionManager.mjs.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { deleteJSON, getJSON, postJSON } from '@/infrastructure/fetch-json'
import { debugConsole } from '@/utils/debugging'
import getMeta from '@/utils/meta'
import RecaptchaConditions from '@/shared/components/recaptcha-conditions'
import { useEditorContext } from '@/shared/context/editor-context'
import { useProjectContext } from '@/shared/context/project-context'
import type { ProjectMember } from '@/shared/context/types/project-metadata'
import { useLocation } from '@/shared/hooks/use-location'
import {
  listProjectInvites,
  resendInvite,
  revokeInvite,
  sendInviteParams,
  setPublicAccessLevel,
  transferProjectOwnership,
  useSendInvite,
} from '@/features/share-project-modal/utils/api'
import {
  LEVEL_ROLES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  holds,
  roleOf,
  type Permission,
  type Role,
} from './permissions'
import { useQueue } from './use-queue'
import SharePopup, { type ShareEntry, type ShareSource } from './share-popup'

type Level = ProjectMember['privileges']
type Tokens = Partial<
  Record<
    'readAndWrite' | 'readAndWriteHashPrefix' | 'readOnly' | 'readOnlyHashPrefix',
    string
  >
>
type Saved = { level: Level; permissions: Permission[] }

// Adding things to a dashboard folder means nothing in one project
const inProject = (list: Permission[]) => list.filter(item => item !== 'add')
const SHOWN = inProject(PERMISSIONS)

const LEVEL_OF = { viewer: 'readOnly', reviewer: 'review', editor: 'readAndWrite' } as const

const nameOf = (person: { first_name?: string; last_name?: string; email?: string }) =>
  [person.first_name, person.last_name].filter(Boolean).join(' ').trim() ||
  person.email ||
  ''

/** `added` in place of who is there already: the socket may have been first */
const withNew = (now: ProjectMember[], added: ProjectMember[]) => [
  ...now.filter(item => !added.some(other => other._id === item._id)),
  ...added,
]

/** The addresses Overleaf's link sharing gives: one to edit, one to view */
function useLinks(wanted: boolean) {
  const { projectId } = useProjectContext()
  const [tokens, setTokens] = useState<Tokens>({})
  useEffect(() => {
    if (!wanted) return
    let current = true
    getJSON<Tokens>(`/project/${projectId}/tokens`)
      .then(found => current && setTokens(found ?? {}))
      .catch(debugConsole.error)
    return () => {
      current = false
    }
  }, [projectId, wanted])
  const address = (path: string, token?: string, hash?: string) =>
    token ? `${window.location.origin}${path}${token}${hash ? `#${hash}` : ''}` : ''
  return {
    editor: address('/', tokens.readAndWrite, tokens.readAndWriteHashPrefix),
    viewer: address('/read/', tokens.readOnly, tokens.readOnlyHashPrefix),
  }
}

export default function ProjectSharePopup({
  show,
  handleHide,
}: {
  show: boolean
  handleHide: () => void
}) {
  const { project } = useProjectContext()
  return show && project ? <Popup onClose={handleHide} /> : null
}

function Popup({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const { isProjectOwner, isRestrictedTokenMember } = useEditorContext()
  const { projectId, project, updateProject, features } = useProjectContext()
  const location = useLocation()
  const sendInvite = useSendInvite()
  const myId = getMeta('ol-user_id')
  const members = project?.members ?? []
  const invites = project?.invites ?? []
  // As they are now, for a change that ends after others were made
  const latest = useRef({ members, invites })
  latest.current = { members, invites }
  const inTurn = useQueue()
  const list = project?.sumitexPermissions
  const canShare = Boolean(isProjectOwner || list?.includes('share'))
  const mine = isProjectOwner ? PERMISSIONS : (list ?? [])

  // Members with single permissions; the others have their role's
  const [kept, setKept] = useState<Record<string, Permission[]>>({})
  useEffect(() => {
    if (!canShare) return
    let current = true
    getJSON<{ people: Record<string, Permission[]> }>(
      `/sumitex/project/${projectId}/permissions`
    )
      .then(({ people }) => current && setKept(people ?? {}))
      .catch(debugConsole.error)
    return () => {
      current = false
    }
  }, [projectId, canShare])

  // The editor keeps the invitations up to date for the owner only
  const update = useRef(updateProject)
  update.current = updateProject
  useEffect(() => {
    if (!canShare || isProjectOwner) return
    listProjectInvites(projectId)
      .then(({ invites }) => invites && update.current({ invites }))
      .catch(debugConsole.error)
  }, [projectId, canShare, isProjectOwner])

  // As on the server: a set that doesn't fit their role no longer counts
  const permissionsOf = (member: ProjectMember) => {
    if (member._id === myId && list) return inProject(list)
    const role = LEVEL_ROLES[member.privileges] ?? 'viewer'
    const own = kept[member._id]
    return own && roleOf(own) === role ? own : inProject(ROLE_PERMISSIONS[role])
  }

  const linkSharing = getMeta('ol-capabilities')?.includes('link-sharing')
  const linkOn = Boolean(
    project?.publicAccessLevel && project.publicAccessLevel !== 'private'
  )
  const links = useLinks(
    Boolean(linkSharing && linkOn && (isProjectOwner || isRestrictedTokenMember))
  )
  const [linkRole, setLinkRole] = useState<'viewer' | 'editor'>('viewer')

  const problems: Record<string, string> = {
    cannot_invite_non_user: t('cannot_invite_non_user'),
    cannot_verify_user_not_robot: t('cannot_verify_user_not_robot'),
    cannot_invite_self: t('cannot_invite_self'),
    invalid_email: t('invalid_email'),
    too_many_requests: t('too_many_requests'),
    invite_expired: t('invite_expired'),
    invite_resend_limit_hit: t('invite_resend_limit_hit'),
  }
  const said = (err: any, fallback?: string) => {
    const status = err?.response?.status
    const key =
      err?.data?.errorReason ||
      err?.data?.error ||
      fallback ||
      (status === 429 ? 'too_many_requests' : '')
    return problems[key] || err?.data?.message || t('generic_something_went_wrong')
  }
  /** Overleaf's errors, in words */
  const run = async <T,>(work: () => Promise<T>, on: Record<number, string> = {}) => {
    try {
      return await inTurn(work)
    } catch (err: any) {
      debugConsole.error(err)
      throw new Error(said(err, on[err?.response?.status]))
    }
  }

  const putMember = (id: string, level: Level, permissions: Permission[]) => {
    setKept(now => ({ ...now, [id]: permissions }))
    updateProject({
      members: latest.current.members.map(item =>
        item._id === id ? { ...item, privileges: level } : item
      ),
    })
  }
  const setAccess = async (person: ShareEntry, permissions: Permission[]) => {
    const before = members.find(member => member._id === person.id)
    if (!before) return
    // Shown at once
    putMember(person.id, LEVEL_OF[roleOf(permissions)], permissions)
    try {
      await run(() =>
        postJSON<Saved>(`/sumitex/project/${projectId}/permissions/${person.id}`, {
          body: { permissions },
        })
      )
    } catch (err) {
      putMember(person.id, before.privileges, permissionsOf(before))
      throw err
    }
  }

  const people: ShareEntry[] = isRestrictedTokenMember
    ? []
    : [
        ...members.map(member => {
          const permissions = permissionsOf(member)
          const isYou = member._id === myId
          return {
            id: member._id,
            name: nameOf(member),
            email: member.email,
            permissions,
            isYou,
            locked:
              !canShare || (!isProjectOwner && (isYou || !holds(mine, permissions))),
          }
        }),
        ...invites.map(invite => {
          const permissions = inProject(
            ROLE_PERMISSIONS[LEVEL_ROLES[invite.privileges] ?? 'viewer']
          )
          return {
            // (sent again, it gets another _id)
            id: invite.email,
            name: invite.email,
            email: invite.email,
            permissions,
            via: 'pending' as const,
            locked: !canShare || (!isProjectOwner && !holds(mine, permissions)),
          }
        }),
      ]

  const roles: Role[] = features?.trackChangesVisible
    ? ['viewer', 'reviewer', 'editor']
    : ['viewer', 'editor']
  const isOwnerKnown = Boolean(project?.owner?.email)

  const source: ShareSource = {
    name: project?.name ?? '',
    ready: true,
    canShare,
    notice: isRestrictedTokenMember
      ? 'You opened this project by its link.'
      : 'Only the owner, and people allowed to share, can change who has access.',
    owner:
      project && isOwnerKnown
        ? {
            name: nameOf(project.owner),
            email: project.owner.email,
            isYou: isProjectOwner,
          }
        : null,
    people,
    mine,
    roles,
    shown: features?.trackChangesVisible
      ? SHOWN
      : SHOWN.filter(item => item !== 'review'),
    async add(emails, role) {
      const has = new Set(members.map(member => member.email.toLowerCase()))
      const left: string[] = []
      const done: string[] = []
      const newMembers: ProjectMember[] = []
      const newInvites: ProjectMember[] = []
      let problem: string | undefined
      for (const email of new Set(emails.map(item => item.toLowerCase()))) {
        if (has.has(email)) {
          problem = `${email} has access already. Change it in “Manage access”.`
          continue
        }
        try {
          const invited = invites.find(invite => invite.email === email)
          const data = invited
            ? await resendInvite(projectId, invited)
            : await sendInvite.run(
                ...sendInviteParams(projectId, email, LEVEL_OF[role])
              )
          if (data?.error) throw Object.assign(new Error(), { data })
          if (data && 'invite' in data && !data.invite) {
            throw Object.assign(new Error(), {
              data: { message: 'This project can’t have more editors.' },
            })
          }
          if (data?.invite) newInvites.push(data.invite)
          if (data?.users) newMembers.push(...data.users)
          else if (data?.user) newMembers.push(data.user)
          done.push(email)
        } catch (err) {
          debugConsole.error(err)
          left.push(email)
          problem = `${email}: ${said(err)}`
        }
      }
      if (newInvites.length) {
        const emailsNow = new Set(newInvites.map(invite => invite.email))
        updateProject({
          invites: [
            ...latest.current.invites.filter(item => !emailsNow.has(item.email)),
            ...newInvites,
          ],
        })
      }
      if (newMembers.length) {
        updateProject({ members: withNew(latest.current.members, newMembers) })
      }
      return {
        text: done.length
          ? done.length === 1
            ? `Invited ${done[0]}`
            : `Invited ${done.length} people`
          : undefined,
        left,
        problem,
      }
    },
    setRole: (person, role) =>
      setAccess(person, inProject(ROLE_PERMISSIONS[role])),
    setPermissions: setAccess,
    async remove(person) {
      if (person.via === 'pending') {
        const invite = latest.current.invites.find(item => item.email === person.id)
        if (invite) await run(() => revokeInvite(projectId, invite))
        updateProject({
          invites: latest.current.invites.filter(item => item.email !== person.id),
        })
        return { text: `Cancelled the invitation for ${person.email}` }
      }
      const member = members.find(item => item._id === person.id)
      const url = `/sumitex/project/${projectId}/people/${person.id}`
      await run(() => deleteJSON(url))
      const without = () =>
        latest.current.members.filter(item => item._id !== person.id)
      updateProject({ members: without() })
      return {
        text: `Removed ${person.name}`,
        undo: async () => {
          const saved = await run(() => postJSON<Saved>(`${url}/restore`))
          setKept(now => ({ ...now, [person.id]: saved.permissions }))
          if (member) {
            updateProject({
              members: [...without(), { ...member, privileges: saved.level }],
            })
          }
        },
      }
    },
    async resend(person) {
      const invite = latest.current.invites.find(item => item.email === person.id)
      if (!invite) return
      await run(() => resendInvite(projectId, invite), {
        404: 'invite_expired',
        429: 'invite_resend_limit_hit',
      })
      return { text: 'Invitation sent again' }
    },
    makeOwner: isProjectOwner
      ? async person => {
          const member = members.find(item => item._id === person.id)
          if (!member) return
          await run(() => transferProjectOwnership(projectId, member))
          location.reload()
        }
      : undefined,
    link:
      linkSharing && (isProjectOwner || (isRestrictedTokenMember && linkOn))
        ? {
            on: linkOn,
            canChange: Boolean(isProjectOwner),
            async setOn(on) {
              const set = (level: 'tokenBased' | 'private') =>
                run(async () => {
                  await setPublicAccessLevel(projectId, level)
                  updateProject({ publicAccessLevel: level })
                })
              await set(on ? 'tokenBased' : 'private')
              return on
                ? { text: 'Link on' }
                : { text: 'Link off', undo: () => set('tokenBased') }
            },
            description: !linkOn
              ? 'Only people you add can open it'
              : linkRole === 'editor'
                ? 'Anyone who has this one can edit'
                : 'Anyone who has this one can view',
            role: linkRole,
            roles: ['viewer', 'editor'],
            setRole: role => setLinkRole(role === 'editor' ? 'editor' : 'viewer'),
            url: links[linkRole],
            note:
              linkOn && isProjectOwner
                ? 'There are two links, to view and to edit. Both work while this is on.'
                : undefined,
          }
        : null,
    shareExtra: (
      <>
        {sendInvite.renderRecaptcha()}
        {!getMeta('ol-ExposedSettings').recaptchaDisabled?.invite && (
          <RecaptchaConditions />
        )}
      </>
    ),
  }
  return <SharePopup source={source} onClose={onClose} />
}
