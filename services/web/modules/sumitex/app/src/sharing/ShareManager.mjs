/**
 * Folder sharing in the database (the rules: share-rules.mjs).
 *
 * - sumitexFolderGrants
 *   - a person: { folder_id, kind: 'user', user_id, role,
 *     via: 'invite'|'link', granted_by, created_at }; at most one per
 *     folder, person and way (invited, or opened the link)
 *   - the link: { folder_id, kind: 'link', role, token, granted_by,
 *     created_at }; at most one per folder
 *
 * Only a folder's owner shares it. Turning the link off takes away what it
 * gave: the people who joined through it lose that access.
 */
import crypto from 'node:crypto'
import Settings from '@overleaf/settings'
import {
  db,
  getCollectionInternal,
  ObjectId,
} from '../../../../../app/src/infrastructure/mongodb.mjs'
import UserGetter from '../../../../../app/src/Features/User/UserGetter.mjs'
import { folders, items } from '../folders/FolderManager.mjs'
import { MAX_FOLDER_DEPTH, parentMap, subtreeOf } from '../folders/folder-rules.mjs'
import {
  LINK_TOKEN,
  MAX_PEOPLE_PER_FOLDER,
  ShareRuleError,
  betterRole,
  cleanEmails,
  cleanRole,
  privilegeOf,
  sharedView,
} from './share-rules.mjs'

export const GRANTS = 'sumitexFolderGrants'
const ID = /^[0-9a-f]{24}$/

export const grants = () => getCollectionInternal(GRANTS)

const GRANT_INDEXES = [
  { key: { folder_id: 1 }, name: 'folder' },
  { key: { user_id: 1, kind: 1 }, name: 'user' },
  {
    key: { folder_id: 1, user_id: 1, via: 1 },
    name: 'one_per_way',
    unique: true,
    partialFilterExpression: { kind: 'user' },
  },
  {
    key: { folder_id: 1, kind: 1 },
    name: 'one_link',
    unique: true,
    partialFilterExpression: { kind: 'link' },
  },
  {
    key: { token: 1 },
    name: 'token',
    unique: true,
    partialFilterExpression: { kind: 'link' },
  },
]

let indexed
function ensureIndexes() {
  indexed ??= (async () => {
    await (await grants()).createIndexes(GRANT_INDEXES)
  })().catch(err => {
    indexed = undefined
    throw err
  })
  return indexed
}

function oid(id) {
  const value = String(id ?? '')
  if (!ID.test(value)) throw new ShareRuleError('not_found', 'Not found')
  return new ObjectId(value)
}

const str = value => (value == null ? null : String(value))

/** The user's own folder, or not found */
async function ownFolder(userId, folderId) {
  const folder = await (await folders()).findOne({ _id: oid(folderId) })
  if (!folder || str(folder.owner_id) !== str(userId)) {
    throw new ShareRuleError('not_found', 'Folder not found')
  }
  return folder
}

/** A folder and those above it, nearest first (one owner's only) */
async function chainFrom(folderId) {
  const col = await folders()
  const chain = []
  let at = folderId
  let owner = null
  while (at && chain.length <= MAX_FOLDER_DEPTH) {
    const folder = await col.findOne(
      { _id: at },
      { projection: { owner_id: 1, parent_id: 1 } }
    )
    if (!folder) break
    owner ??= str(folder.owner_id)
    if (str(folder.owner_id) !== owner) break
    if (chain.some(id => id.equals(folder._id))) break
    chain.push(folder._id)
    at = folder.parent_id
  }
  return { chain, owner }
}

/**
 * Where a project lives, and the folders above, when it is shared through
 * them: only a project its folder's owner owns.
 */
async function projectChain(projectId) {
  if (!ID.test(String(projectId))) return null
  const project = new ObjectId(String(projectId))
  const home = await (await items()).findOne(
    { project_id: project, kind: 'home' },
    { projection: { folder_id: 1 } }
  )
  if (!home) return null
  const { chain, owner } = await chainFrom(home.folder_id)
  if (!chain.length) return null
  const doc = await db.projects.findOne(
    { _id: project },
    { projection: { owner_ref: 1 } }
  )
  if (!doc || str(doc.owner_ref) !== owner) return null
  return chain
}

