/**
 * The Share popup, the same for a folder and for a project. Each says what
 * it has and does by a ShareSource (drive/share-dialog.tsx,
 * sharing/project-share-popup.tsx); this is how it looks and works:
 *
 * - "Share": let people in, by email or by the link
 * - "Manage access": who has access, and to what. Someone's row opens their
 *   own page: a role to start from, and one switch for each permission
 * - every change is saved at once and says so at the bottom, with "Undo"
 *   where something was taken away
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  CaretRight,
  Check,
  Copy,
  Link,
  LockSimple,
} from '@phosphor-icons/react'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import {
  ROLE_NAMES,
  ROLE_PERMISSIONS,
  describePermissions,
  holds,
  isPlainRole,
  roleOf,
  type Permission,
  type Role,
} from './permissions'
import PermissionSwitches from './permission-switches'

export type ShareEntry = {
  id: string
  name: string
  email: string
  permissions: Permission[]
  /** came by the link, or is invited and hasn't joined yet */
  via?: 'link' | 'pending'
  isYou?: boolean
  /** not yours to change: you, or someone with more than you have */
  locked?: boolean
}

/** What a change did: said at the bottom ("Saved" when nothing) */
export type Done = { text?: string; undo?: () => Promise<unknown> } | void

export type ShareLink = {
  on: boolean
  canChange: boolean
  setOn: (on: boolean) => Promise<Done>
  /** in a few words, what it lets people do */
  description: string
  role: Role
  custom?: boolean
  roles: Role[]
  /** (void: nothing is saved, it only picks which address is shown) */
  setRole: (role: Role) => Promise<Done> | void
  url: string
  note?: string
  /** its own page of switches, if it has one */
  access?: {
    permissions: Permission[]
    shown: Permission[]
    set: (permissions: Permission[]) => Promise<Done>
  }
}

export type ShareSource = {
  name: string
  ready: boolean
  /** why nothing could be loaded */
  failed?: string | null
  canShare: boolean
  /** for those who can't share */
  notice?: string
  owner: { name: string; email: string; isYou: boolean } | null
  people: ShareEntry[]
  mine: Permission[]
  roles: Role[]
  shown: Permission[]
  notes?: Partial<Record<Permission, string>>
  /** resolves with the addresses that didn't work, and why */
  add: (
    emails: string[],
    role: Role
  ) => Promise<{ text?: string; left: string[]; problem?: string }>
  setRole: (person: ShareEntry, role: Role) => Promise<Done>
  setPermissions: (person: ShareEntry, list: Permission[]) => Promise<Done>
  remove: (person: ShareEntry) => Promise<Done>
  resend?: (person: ShareEntry) => Promise<Done>
  makeOwner?: (person: ShareEntry) => Promise<unknown>
  link: ShareLink | null
  /** more at the end of "Share" and of "Manage access" */
  shareExtra?: ReactNode
  manageExtra?: (save: Act) => ReactNode
}

export type Act = (work: () => Promise<Done> | void) => Promise<boolean>

type Status =
  | { is: 'idle' }
  | { is: 'saving' }
  | { is: 'done'; text: string; undo?: () => Promise<unknown> }

const LINK = 'link'
const MAX_FACES = 4

const messageOf = (err: any) =>
  err?.data?.message || err?.message || 'That did not work. Try again.'

/** A round mark with someone's first letter, as the account menu has it */
export function Avatar({ name }: { name: string }) {
  const letter = (name.trim()[0] || '?').toUpperCase()
  return (
    <span className="sx-share-avatar" aria-hidden="true">
      {letter}
    </span>
  )
}

function RoleSelect({
  value,
  roles,
  mine,
  shown,
  custom,
  onChange,
  label,
  quiet,
}: {
  value: Role
  roles: Role[]
  mine: Permission[]
  shown: Permission[]
  custom?: boolean // single permissions differ from the role's
  onChange: (role: Role) => void
  label: string
  quiet?: boolean // in a row: no box until hovered
}) {
  return (
    <OLFormSelect
      className={`sx-share-role${quiet ? ' sx-share-quiet' : ''}`}
      aria-label={label}
      value={custom ? 'custom' : value}
      onChange={event => onChange(event.target.value as Role)}
    >
      {custom && (
        <option value="custom" disabled>
          Custom
        </option>
      )}
      {roles.map(role => (
        <option key={role} value={role} disabled={!mayGive(mine, role, shown)}>
          {ROLE_NAMES[role]}
        </option>
      ))}
    </OLFormSelect>
  )
}

