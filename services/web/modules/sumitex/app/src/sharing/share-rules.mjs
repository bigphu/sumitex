/**
 * Folder sharing, as Google Drive has it: the rules, without the database
 * (ShareManager.mjs keeps them).
 *
 * - A grant gives a role on a folder: to a person (invited by the owner,
 *   or who opened the folder's link while signed in), or to whoever has
 *   the folder's link.
 * - A grant reaches everything below the folder: its subfolders, and the
 *   projects that live there. Shortcuts give no access, as in Drive.
 * - A project living in a folder is shared through it when it is the
 *   folder owner's, or belongs to someone the folder is shared with: an
 *   editor may add their own projects (mayAdd), unless the owner turned
 *   that off (`editors_add: false`, for the folder and everything below).
 *   It stays theirs. When they lose the folder, theirs leave it.
 * - The folder's owner can edit the projects others put in it.
 * - Someone's role is the best of their grants on the folder and on every
 *   folder above it; the project's own sharing counts as well
 *   (AuthorizationManager takes the best of the two).
 *
 * - A role is 'viewer', 'reviewer' or 'editor': a set of permissions to
 *   start from (ProjectPermissions.mjs). A grant may hold its own set
 *   instead (`permissions`); its `role` is then the nearest one.
 * - Someone with the 'share' permission shares the folder too, giving what
 *   they have themselves at most, and changing only people with no more.
 */
import {
  ROLE_PERMISSIONS,
  cleanPermissions,
  isPlainRole,
  levelOf,
  roleOf,
  unite,
} from '../../../../../app/src/Features/Authorization/ProjectPermissions.mjs'
import { MAX_FOLDER_DEPTH, parentMap, subtreeOf } from '../folders/folder-rules.mjs'

export const ROLES = ['viewer', 'reviewer', 'editor']
const RANK = { viewer: 1, reviewer: 2, editor: 3 }

export const MAX_PEOPLE_PER_FOLDER = 100
export const MAX_EMAILS_PER_CALL = 50
export const LINK_TOKEN = /^[A-Za-z0-9_-]{24}$/
/** Real-time's user id for a visitor without an account */
export const ANONYMOUS = 'anonymous-user'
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

/** What a grant (a person's, or a link's) gives */
export function permissionsOf(grant) {
  return cleanPermissions(grant.permissions) ?? ROLE_PERMISSIONS[grant.role] ?? []
}

/** Overleaf's privilege level for some permissions, or null for no access */
export function privilegeOf(permissions) {
  return permissions ? levelOf(permissions) : null
}

export function cleanRole(role) {
  if (!ROLES.includes(role)) {
    throw new ShareRuleError('invalid', 'The role is viewer, reviewer or editor')
  }
  return role
}

/**
 * The access asked for, as a grant keeps it: a role, or a set of
 * permissions of its own (the role's own set is just the role).
 * @returns {{role: string, permissions?: string[]}}
 */