/**
 * Overleaf's privilege level through shared folders: for a signed-in user,
 * their grants; for anyone else, the folder link's token they came with.
 * @returns {Promise<'readOnly'|'readAndWrite'|null>}
 */
export async function privilegeThroughFolders(userId, projectId, token) {
  await ensureIndexes()
  const col = await grants()
  let candidates
  if (userId) {
    if (!ID.test(String(userId))) return null
    // Most people have no grant at all: one cheap look, and done
    candidates = await col
      .find(
        { kind: 'user', user_id: new ObjectId(String(userId)) },
        { projection: { folder_id: 1, role: 1 } }
      )
      .toArray()
  } else if (typeof token === 'string' && LINK_TOKEN.test(token)) {
    candidates = await col
      .find({ kind: 'link', token }, { projection: { folder_id: 1, role: 1 } })
      .toArray()
  } else {
    return null
  }
  if (!candidates.length) return null

  const chain = await projectChain(projectId)
  if (!chain) return null
  let role = null
  for (const grant of candidates) {
    if (chain.some(id => id.equals(grant.folder_id))) {
      role = betterRole(role, grant.role)
    }
  }
  // As Overleaf's own links: editing without an account only when allowed
  if (!userId && role === 'editor' && !Settings.allowAnonymousReadAndWriteSharing) {
    role = 'viewer'
  }
  return privilegeOf(role)
}

// ---------- what others see ----------

/** The folders shared with a user, and the projects in them */
export async function sharedWith(userId) {
  await ensureIndexes()
  if (!ID.test(String(userId))) return { folders: [], projects: new Map() }
  const mine = await (await grants())
    .find(
      { kind: 'user', user_id: new ObjectId(String(userId)) },
      { projection: { folder_id: 1, role: 1 } }
    )
    .toArray()
  if (!mine.length) return { folders: [], projects: new Map() }

  const granted = await (await folders())
    .find(
      { _id: { $in: mine.map(grant => grant.folder_id) } },
      { projection: { owner_id: 1 } }
    )
    .toArray()
  const owners = [...new Set(granted.map(folder => str(folder.owner_id)))]
  const all = await (await folders())
    .find({ owner_id: { $in: owners.map(id => new ObjectId(id)) } })
    .toArray()
  const homes = await (await items())
    .find(
      { folder_id: { $in: all.map(folder => folder._id) }, kind: 'home' },
      { projection: { folder_id: 1, project_id: 1 } }
    )
    .toArray()
  const view = sharedView({ userId, grants: mine, folders: all, homes })
  // Who shared it: the owner's name on each folder
  const people = await UserGetter.promises.getUsers(
    { _id: { $in: owners.map(id => new ObjectId(id)) } },
    { email: 1, first_name: 1, last_name: 1 }
  )
  const names = new Map(people.map(user => [str(user._id), displayName(user)]))
  for (const folder of view.folders) {
    folder.shared.owner = names.get(folder.user_id) ?? null
  }
  return view
}

/**
 * The projects shared with a user through folders, for the dashboard, in
 * findAllUsersProjects' shape. Only projects their folder's owner owns.
 */
export async function projectsSharedWith(userId, fields) {
  const { projects } = await sharedWith(userId)
  const result = { readAndWrite: [], readOnly: [] }
  if (!projects.size) return result
  const projection = { owner_ref: 1 }
  for (const field of String(fields ?? '').split(/\s+/).filter(Boolean)) {
    projection[field] = 1
  }
  const docs = await db.projects
    .find(
      { _id: { $in: [...projects.keys()].map(id => new ObjectId(id)) } },
      { projection }
    )
    .toArray()
  for (const doc of docs) {
    const shared = projects.get(str(doc._id))
    if (!shared || str(doc.owner_ref) !== shared.ownerId) continue
    if (shared.role === 'editor') result.readAndWrite.push(doc)
    else result.readOnly.push(doc)
  }
  return result
}