/** `shown`: the permissions that mean something here */
const mayGive = (mine: Permission[], role: Role, shown: Permission[]) =>
  holds(
    mine,
    ROLE_PERMISSIONS[role].filter(item => shown.includes(item))
  )

/** "Bob Tran", "Bob Tran and Chi Pham", "Bob Tran and 3 others" */
function namesOf(people: ShareEntry[]) {
  const [first, second] = people
  if (people.length === 1) return first.name
  if (people.length === 2) return `${first.name} and ${second.name}`
  return `${first.name} and ${people.length - 1} others`
}

export default function SharePopup({
  source,
  onClose,
}: {
  source: ShareSource
  onClose: () => void
}) {
  const themed = useFeatureFlag('themed-modals')
  const [tab, setTab] = useState<'share' | 'manage'>('share')
  const [page, setPage] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>({ is: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [emails, setEmails] = useState('')
  const [role, setRole] = useState<Role>('viewer')
  const [adding, setAdding] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const { canShare, link, people, mine, shown } = source
  const view = canShare ? tab : 'manage'

  const waiting = useRef(0)
  const save: Act = useCallback(async work => {
    const result = work()
    if (!result) return true // nothing to save
    setError(null)
    setStatus({ is: 'saving' })
    waiting.current++
    let worked = false
    try {
      const done = await result
      worked = true
      if (waiting.current === 1) {
        setStatus({ is: 'done', text: done?.text ?? 'Saved', undo: done?.undo })
      }
    } catch (err) {
      setStatus({ is: 'idle' })
      setError(messageOf(err))
    } finally {
      waiting.current--
    }
    return worked
  }, [])

  // "Saved" goes after a while; an Undo stays until the next change
  useEffect(() => {
    if (status.is !== 'done' || status.undo) return
    const timer = window.setTimeout(() => setStatus({ is: 'idle' }), 4000)
    return () => window.clearTimeout(timer)
  }, [status])

  // The keyboard follows to a page and back
  const cameFrom = useRef<string | null>(null)
  useEffect(() => {
    const from = cameFrom.current
    cameFrom.current = page
    if (page || from) {
      const modal = body.current?.closest('.modal-content')
      const one = (selector: string) => modal?.querySelector<HTMLElement>(selector)
      const rows = modal?.querySelectorAll<HTMLElement>('[data-row]') ?? []
      const next = page
        ? one('.sx-share-back')
        : ([...rows].find(row => row.dataset.row === from) ??
          one('[role="tab"][aria-selected="true"]'))
      next?.focus()
      const scroller = body.current?.closest('.modal-body')
      if (scroller) scroller.scrollTop = 0
    }
  }, [page])

  const open = (id: string | null) => {
    setError(null)
    setPage(id)
  }

  const person = page && page !== LINK && people.find(item => item.id === page)
  const linkPage = page === LINK && link?.on ? link.access : undefined
  // Whose page it was has gone (removed here, or by someone else)
  useEffect(() => {
    if (page && !person && !linkPage) setPage(null)
  }, [page, person, linkPage])

  const addPeople = async (event: React.FormEvent) => {
    event.preventDefault()
    const list = emails
      .split(/[\s,;]+/)
      .map(email => email.trim())
      .filter(Boolean)
    if (!list.length) return
    setAdding(true)
    let result: Awaited<ReturnType<ShareSource['add']>> | undefined
    await save(async () => {
      result = await source.add(list, role)
      if (!result.text) throw new Error(result.problem)
      return { text: result.text }
    })
    if (result) {
      setEmails(result.left.join(', '))
      if (result.problem) setError(result.problem)
    }
    setAdding(false)
  }

  const copyLink = async () => {
    if (!link?.url) return
    try {
      await navigator.clipboard.writeText(link.url)
      setStatus({ is: 'done', text: 'Link copied' })
    } catch {
      setError('Could not copy. Select the link and copy it.')
    }
  }

  const remove = (entry: ShareEntry) =>
    save(() => source.remove(entry)).then(worked => worked && open(null))

  // ---------- the pages ----------

  const linkBox = link && (
    <div className="sx-share-box">
      <div className="sx-share-general">
        <span
          className={`sx-share-general-icon${link.on ? ' sx-share-general-on' : ''}`}
          aria-hidden="true"
        >
          {link.on ? <Link /> : <LockSimple />}
        </span>
        <div className="sx-share-general-text">
          <OLFormSelect
            className="sx-share-access sx-share-quiet"
            aria-label="Who can open it"
            value={link.on ? 'link' : 'restricted'}
            disabled={!link.canChange}
            onChange={event => {
              const on = event.target.value === 'link'
              save(() => link.setOn(on))
            }}
          >
            <option value="restricted">Restricted</option>
            <option value="link">Anyone with the link</option>
          </OLFormSelect>
          <span className="sx-share-muted">{link.description}</span>
        </div>
        {link.on && link.canChange && (
          <RoleSelect
            value={link.role}
            roles={link.roles}
            mine={mine}
            shown={link.access?.shown ?? []}
            custom={link.custom}
            onChange={next => save(() => link.setRole(next))}
            label="What anyone with the link can do"
            quiet
          />
        )}
      </div>
      {link.on && link.url && (
        <div className="sx-share-link">
          <OLFormControl
            type="text"
            readOnly
            value={link.url}
            aria-label="The link"
            onFocus={event => event.currentTarget.select()}
          />
          <OLButton
            variant="secondary"
            size="sm"
            onClick={copyLink}
            leadingIcon={<Copy />}
          >
            Copy link
          </OLButton>
        </div>
      )}
      {link.on && link.note && <p className="sx-share-link-note">{link.note}</p>}
    </div>
  )

  const sharePage = (
    <>
      <form className="sx-share-add" onSubmit={addPeople}>
        <OLFormControl
          type="text"
          inputMode="email"
          autoComplete="off"
          placeholder="Add people by email"
          aria-label="Email addresses, separated by commas"
          value={emails}
          onChange={event => setEmails(event.target.value)}
          disabled={adding || !source.ready}
        />
        <RoleSelect
          value={role}
          roles={source.roles}
          mine={mine}
          shown={shown}
          onChange={setRole}
          label="Their role"
        />
        <OLButton
          type="submit"
          variant="primary"
          size="sm"
          disabled={adding || !source.ready || !emails.trim()}
        >
          Share
        </OLButton>
      </form>
      {linkBox && (
        <>
          <h3 className="sx-share-heading">Link</h3>
          {linkBox}
        </>
      )}
      {source.ready && (
        <button
          type="button"
          className="sx-share-summary"
          onClick={() => setTab('manage')}
        >
          {people.length > 0 && (
            <span className="sx-share-faces" aria-hidden="true">
              {people.slice(0, MAX_FACES).map(item => (
                <Avatar key={item.id} name={item.name} />
              ))}
            </span>
          )}
          <span className="sx-share-summary-text">
            {people.length
              ? `Shared with ${namesOf(people)}`
              : 'Not shared with anyone yet'}
          </span>
          {people.length > 0 && (
            <span className="sx-share-summary-more">
              Manage <CaretRight aria-hidden="true" />
            </span>
          )}
        </button>
      )}
      {source.shareExtra}
    </>
  )

  const row = (entry: ShareEntry) => {
    const custom = !isPlainRole(entry.permissions, shown)
    const about = [
      entry.name !== entry.email && entry.email,
      entry.via === 'link' && 'joined by the link',
      entry.via === 'pending' && 'invited, not joined yet',
    ].filter(Boolean)
    const content = (
      <>
        <Avatar name={entry.name || entry.email} />
        <span className="sx-share-who">
          <span className="sx-share-name" translate="no">
            {entry.name}
            {entry.isYou && ' (you)'}
          </span>
          {about.length > 0 && (
            <span className="sx-share-email">{about.join(' · ')}</span>
          )}
          {custom && (
            <span className="sx-share-custom">
              {describePermissions(entry.permissions, shown)}
            </span>
          )}
        </span>
        <span className="sx-share-owner">
          {custom ? 'Custom' : ROLE_NAMES[roleOf(entry.permissions)]}
        </span>
      </>
    )
    return (
      <li key={entry.id}>
        {entry.locked ? (
          <div className="sx-share-person">{content}</div>
        ) : (
          <button
            type="button"
            className="sx-share-person"
            data-row={entry.id}
            onClick={() => open(entry.id)}
          >
            {content}
            <CaretRight className="sx-share-caret" aria-hidden="true" />
          </button>
        )}
      </li>
    )
  }

  const managePage = (
    <>
      {source.notice && !canShare && (
        <p className="sx-share-note sx-share-notice">{source.notice}</p>
      )}
      {source.owner && (
        <ul className="sx-share-people list-unstyled">
          <li>
            <div className="sx-share-person">
              <Avatar name={source.owner.name} />
              <span className="sx-share-who">
                <span className="sx-share-name" translate="no">
                  {source.owner.name}
                  {source.owner.isYou && ' (you)'}
                </span>
                {source.owner.email !== source.owner.name && (
                  <span className="sx-share-email" translate="no">
                    {source.owner.email}
                  </span>
                )}
              </span>
              <span className="sx-share-owner">Owner</span>
            </div>
          </li>
          {people.map(row)}
          {link?.on && link.access && (
            <li>
              <button
                type="button"
                className="sx-share-person"
                data-row={LINK}
                disabled={!link.canChange}
                onClick={() => open(LINK)}
              >
                <span
                  className="sx-share-general-icon sx-share-general-on"
                  aria-hidden="true"
                >
                  <Link />
                </span>
                <span className="sx-share-who">
                  <span className="sx-share-name">Anyone with the link</span>
                  {link.custom && (
                    <span className="sx-share-custom">
                      {describePermissions(link.access.permissions, link.access.shown)}
                    </span>
                  )}
                </span>
                <span className="sx-share-owner">
                  {link.custom ? 'Custom' : ROLE_NAMES[link.role]}
                </span>
                {link.canChange && (
                  <CaretRight className="sx-share-caret" aria-hidden="true" />
                )}
              </button>
            </li>
          )}
        </ul>
      )}
      {!canShare && linkBox}
      {source.manageExtra?.(save)}
    </>
  )

  /** A role to start from, then a switch for each permission */
  const accessEditor = (
    id: string,
    permissions: Permission[],
    these: Permission[],
    roles: Role[],
    pick: (role: Role) => void,
    change: (list: Permission[]) => void
  ) => {
    const plain = isPlainRole(permissions, these)
    const now = roleOf(permissions)
    return (
      <>
        <div className="sx-share-roles" role="group" aria-label="Role">
          {roles.map(item => (
            <button
              key={item}
              type="button"
              aria-pressed={plain && item === now}
              disabled={!mayGive(mine, item, these)}
              onClick={() => pick(item)}
            >
              {ROLE_NAMES[item]}
            </button>
          ))}
        </div>
        <p className="sx-share-roles-note" aria-live="polite">
          {plain
            ? 'Pick a role, then change single permissions if you need to.'
            : describePermissions(permissions, these)}
        </p>
        <PermissionSwitches
          id={id}
          value={permissions}
          shown={these}
          mine={mine}
          notes={source.notes}
          onChange={change}
        />
      </>
    )
  }

  const personPage = person && (
    <>
      {person.via === 'link' ? (
        <p className="sx-share-note sx-share-notice">
          {person.name} joined by the link and can do what it gives.{' '}
          {link?.canChange && (
            <button type="button" className="sx-share-inline" onClick={() => open(LINK)}>
              Change the link
            </button>
          )}
        </p>
      ) : person.via === 'pending' ? (
        <p className="sx-share-note sx-share-notice">
          Invited as {ROLE_NAMES[roleOf(person.permissions)].toLowerCase()}, but
          hasn’t joined yet. You can change what they can do once they have.
        </p>
      ) : (
        accessEditor(
          `sx-perm-${person.id}`,
          person.permissions,
          shown,
          source.roles,
          next => save(() => source.setRole(person, next)),
          next => save(() => source.setPermissions(person, next))
        )
      )}
      <div className="sx-share-actions">
        <OLButton variant="danger-ghost" size="sm" onClick={() => remove(person)}>
          {person.via === 'pending' ? 'Cancel invitation' : 'Remove access'}
        </OLButton>
        {person.via === 'pending' && source.resend && (
          <OLButton
            variant="secondary"
            size="sm"
            onClick={() => save(() => source.resend!(person))}
          >
            Send it again
          </OLButton>
        )}
        {!person.via && source.makeOwner && (
          <MakeOwner
            key={person.id}
            name={person.name}
            onConfirm={() =>
              save(async () => {
                await source.makeOwner!(person)
              })
            }
          />
        )}
      </div>
      {person.via === 'link' && (
        <p className="sx-share-note">
          The link stops working for someone you remove. Add them by email to let
          them back in.
        </p>
      )}
    </>
  )

  const onPage = Boolean(person || linkPage)
  return (
    <OLModal
      show
      animation
      scrollable
      onHide={onClose}
      id="sx-share-dialog"
      // A half-typed address isn't lost to a stray click
      backdrop={emails.trim() ? 'static' : true}
      themed={themed}
    >
      <OLModalHeader>
        {onPage && (
          <button
            type="button"
            className="sx-share-back"
            aria-label="Back to everyone with access"
            onClick={() => open(null)}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
        )}
        <OLModalTitle>
          {person ? (
            <>
              <span translate="no">{person.name}</span>
              {person.email !== person.name && (
                <span className="sx-share-title-email" translate="no">
                  {person.email}
                </span>
              )}
            </>
          ) : linkPage ? (
            'Anyone with the link'
          ) : (
            <>
              Share “<span translate="no">{source.name}</span>”
            </>
          )}
        </OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <div ref={body}>
          {canShare && !onPage && (
            <div className="sx-share-tabs" role="tablist" aria-label="Sharing">
              {(['share', 'manage'] as const).map(item => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  id={`sx-share-tab-${item}`}
                  aria-selected={view === item}
                  aria-controls="sx-share-panel"
                  tabIndex={view === item ? 0 : -1}
                  onClick={() => {
                    setError(null)
                    setTab(item)
                  }}
                  onKeyDown={event => {
                    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                    const other = item === 'share' ? 'manage' : 'share'
                    setTab(other)
                    document.getElementById(`sx-share-tab-${other}`)?.focus()
                  }}
                >
                  {item === 'share' ? 'Share' : 'Manage access'}
                  {item === 'manage' && people.length > 0 && (
                    <span className="sx-share-count">{people.length}</span>
                  )}
                </button>
              ))}
            </div>
          )}
          {(error || source.failed) && (
            <p className="sx-share-error" role="alert">
              {error || source.failed}
            </p>
          )}
          <div
            id="sx-share-panel"
            {...(canShare && !onPage
              ? { role: 'tabpanel', 'aria-labelledby': `sx-share-tab-${view}` }
              : {})}
          >
            {personPage ||
              (linkPage &&
                link &&
                accessEditor(
                  'sx-perm-link',
                  linkPage.permissions,
                  linkPage.shown,
                  link.roles,
                  next => save(() => link.setRole(next)),
                  next => save(() => linkPage.set(next))
                )) ||
              (view === 'share' ? sharePage : managePage)}
          </div>
        </div>
      </OLModalBody>
      <OLModalFooter>
        <div className="sx-share-status" role="status">
          {status.is === 'saving' && 'Saving…'}
          {status.is === 'done' && (
            <>
              <Check aria-hidden="true" />
              <span>{status.text}</span>
              {status.undo && (
                <button
                  type="button"
                  className="sx-share-inline"
                  onClick={() => {
                    const undo = status.undo!
                    save(async () => {
                      await undo()
                      return { text: 'Undone' }
                    })
                  }}
                >
                  Undo
                </button>
              )}
            </>
          )}
        </div>
        <OLButton variant="primary" size="sm" onClick={onClose}>
          Done
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}

/** It can't be undone by you, so it asks */
function MakeOwner({
  name,
  onConfirm,
}: {
  name: string
  onConfirm: () => Promise<boolean>
}) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!asking) {
    return (
      <OLButton variant="secondary" size="sm" onClick={() => setAsking(true)}>
        Make owner…
      </OLButton>
    )
  }
  return (
    <div className="sx-share-confirm" role="alert">
      <p>
        Make {name} the owner? You stay as an editor. Only they can give it back
        to you, and they can take your access away.
      </p>
      <OLButton variant="secondary" size="sm" disabled={busy} onClick={() => setAsking(false)}>
        Cancel
      </OLButton>
      <OLButton
        variant="primary"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          if (!(await onConfirm())) setBusy(false)
        }}
      >
        Make owner
      </OLButton>
    </div>
  )
}