export function cleanAccess({ role, permissions }) {
  if (permissions === undefined || permissions === null) {
    return { role: cleanRole(role) }
  }
  const clean = cleanPermissions(permissions)
  if (!clean) throw new ShareRuleError('invalid', 'Not a list of permissions')
  return isPlainRole(clean)
    ? { role: roleOf(clean) }
    : { role: roleOf(clean), permissions: clean }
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

/** All that the grants give on any folder of the chain, or null */
export function permissionsOnChain(chain, grants) {
  const ids = new Set(chain.map(str))
  const theirs = grants.filter(grant => ids.has(str(grant.folder_id)))
  return theirs.length ? unite(...theirs.map(permissionsOf)) : null
}

/**
 * May someone put projects and folders in a folder shared with them?
 * @param {{_id: any, editors_add?: boolean}[]} chain the folder and those
 *   above it
 * @param {{folder_id: any, role: string, permissions?: string[]}[]} grants
 *   theirs
 */
export function mayAdd(chain, grants) {
  const theirs = permissionsOnChain(chain.map(folder => folder._id), grants)
  return Boolean(
    theirs?.includes('add') && chain.every(folder => folder.editors_add !== false)
  )
}

/**
 * The projects that really live in some folders: their folder's owner owns
 * them, or someone the folder is shared with does. (One left behind by
 * someone who lost the folder gives nobody access.)
 *
 * @param {{folder_id: any, project_id: any, owner_id: any}[]} homes with
 *   each project's owner
 * @param {{_id: any, owner_id: any, parent_id?: any}[]} folders whole trees
 * @param {{folder_id: any, user_id: any, role: string}[]} grants those of
 *   the projects' owners
 */
export function livingIn(homes, folders, grants) {
  const byId = new Map(folders.map(folder => [str(folder._id), folder]))
  const parents = parentMap(folders)
  return homes.filter(home => {
    const folder = byId.get(str(home.folder_id))
    if (!folder || !home.owner_id) return false
    if (str(home.owner_id) === str(folder.owner_id)) return true
    const theirs = grants.filter(g => str(g.user_id) === str(home.owner_id))
    return Boolean(roleOnChain(chainOf(parents, folder._id), theirs))
  })
}

/**
 * What to tell the editors open now, after access changed. Real-time acts on
 * both messages (WebsocketLoadBalancer): 'userRemovedFromProject' sends that
 * person to their dashboard; 'project:collaboratorAccessLevel:changed'
 * reconnects them, which reads their access again.
 *
 * @param {{projectId: string, userId: string, level: any}[]} before each
 *   open editor's access before the change
 * @param {{projectId: string, userId: string, level: any}[]} after and
 *   after it; someone not in `before` (just opened it, or not known) is
 *   told either way
 */
export function accessSignals(before, after) {
  const key = editor => `${editor.projectId}:${editor.userId}`
  const was = new Map(before.map(editor => [key(editor), editor.level]))
  const signals = []
  for (const editor of after) {
    const { projectId, userId, level } = editor
    if (was.has(key(editor)) && was.get(key(editor)) === level) continue
    // A visitor's link may be another one, still on: they just reconnect
    signals.push(
      userId !== ANONYMOUS && !level
        ? { projectId, message: 'userRemovedFromProject', payload: userId }
        : {
            projectId,
            message: 'project:collaboratorAccessLevel:changed',
            payload: { userId },
          }
    )
  }
  return signals
}

/**
 * What a user sees shared with them, in the dashboard's folder (tag) shape.
 *
 * @param {object} input
 * @param {any} input.userId
 * @param {{folder_id: any, role: string, seen?: boolean}[]} input.grants
 *   the user's grants; `seen: false` marks the folder as new to them
 * @param {{_id: any, owner_id: any, name: string, color?: string,
 *   parent_id?: any, updated_at?: any}[]} input.folders every folder of the
 *   owners whose folders are shared with the user
 * @param {{folder_id: any, project_id: any, owner_id?: any}[]} input.homes
 *   the projects living in those folders (livingIn), with their owners
 * @returns {{folders: object[], projects: Map<string, {permissions:
 *   string[], ownerId: string}>}} the folders (a shared one sits at the top
 *   when the folder above it isn't shared), and each project's owner and
 *   what the user may do in it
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

  // Shared with them and not opened yet (older grants don't say)
  const unseen = new Set(
    mine.filter(grant => grant.seen === false).map(grant => str(grant.folder_id))
  )
  for (const grant of mine) {
    if (grant.seen !== false) unseen.delete(str(grant.folder_id))
  }

  const homesByFolder = new Map()
  for (const home of homes) {
    const id = str(home.folder_id)
    if (!visible.has(id)) continue
    if (!homesByFolder.has(id)) homesByFolder.set(id, [])
    homesByFolder.get(id).push(home)
  }

  const projects = new Map()
  const result = []
  for (const id of visible) {
    const folder = byId.get(id)
    const permissions = permissionsOnChain(chainOf(parents, id), mine)
    const parent = parents.get(id) ?? null
    const here = homesByFolder.get(id) ?? []
    const projectIds = [...new Set(here.map(home => str(home.project_id)))]
    for (const home of here) {
      const projectId = str(home.project_id)
      const ownerId = str(home.owner_id ?? folder.owner_id)
      // Their own project, which they added: they have it already
      if (ownerId === user) continue
      const seen = projects.get(projectId)
      projects.set(projectId, {
        permissions: unite(seen?.permissions, permissions),
        ownerId,
      })
    }
    const canAdd = mayAdd(
      chainOf(parents, id).map(at => byId.get(at)),
      mine
    )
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
      shared: {
        role: roleOf(permissions),
        permissions,
        ...(unseen.has(id) ? { is_new: true } : {}),
        ...(canAdd ? { can_add: true } : {}),
        // A folder they made there: theirs to rename, and delete when empty
        ...(canAdd && str(folder.created_by) === user ? { made_by_you: true } : {}),
      },
    })
  }
  result.sort((a, b) => (a._id < b._id ? -1 : 1))
  return { folders: result, projects }
}