/** Your folders, each marked `shared_out` when it has a grant */
export async function markSharedOut(own) {
  if (!own.length) return own
  await ensureIndexes()
  const ids = await (await grants()).distinct('folder_id', {
    folder_id: { $in: own.map(folder => new ObjectId(String(folder._id))) },
    $or: [{ kind: 'link' }, { kind: 'user', via: 'invite' }],
  })
  const out = new Set(ids.map(String))
  return own.map(folder =>
    out.has(String(folder._id)) ? { ...folder, shared_out: true } : folder
  )
}

/** Take a folder shared with you off your dashboard */
export async function leave(userId, folderId) {
  await (await grants()).deleteMany({
    folder_id: oid(folderId),
    kind: 'user',
    user_id: oid(userId),
  })
}

// ---------- the owner's side ----------

const linkPath = token => `/sumitex/shared/${encodeURIComponent(token)}`
// The site's address as configured; the dialog uses the one in the browser
const linkUrl = token => `${Settings.siteUrl ?? ''}${linkPath(token)}`

const displayName = user =>
  [user.first_name, user.last_name].filter(Boolean).join(' ').trim() ||
  user.email

/**
 * A folder's sharing, for its owner: the people invited, the link, how many
 * joined through it, and what in it is not shared (shortcuts to others'
 * projects), with the folders above that share it already.
 */
export async function sharingOf(userId, folderId) {
  await ensureIndexes()
  const folder = await ownFolder(userId, folderId)
  const mine = await (await folders())
    .find({ owner_id: folder.owner_id }, { projection: { name: 1, parent_id: 1 } })
    .toArray()
  const parents = parentMap(mine)
  const names = new Map(mine.map(f => [str(f._id), f.name]))
  const tree = [...subtreeOf(parents, str(folder._id))]
  const above = []
  for (let at = parents.get(str(folder._id)); at; at = parents.get(at)) {
    above.push(at)
    if (above.length > MAX_FOLDER_DEPTH) break
  }

  const list = await (await grants())
    .find({ folder_id: { $in: [folder._id, ...above.map(id => new ObjectId(id))] } })
    .toArray()
  const here = list.filter(grant => grant.folder_id.equals(folder._id))
  const invited = here.filter(g => g.kind === 'user' && g.via === 'invite')
  const link = here.find(g => g.kind === 'link')
  const users = invited.length
    ? await UserGetter.promises.getUsers(
        { _id: { $in: invited.map(g => g.user_id) } },
        { email: 1, first_name: 1, last_name: 1 }
      )
    : []
  const byUser = new Map(users.map(user => [str(user._id), user]))

  // From the folders above: who already has access here through them
  const inherited = list.filter(
    grant => !grant.folder_id.equals(folder._id) && grant.kind === 'user' && grant.via === 'invite'
  )
  const linkAbove = list.find(
    grant => !grant.folder_id.equals(folder._id) && grant.kind === 'link'
  )

  const shortcuts = await (await items())
    .find(
      { folder_id: { $in: tree.map(id => new ObjectId(id)) }, kind: 'shortcut' },
      { projection: { folder_id: 1, project_id: 1 } }
    )
    .toArray()
  const projects = shortcuts.length
    ? await db.projects
        .find(
          { _id: { $in: shortcuts.map(s => s.project_id) } },
          { projection: { name: 1, owner_ref: 1 } }
        )
        .toArray()
    : []
  const owners = projects.length
    ? await UserGetter.promises.getUsers(
        { _id: { $in: [...new Set(projects.map(p => str(p.owner_ref)))].map(id => new ObjectId(id)) } },
        { email: 1, first_name: 1, last_name: 1 }
      )
    : []
  const ownerName = new Map(owners.map(user => [str(user._id), displayName(user)]))
  const projectById = new Map(projects.map(p => [str(p._id), p]))

  return {
    folder: { _id: str(folder._id), name: folder.name },
    people: invited
      .map(grant => {
        const user = byUser.get(str(grant.user_id))
        return user
          ? {
              user_id: str(grant.user_id),
              email: user.email,
              name: displayName(user),
              role: grant.role,
            }
          : null
      })
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name)),
    link: link
      ? {
          role: link.role,
          url: linkUrl(link.token),
          path: linkPath(link.token),
          joined: here.filter(g => g.kind === 'user' && g.via === 'link').length,
        }
      : null,
    above: {
      people: new Set(inherited.map(g => str(g.user_id))).size,
      link: Boolean(linkAbove),
      folders: [...new Set(list.filter(g => !g.folder_id.equals(folder._id)).map(g => str(g.folder_id)))]
        .map(id => names.get(id))
        .filter(Boolean),
    },
    notShared: shortcuts
      .map(shortcut => {
        const project = projectById.get(str(shortcut.project_id))
        return project
          ? {
              project_id: str(project._id),
              name: project.name,
              owner: ownerName.get(str(project.owner_ref)) ?? null,
              folder: names.get(str(shortcut.folder_id)) ?? null,
            }
          : null
      })
      .filter(Boolean),
    anonymousEditing: Settings.allowAnonymousReadAndWriteSharing === true,
    publicAccess: Settings.allowPublicAccess === true,
  }
}

