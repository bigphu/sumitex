/**
 * "Share…" on one of your folders, as Google Drive has it: add people by
 * email as viewers or editors, change or remove them, and turn the folder's
 * link on or off. Sharing reaches every folder inside it and the projects
 * that live there; shortcuts to others' projects are listed as not shared.
 * (The server: modules/sumitex/app/src/sharing/.)
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, Link, LockSimple } from '@phosphor-icons/react'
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
import { deleteJSON, getJSON, postJSON } from '@/infrastructure/fetch-json'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import getMeta from '@/utils/meta'
import type { Tag } from '../../../../../app/src/Features/Tags/types'
import { notify } from './drive-notice'

type Role = 'viewer' | 'editor'

type Sharing = {
  folder: { _id: string; name: string }
  people: { user_id: string; email: string; name: string; role: Role }[]
  link: { role: Role; url: string; path: string; joined: number } | null
  above: { people: number; link: boolean; folders: string[] }
  notShared: {
    project_id: string
    name: string
    owner: string | null
    folder: string | null
  }[]
  anonymousEditing: boolean
  publicAccess: boolean
}

const message = (err: any, fallback: string) =>
  err?.data?.message || err?.message || fallback

// A round mark with someone's first letter, as the account menu has it
function Avatar({ name }: { name: string }) {
  const letter = (name.trim()[0] || '?').toUpperCase()
  return (
    <span className="sx-share-avatar" aria-hidden="true">
      {letter}
    </span>
  )
}

function RoleSelect({
  value,
  onChange,
  label,
  withRemove,
  quiet,
}: {
  value: Role
  onChange: (role: Role | 'remove') => void
  label: string
  withRemove?: boolean
  // in a row of the list: no box until hovered
  quiet?: boolean
}) {
  return (
    <OLFormSelect
      className={`sx-share-role${quiet ? ' sx-share-quiet' : ''}`}
      aria-label={label}
      value={value}
      onChange={event => onChange(event.target.value as Role | 'remove')}
    >
      <option value="viewer">Viewer</option>
      <option value="editor">Editor</option>
      {withRemove && <option value="remove">Remove access</option>}
    </OLFormSelect>
  )
}

export default function ShareDialog({
  folder,
  onClose,
  onSharedChange,
}: {
  folder: Tag
  onClose: () => void
  // whether the folder is shared at all now (for its mark on the dashboard)
  onSharedChange: (shared: boolean) => void
}) {
  const themed = useFeatureFlag('themed-modals')
  const myEmail = getMeta('ol-usersEmail') || ''
  const base = `/sumitex/folders/${folder._id}/sharing`
  const [sharing, setSharing] = useState<Sharing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [emails, setEmails] = useState('')
  const [role, setRole] = useState<Role>('viewer')
  const [busy, setBusy] = useState(false)
  const sharedChange = useRef(onSharedChange)
  sharedChange.current = onSharedChange

  const load = useCallback(async () => {
    try {
      const next = await getJSON<Sharing>(base)
      setSharing(next)
      sharedChange.current(next.people.length > 0 || Boolean(next.link))
    } catch (err) {
      setError(message(err, 'Could not load the sharing settings.'))
    }
  }, [base])

  useEffect(() => {
    load()
  }, [load])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
      await load()
    } catch (err) {
      setError(message(err, 'That did not work. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  const addPeople = (event: React.FormEvent) => {
    event.preventDefault()
    const list = emails
      .split(/[\s,;]+/)
      .map(email => email.trim())
      .filter(Boolean)
    if (!list.length) return
    run(async () => {
      const result = await postJSON<{ added: number; notFound: string[] }>(
        `${base}/people`,
        { body: { emails: list, role } }
      )
      setEmails(result.notFound.join(', '))
      if (result.notFound.length) {
        setError(
          `No account for ${result.notFound.join(', ')}. They need to sign up first.`
        )
      }
    })
  }

  const changePerson = (userId: string, next: Role | 'remove') =>
    run(() =>
      next === 'remove'
        ? deleteJSON(`${base}/people/${userId}`)
        : postJSON(`${base}/people/${userId}`, { body: { role: next } })
    )

  const setLink = (next: Role | null) =>
    run(() => postJSON(`${base}/link`, { body: { role: next } }))

  // The address in the browser: the same site the people you share with use
  const linkUrl = sharing?.link
    ? `${window.location.origin}${sharing.link.path}`
    : ''

  const copyLink = async () => {
    if (!linkUrl) return
    try {
      await navigator.clipboard.writeText(linkUrl)
      notify('Link copied')
    } catch {
      setError('Could not copy. Select the link and copy it.')
    }
  }

  const link = sharing?.link
  return (
    <OLModal
      show
      animation
      onHide={onClose}
      id="sx-share-dialog"
      backdrop="static"
      themed={themed}
    >
      <OLModalHeader>
        <OLModalTitle>
          Share “<span translate="no">{folder.name}</span>”
        </OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <form className="sx-share-add" onSubmit={addPeople}>
          <OLFormControl
            type="text"
            placeholder="Add people by email"
            aria-label="Email addresses, separated by commas"
            value={emails}
            onChange={event => setEmails(event.target.value)}
            disabled={busy || !sharing}
          />
          <RoleSelect value={role} onChange={next => setRole(next as Role)} label="Their role" />
          <OLButton
            type="submit"
            variant="primary"
            size="sm"
            disabled={busy || !sharing || !emails.trim()}
          >
            Share
          </OLButton>
        </form>

        {error && (
          <p className="sx-share-error" role="alert">
            {error}
          </p>
        )}

        <h3 className="sx-share-heading">People with access</h3>
        <ul className="sx-share-people list-unstyled">
          <li className="sx-share-person">
            <Avatar name={myEmail || 'You'} />
            <span className="sx-share-who">
              <span className="sx-share-name">You</span>
              {myEmail && (
                <span className="sx-share-email" translate="no">
                  {myEmail}
                </span>
              )}
            </span>
            <span className="sx-share-owner">Owner</span>
          </li>
          {sharing?.people.map(person => (
            <li key={person.user_id} className="sx-share-person">
              <Avatar name={person.name || person.email} />
              <span className="sx-share-who" translate="no">
                <span className="sx-share-name">{person.name}</span>
                {person.name !== person.email && (
                  <span className="sx-share-email">{person.email}</span>
                )}
              </span>
              <RoleSelect
                value={person.role}
                onChange={next => changePerson(person.user_id, next)}
                label={`Role for ${person.name}`}
                withRemove
                quiet
              />
            </li>
          ))}
        </ul>
        {sharing &&
          (sharing.above.people > 0 || sharing.above.link) &&
          sharing.above.folders.length > 0 && (
            <p className="sx-share-note">
              Also shared through “
              <span translate="no">{sharing.above.folders.join('”, “')}</span>
              ”, the folder above
              {sharing.above.people > 0 &&
                ` (${sharing.above.people} ${sharing.above.people === 1 ? 'person' : 'people'})`}
              {sharing.above.link && ', and by its link'}. Change that there.
            </p>
          )}

        <h3 className="sx-share-heading">General access</h3>
        <div className="sx-share-box">
          <div className="sx-share-general">
            <span
              className={`sx-share-general-icon${link ? ' sx-share-general-on' : ''}`}
              aria-hidden="true"
            >
              {link ? <Link /> : <LockSimple />}
            </span>
            <div className="sx-share-general-text">
              <OLFormSelect
                className="sx-share-access sx-share-quiet"
                aria-label="Who can open it"
                value={link ? 'link' : 'restricted'}
                disabled={busy || !sharing}
                onChange={event =>
                  setLink(event.target.value === 'link' ? 'viewer' : null)
                }
              >
                <option value="restricted">Restricted</option>
                <option value="link">Anyone with the link</option>
              </OLFormSelect>
              <span className="sx-share-muted">
                {link
                  ? `Anyone with the link can ${link.role === 'editor' ? 'edit' : 'view'} the projects in it${
                      link.joined
                        ? ` (${link.joined} ${link.joined === 1 ? 'person has' : 'people have'} opened it signed in)`
                        : ''
                    }`
                  : 'Only people added here can open it'}
              </span>
            </div>
            {link && (
              <RoleSelect
                value={link.role}
                onChange={next => setLink(next as Role)}
                label="Role for anyone with the link"
                quiet
              />
            )}
          </div>
          {link && (
            <div className="sx-share-link">
              <OLFormControl
                type="text"
                readOnly
                value={linkUrl}
                aria-label="The folder's link"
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
        </div>
        {link && (
          <>
            {sharing && !sharing.publicAccess && (
              <p className="sx-share-note">
                This server asks everyone to sign in, so people need an
                account to open the link.
              </p>
            )}
            {sharing?.publicAccess && link.role === 'editor' && !sharing.anonymousEditing && (
              <p className="sx-share-note">
                People without an account can only view: this server doesn't
                allow editing without signing in.
              </p>
            )}
            <p className="sx-share-note">
              Turning the link off takes access away from people who joined
              through it.
            </p>
          </>
        )}

        {sharing && sharing.notShared.length > 0 && (
          <>
            <h3 className="sx-share-heading">Not shared</h3>
            <p className="sx-share-note">
              Shortcuts give no access: these belong to someone else, who
              decides who can open them.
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
          </>
        )}
      </OLModalBody>
      <OLModalFooter>
        <OLButton variant="primary" size="sm" onClick={onClose}>
          Done
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}

