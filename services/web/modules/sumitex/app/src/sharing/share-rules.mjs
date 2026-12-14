/**
 * Folder sharing, as Google Drive has it: the rules, without the database
 * (ShareManager.mjs keeps them).
 *
 * - A grant gives a role on a folder: to a person (invited by the owner,
 *   or who opened the folder's link while signed in), or to whoever has
 *   the folder's link.
 * - A grant reaches everything below the folder: its subfolders, and the
 *   projects that live there. Shortcuts give no access, as in Drive.
 * - Only the projects the folder's owner owns live in their folders, so
 *   only those are shared through them.
 * - Someone's role is the best of their grants on the folder and on every
 *   folder above it; the project's own sharing counts as well
 *   (AuthorizationManager takes the best of the two).
 *
 * Roles: 'viewer' (read only) and 'editor' (read and write).
 */
import { MAX_FOLDER_DEPTH, parentMap, subtreeOf } from '../folders/folder-rules.mjs'

export const ROLES = ['viewer', 'editor']
const RANK = { viewer: 1, editor: 2 }
const PRIVILEGE = { viewer: 'readOnly', editor: 'readAndWrite' }

export const MAX_PEOPLE_PER_FOLDER = 100
export const MAX_EMAILS_PER_CALL = 50
export const LINK_TOKEN = /^[A-Za-z0-9_-]{24}$/
const EMAIL = /^[^\s@]+@[^\s@]+$/

export class ShareRuleError extends Error {
  /** @param {'invalid'|'not_found'|'forbidden'} kind */
  constructor(kind, message) {
    super(message)
    this.kind = kind
  }
}

const str = value => (value == null ? null : String(value))

/** The better of two roles (either may be missing) */
export function betterRole(a, b) {
  if (!a) return b ?? null
  if (!b) return a
  return RANK[b] > RANK[a] ? b : a
}

/** Overleaf's privilege level for a role */
export function privilegeOf(role) {
  return PRIVILEGE[role] ?? null
}

export function cleanRole(role) {
  if (!ROLES.includes(role)) {
    throw new ShareRuleError('invalid', 'The role is viewer or editor')
  }
  return role
}

/** Addresses to share with: trimmed, lower case, each once */
export function cleanEmails(list) {
  if (!Array.isArray(list) || list.length === 0) {
    throw new ShareRuleError('invalid', 'Add at least one email address')
  }
  if (list.length > MAX_EMAILS_PER_CALL) {
    throw new ShareRuleError(
      'invalid',
      `At most ${MAX_EMAILS_PER_CALL} addresses at once`
    )
  }
  const emails = [
    ...new Set(list.map(email => String(email ?? '').trim().toLowerCase())),
  ].filter(Boolean)
  const bad = emails.find(email => !EMAIL.test(email) || email.length > 254)
  if (bad !== undefined || emails.length === 0) {
    throw new ShareRuleError('invalid', `Not an email address: ${bad ?? ''}`)
  }
  return emails
}

/**
 * A folder and the folders above it, nearest first. A loop in the data, or
 * a chain deeper than folders can be, ends it.
 * @param {Map<string, string|null>} parents folder id → parent id
 */
export function chainOf(parents, id) {
  const chain = []
  let at = str(id)
  while (at && parents.has(at) && !chain.includes(at)) {
    chain.push(at)
    if (chain.length > MAX_FOLDER_DEPTH) break
    at = parents.get(at) ?? null
  }
  return chain
}

/** The best role the grants give on any folder of the chain */
export function roleOnChain(chain, grants) {
  const ids = new Set(chain.map(str))
  let role = null
  for (const grant of grants) {
    if (ids.has(str(grant.folder_id))) role = betterRole(role, grant.role)
  }
  return role
}

/**
 * What a user sees shared with them, in the dashboard's folder (tag) shape.
 *
 * @param {object} input
 * @param {any} input.userId
 * @param {{folder_id: any, role: string}[]} input.grants the user's grants
 * @param {{_id: any, owner_id: any, name: string, color?: string,
 *   parent_id?: any, updated_at?: any}[]} input.folders every folder of the
 *   owners whose folders are shared with the user
 * @param {{folder_id: any, project_id: any}[]} input.homes the projects
 *   living in those folders
 * @returns {{folders: object[], projects: Map<string, {role: string,
 *   ownerId: string}>}} the folders (a shared one sits at the top when
 *   the folder above it isn't shared), and each project's role and owner
 */
export function sharedView({ userId, grants, folders, homes }) {
  const user = str(userId)
  const byId = new Map(folders.map(folder => [str(folder._id), folder]))
  const byOwner = new Map()
  for (const folder of folders) {
    const owner = str(folder.owner_id)
    if (!byOwner.has(owner)) byOwner.set(owner, [])
    byOwner.get(owner).push(folder)
  }
  const parents = new Map()
  for (const list of byOwner.values()) {
    for (const [id, parent] of parentMap(list)) parents.set(id, parent)
  }

  // Grants on someone else's folders only (one's own folders need none)
  const mine = grants.filter(grant => {
    const folder = byId.get(str(grant.folder_id))
    return folder && str(folder.owner_id) !== user && ROLES.includes(grant.role)
  })

  const visible = new Set()
  for (const grant of mine) {
    const folder = byId.get(str(grant.folder_id))
    const ownerParents = parentMap(byOwner.get(str(folder.owner_id)))
    for (const id of subtreeOf(ownerParents, str(grant.folder_id))) {
      visible.add(id)
    }
  }

  const homesByFolder = new Map()
  for (const home of homes) {
    const id = str(home.folder_id)
    if (!visible.has(id)) continue
    if (!homesByFolder.has(id)) homesByFolder.set(id, [])
    homesByFolder.get(id).push(str(home.project_id))
  }

  const projects = new Map()
  const result = []
  for (const id of visible) {
    const folder = byId.get(id)
    const role = roleOnChain(chainOf(parents, id), mine)
    const parent = parents.get(id) ?? null
    const projectIds = [...new Set(homesByFolder.get(id) ?? [])]
    for (const projectId of projectIds) {
      const seen = projects.get(projectId)
      projects.set(projectId, {
        role: betterRole(seen?.role, role),
        ownerId: str(folder.owner_id),
      })
    }
    result.push({
      _id: id,
      user_id: str(folder.owner_id),
      name: folder.name,
      ...(folder.color ? { color: folder.color } : {}),
      parent_id: parent && visible.has(parent) ? parent : null,
      ...(folder.updated_at
        ? { updated_at: new Date(folder.updated_at).toISOString() }
        : {}),
      project_ids: projectIds,
      shortcut_ids: [],
      shared: { role },
    })
  }
  result.sort((a, b) => (a._id < b._id ? -1 : 1))
  return { folders: result, projects }
}