/** Invite people by email (they need an account); returns who wasn't found */
export async function addPeople(userId, folderId, emails, role) {
  await ensureIndexes()
  const folder = await ownFolder(userId, folderId)
  const clean = cleanEmails(emails)
  cleanRole(role)
  const found = []
  const notFound = []
  for (const email of clean) {
    const user = await UserGetter.promises.getUserByAnyEmail(email, { _id: 1 })
    if (!user) notFound.push(email)
    else if (str(user._id) === str(userId)) continue
    else found.push(user._id)
  }
  const col = await grants()
  const already = await col.countDocuments({
    folder_id: folder._id,
    kind: 'user',
    via: 'invite',
  })
  if (already + found.length > MAX_PEOPLE_PER_FOLDER) {
    throw new ShareRuleError(
      'invalid',
      `A folder can be shared with at most ${MAX_PEOPLE_PER_FOLDER} people`
    )
  }
  const now = new Date()
  if (found.length) {
    await col.bulkWrite(
      found.map(id => ({
        updateOne: {
          filter: { folder_id: folder._id, kind: 'user', user_id: id, via: 'invite' },
          update: {
            $set: { role },
            $setOnInsert: { granted_by: oid(userId), created_at: now },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    )
  }
  return { added: found.length, notFound }
}

export async function setRole(userId, folderId, personId, role) {
  const folder = await ownFolder(userId, folderId)
  cleanRole(role)
  const { matchedCount } = await (await grants()).updateOne(
    { folder_id: folder._id, kind: 'user', user_id: oid(personId), via: 'invite' },
    { $set: { role } }
  )
  if (!matchedCount) throw new ShareRuleError('not_found', 'Not shared with them')
}

export async function removePerson(userId, folderId, personId) {
  const folder = await ownFolder(userId, folderId)
  await (await grants()).deleteMany({
    folder_id: folder._id,
    kind: 'user',
    user_id: oid(personId),
  })
}

/**
 * The folder's link: on with a role (the same link when only the role
 * changes), or off (null), which also takes back what it gave.
 */
export async function setLink(userId, folderId, role) {
  await ensureIndexes()
  const folder = await ownFolder(userId, folderId)
  const col = await grants()
  if (role === null) {
    await col.deleteMany({
      folder_id: folder._id,
      $or: [{ kind: 'link' }, { kind: 'user', via: 'link' }],
    })
    return null
  }
  cleanRole(role)
  await col.updateOne(
    { folder_id: folder._id, kind: 'link' },
    {
      $set: { role },
      $setOnInsert: {
        token: crypto.randomBytes(18).toString('base64url'),
        granted_by: oid(userId),
        created_at: new Date(),
      },
    },
    { upsert: true }
  )
  // Those who joined through it get the link's role
  await col.updateMany(
    { folder_id: folder._id, kind: 'user', via: 'link' },
    { $set: { role } }
  )
  const link = await col.findOne({ folder_id: folder._id, kind: 'link' })
  return { role: link.role, url: linkUrl(link.token), path: linkPath(link.token) }
}

// ---------- opening a link ----------

/** The folder a link opens, or null */
export async function linkFolder(token) {
  if (typeof token !== 'string' || !LINK_TOKEN.test(token)) return null
  await ensureIndexes()
  const link = await (await grants()).findOne({ kind: 'link', token })
  if (!link) return null
  const folder = await (await folders()).findOne({ _id: link.folder_id })
  return folder ? { link, folder } : null
}

/** A signed-in user opened a folder's link: it joins their dashboard */
export async function joinThroughLink(userId, token) {
  const found = await linkFolder(token)
  if (!found) return null
  const { link, folder } = found
  if (str(folder.owner_id) !== str(userId)) {
    await (await grants()).updateOne(
      { folder_id: folder._id, kind: 'user', user_id: oid(userId), via: 'link' },
      {
        $set: { role: link.role },
        $setOnInsert: { granted_by: link.granted_by, created_at: new Date() },
      },
      { upsert: true }
    )
  }
  return str(folder._id)
}

/**
 * For a visitor without an account: the shared folder's tree and the
 * projects living in it, by name.
 */
export async function linkTree(token) {
  const found = await linkFolder(token)
  if (!found) return null
  const { link, folder } = found
  const all = await (await folders())
    .find({ owner_id: folder.owner_id }, { projection: { name: 1, parent_id: 1 } })
    .toArray()
  const parents = parentMap(all)
  const ids = subtreeOf(parents, str(folder._id))
  const inTree = all.filter(f => ids.has(str(f._id)))
  const homes = await (await items())
    .find(
      { folder_id: { $in: inTree.map(f => f._id) }, kind: 'home' },
      { projection: { folder_id: 1, project_id: 1 } }
    )
    .toArray()
  const projects = homes.length
    ? await db.projects
        .find(
          {
            _id: { $in: homes.map(h => h.project_id) },
            owner_ref: folder.owner_id,
          },
          { projection: { name: 1, lastUpdated: 1 } }
        )
        .toArray()
    : []
  const projectById = new Map(projects.map(p => [str(p._id), p]))
  const byFolder = id =>
    homes
      .filter(h => str(h.folder_id) === id)
      .map(h => projectById.get(str(h.project_id)))
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name))
  const node = id => ({
    id,
    name: all.find(f => str(f._id) === id)?.name ?? '',
    projects: byFolder(id).map(p => ({ id: str(p._id), name: p.name })),
    folders: inTree
      .filter(f => parents.get(str(f._id)) === id)
      .map(f => node(str(f._id)))
      .sort((a, b) => a.name.localeCompare(b.name)),
  })
  return { role: link.role, tree: node(str(folder._id)) }
}

/** Is the project in the tree a link shares? */
export async function linkReaches(token, projectId) {
  const found = await linkFolder(token)
  if (!found) return false
  const chain = await projectChain(projectId)
  return Boolean(chain?.some(id => id.equals(found.folder._id)))
}

// ---------- tidying ----------

/** A folder was deleted: its grants go */
export async function forgetFolder(folderId) {
  await (await grants()).deleteMany({ folder_id: folderId })
}

export default {
  privilegeThroughFolders,
  sharedWith,
  projectsSharedWith,
  markSharedOut,
  leave,
  sharingOf,
  addPeople,
  setRole,
  removePerson,
  setLink,
  linkFolder,
  joinThroughLink,
  linkTree,
  linkReaches,
  forgetFolder,
}
