/**
 * Folder sharing in the database (the rules: share-rules.mjs).
 *
 * - sumitexFolderGrants
 *   - a person: { folder_id, kind: 'user', user_id, role, permissions?,
 *     via: 'invite'|'link', granted_by, created_at, seen? }; at most one
 *     per folder, person and way (invited, or opened the link). An invited
 *     person's starts with seen: false, until they open the folder
 *   - the link: { folder_id, kind: 'link', role, permissions?, token,
 *     granted_by, created_at }; at most one per folder
 *   - someone removed while the link was on: { folder_id, kind: 'blocked',
 *     user_id, created_at }; the link doesn't let their account back in
 *
 * Its editors may add projects and folders, unless the folder says
 * `editors_add: false` (sumitexFolders).
 *
 * A folder's owner shares it, and those given the 'share' permission, within
 * what they may do themselves. Turning the link off takes away what it
 * gave: the people who joined through it lose that access. Editors open at
 * the time follow every change (live-access.mjs).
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
  cleanAccess,
  cleanEmails,
  permissionsOf,
  permissionsOnChain,
  privilegeOf,
  sharedView,
  mayAdd,
  livingIn,
  chainOf,
  roleOnChain,
} from './share-rules.mjs'
import { withLiveAccess } from './live-access.mjs'
import { forgetUndo, recall, remember } from './share-undo.mjs'
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  holds,
} from '../../../../../app/src/Features/Authorization/ProjectPermissions.mjs'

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

/**
 * A folder someone may share: theirs, or one shared with them with the
 * 'share' permission; with what they may do there, at most to be given on.
 * (sees: how many folders of the chain they can see, the folder included)
 */
async function sharedBy(userId, folderId) {
  const folder = await (await folders()).findOne({ _id: oid(folderId) })
  if (!folder) throw new ShareRuleError('not_found', 'Folder not found')
  if (str(folder.owner_id) === str(userId)) {
    return { folder, isOwner: true, mine: PERMISSIONS, sees: Infinity }
  }
  const { chain } = await chainFrom(folder._id)
  const theirs = await grantsOf([userId], chain)
  const mine = permissionsOnChain(chain, theirs)
  if (!mine) throw new ShareRuleError('not_found', 'Folder not found')
  if (!mine.includes('share')) {
    throw new ShareRuleError('forbidden', 'You can’t share this folder')
  }
  const sees =
    chain.findLastIndex(id => theirs.some(g => id.equals(g.folder_id))) + 1
  return { folder, isOwner: false, mine, sees }
}

/** What they give may not be more than they have */
function within(mine, access) {
  if (!holds(mine, permissionsOf(access))) {
    throw new ShareRuleError(
      'forbidden',
      'You can only give permissions you have yourself'
    )
  }
}

/** Nor may they change someone who has more than they do */
async function mayChange({ folder, isOwner, mine }, userId, personIds) {
  if (isOwner || !personIds.length) return
  if (personIds.some(id => str(id) === str(userId))) {
    throw new ShareRuleError('forbidden', 'You can’t change your own access')
  }
  const theirs = await grantsOf(personIds, [folder._id])
  if (!theirs.every(grant => holds(mine, permissionsOf(grant)))) {
    throw new ShareRuleError(
      'forbidden',
      'Only the folder’s owner can change someone with more permissions than you'
    )
  }
}

/** How a grant's access is written: a role alone clears single permissions */
const writeAccess = ({ role, permissions }) =>
  permissions
    ? { $set: { role, permissions } }
    : { $set: { role }, $unset: { permissions: 1 } }

/** A link is for anyone: it never lets them share the folder on */
function linkAccess(input) {
  const access = cleanAccess(input)
  return access.permissions
    ? cleanAccess({ permissions: access.permissions.filter(p => p !== 'share') })
    : access
}

/**
 * A folder and those above it, nearest first (one owner's only): their ids,
 * and the folders themselves
 */
async function chainFrom(folderId) {
  const col = await folders()
  const chain = []
  const docs = []
  let at = folderId
  let owner = null
  while (at && chain.length <= MAX_FOLDER_DEPTH) {
    const folder = await col.findOne(
      { _id: at },
      { projection: { owner_id: 1, parent_id: 1, editors_add: 1 } }
    )
    if (!folder) break
    owner ??= str(folder.owner_id)
    if (str(folder.owner_id) !== owner) break
    if (chain.some(id => id.equals(folder._id))) break
    chain.push(folder._id)
    docs.push(folder)
    at = folder.parent_id
  }
  return { chain, owner, docs }
}

/** The grants of one or more people on some folders */
async function grantsOf(userIds, folderIds) {
  if (!userIds.length || !folderIds.length) return []
  return await (await grants())
    .find(
      {
        kind: 'user',
        user_id: { $in: userIds.map(id => new ObjectId(String(id))) },
        folder_id: { $in: folderIds },
      },
      { projection: { folder_id: 1, user_id: 1, role: 1, permissions: 1 } }
    )
    .toArray()
}

/** May they add projects and folders to this folder of someone else's? */
export async function mayAddTo(userId, folderId) {
  if (!ID.test(String(userId)) || !ID.test(String(folderId))) return false
  const { chain, docs } = await chainFrom(new ObjectId(String(folderId)))
  return mayAdd(docs, await grantsOf([userId], chain))
}

/** Someone's role on a folder: 'owner', the nearest role, or null */
export async function roleOn(userId, folderId) {
  if (!ID.test(String(userId)) || !ID.test(String(folderId))) return null
  const { chain, owner } = await chainFrom(new ObjectId(String(folderId)))
  if (!chain.length) return null
  if (owner === str(userId)) return 'owner'
  return roleOnChain(chain, await grantsOf([userId], chain))
}

/** Is a folder shared, itself or through one above it? */
export async function sharesReaching(folderId) {
  const { chain } = await chainFrom(new ObjectId(String(folderId)))
  const grant = await (await grants()).findOne(
    { folder_id: { $in: chain }, kind: { $in: ['user', 'link'] } },
    { projection: { _id: 1 } }
  )
  return Boolean(grant)
}

/**
 * Of the projects placed in some folders ('home' items), those that really
 * live there (share-rules.mjs, livingIn), each with its project's owner.
 * @param {object[]} homes
 * @param {object[]} trees every folder of the owners involved
 */
export async function livingHomes(homes, trees) {
  if (!homes.length) return []
  const projects = await db.projects
    .find(
      { _id: { $in: homes.map(home => home.project_id) } },
      { projection: { owner_ref: 1 } }
    )
    .toArray()
  const ownerOf = new Map(projects.map(p => [str(p._id), str(p.owner_ref)]))
  const withOwner = homes.map(home => ({
    ...home,
    owner_id: ownerOf.get(str(home.project_id)) ?? null,
  }))
  const folderOwner = new Map(trees.map(f => [str(f._id), str(f.owner_id)]))
  const guests = new Set(
    withOwner
      .filter(h => h.owner_id && h.owner_id !== folderOwner.get(str(h.folder_id)))
      .map(h => h.owner_id)
  )
  return livingIn(
    withOwner,
    trees,
    await grantsOf([...guests], trees.map(f => f._id))
  )
}

/**
 * Where a project lives, and the folders above, when it is shared through
 * them (see livingIn), with the owners of both.
 */
async function projectHome(projectId) {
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
  if (!doc) return null
  const projectOwner = str(doc.owner_ref)
  if (
    projectOwner !== owner &&
    !roleOnChain(chain, await grantsOf([projectOwner], chain))
  ) {
    return null
  }
  return { chain, folderOwner: owner, projectOwner }
}

async function projectChain(projectId) {
  return (await projectHome(projectId))?.chain ?? null
}

/** Is it living in a folder of theirs, put there by someone else? */
async function livesWith(userId, projectId) {
  if (!ID.test(String(projectId))) return false
  // Most projects are in no folder, or in their owner's: two cheap looks
  const home = await (await items()).findOne(
    { project_id: new ObjectId(String(projectId)), kind: 'home' },
    { projection: { folder_id: 1 } }
  )
  if (!home) return false
  const folder = await (await folders()).findOne(
    { _id: home.folder_id, owner_id: new ObjectId(String(userId)) },
    { projection: { _id: 1 } }
  )
  return Boolean(folder && (await projectHome(projectId)))
}

/** Overleaf's privilege level through shared folders, or null */
export async function privilegeThroughFolders(userId, projectId, token) {
  return privilegeOf(await permissionsThroughFolders(userId, projectId, token))
}

/**
 * What shared folders let someone do in a project, or null: for a signed-in
 * user, their grants (and in their own folders, the projects others added,
 * as an editor); for anyone else, the folder link's token they came with.
 * @returns {Promise<string[]|null>}
 */
export async function permissionsThroughFolders(userId, projectId, token) {
  await ensureIndexes()
  const col = await grants()
  let candidates
  if (userId) {
    if (!ID.test(String(userId))) return null
    if (await livesWith(userId, projectId)) return ROLE_PERMISSIONS.editor
    // Most people have no grant at all: one cheap look, and done
    candidates = await col
      .find(
        { kind: 'user', user_id: new ObjectId(String(userId)) },
        { projection: { folder_id: 1, role: 1, permissions: 1 } }
      )
      .toArray()
  } else if (typeof token === 'string' && LINK_TOKEN.test(token)) {
    candidates = await col
      .find(
        { kind: 'link', token },
        { projection: { folder_id: 1, role: 1, permissions: 1 } }
      )
      .toArray()
  } else {
    return null
  }
  if (!candidates.length) return null

  const home = await projectHome(projectId)
  if (!home) return null
  const gives = permissionsOnChain(home.chain, candidates)
  if (!gives) return null
  if (!userId) {
    // As Overleaf's own links: editing without an account only when allowed;
    // suggesting, adding and sharing take one
    const kept =
      Settings.allowAnonymousReadAndWriteSharing && gives.includes('edit')
        ? ['edit', 'review', 'upload', 'delete', 'organize', 'download']
        : ['download']
    return gives.filter(item => kept.includes(item))
  }
  // What someone else put in the folder isn't its owner's to let others share
  return home.projectOwner === home.folderOwner
    ? gives
    : gives.filter(item => item !== 'share')
}

/**
 * The folder links a project can be opened with, as one text to compare
 * (which links, and the role each gives), or false when there are none.
 */
export async function linksReaching(projectId) {
  const chain = await projectChain(projectId)
  if (!chain) return false
  const links = await (await grants())
    .find(
      { kind: 'link', folder_id: { $in: chain } },
      { projection: { token: 1, role: 1, permissions: 1 } }
    )
    .toArray()
  return (
    links
      .map(link => `${link.token}:${permissionsOf(link).join('+')}`)
      .sort()
      .join(' ') || false
  )
}

// ---------- what others see ----------

/** The folders shared with a user, and the projects in them */
export async function sharedWith(userId) {
  await ensureIndexes()
  if (!ID.test(String(userId))) return { folders: [], projects: new Map() }
  const mine = await (await grants())
    .find(
      { kind: 'user', user_id: new ObjectId(String(userId)) },
      { projection: { folder_id: 1, role: 1, permissions: 1, seen: 1 } }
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
  const view = sharedView({
    userId,
    grants: mine,
    folders: all,
    homes: await livingHomes(homes, all),
  })
  // Whether a link shares it too, for who adds a project to know (their
  // folder's link, or one above)
  const linked = new Set(
    (
      await (await grants()).distinct('folder_id', {
        kind: 'link',
        folder_id: { $in: all.map(folder => folder._id) },
      })
    ).map(str)
  )
  const parents = parentMap(all)
  // Who shared it: the owner's name on each folder
  const people = await UserGetter.promises.getUsers(
    { _id: { $in: owners.map(id => new ObjectId(id)) } },
    { email: 1, first_name: 1, last_name: 1 }
  )
  const names = new Map(people.map(user => [str(user._id), displayName(user)]))
  for (const folder of view.folders) {
    folder.shared.owner = names.get(folder.user_id) ?? null
    if (chainOf(parents, folder._id).some(id => linked.has(id))) {
      folder.shared.link = true
    }
  }
  return view
}

/**
 * The projects shared with a user through folders, for the dashboard, in
 * findAllUsersProjects' shape: in the folders shared with them, and those
 * others put in their own folders.
 */
export async function projectsSharedWith(userId, fields) {
  const { projects } = await sharedWith(userId)
  for (const home of await guestHomes(userId)) {
    projects.set(str(home.project_id), {
      permissions: ROLE_PERMISSIONS.editor,
      ownerId: str(home.owner_id),
    })
  }
  const result = { readAndWrite: [], review: [], readOnly: [], permissions: projects }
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
    result[privilegeOf(shared.permissions)].push(doc)
  }
  return result
}

/** What others put in a user's own folders */
async function guestHomes(userId) {
  if (!ID.test(String(userId))) return []
  const own = await (await folders())
    .find({ owner_id: new ObjectId(String(userId)) })
    .toArray()
  if (!own.length) return []
  const homes = await (await items())
    .find(
      {
        folder_id: { $in: own.map(folder => folder._id) },
        kind: 'home',
        user_id: { $ne: new ObjectId(String(userId)) }, // put there by others
      },
      { projection: { folder_id: 1, project_id: 1 } }
    )
    .toArray()
  return (await livingHomes(homes, own)).filter(
    home => home.owner_id !== str(userId)
  )
}

/**
 * Your folders, each marked `shared_out` when it is shared, with who by
 * (`shared_to`), so that moving something can say who gains or loses it.
 */
export async function markSharedOut(own) {
  if (!own.length) return own
  await ensureIndexes()
  const list = await (await grants())
    .find(
      {
        folder_id: { $in: own.map(folder => new ObjectId(String(folder._id))) },
        kind: { $in: ['link', 'user'] },
      },
      { projection: { folder_id: 1, kind: 1, user_id: 1, role: 1, via: 1 } }
    )
    .toArray()
  if (!list.length) return own
  const names = await namesOf(list.map(grant => grant.user_id).filter(Boolean))
  const byFolder = new Map()
  for (const grant of list) {
    const id = str(grant.folder_id)
    if (!byFolder.has(id)) {
      byFolder.set(id, { people: new Map(), link: null, invited: new Set() })
    }
    const to = byFolder.get(id)
    if (grant.kind === 'link') {
      to.link = grant.role
      continue
    }
    const person = str(grant.user_id)
    if (!names.has(person)) continue // their account is gone
    if (grant.via === 'invite') to.invited.add(person)
    to.people.set(person, {
      id: person,
      name: names.get(person),
      role: betterRole(to.people.get(person)?.role, grant.role),
    })
  }
  return own.map(folder => {
    const to = byFolder.get(str(folder._id))
    if (!to || (!to.link && !to.people.size)) return folder
    return {
      ...folder,
      shared_out: true,
      shared_to: {
        people: [...to.people.values()],
        link: to.link,
        // who would lose it with the link
        joined: [...to.people.keys()].filter(id => !to.invited.has(id)).length,
      },
    }
  })
}

/** user id → the name shown for them */
async function namesOf(userIds) {
  if (!userIds.length) return new Map()
  const users = await UserGetter.promises.getUsers(
    { _id: { $in: [...new Set(userIds.map(String))].map(id => new ObjectId(id)) } },
    { email: 1, first_name: 1, last_name: 1 }
  )
  return new Map(users.map(user => [str(user._id), displayName(user)]))
}

/** Take a folder shared with you off your dashboard */
export async function leave(userId, folderId) {
  const filter = { folder_id: oid(folderId), kind: 'user', user_id: oid(userId) }
  const folder = await (await folders()).findOne({ _id: oid(folderId) })
  // (ownerId: their projects leave the folder too, for the others in it)
  await withLiveAccess({ userId, ownerId: userId }, async () => {
    await (await grants()).deleteMany(filter)
    if (folder) await dropLeftBehind(folder.owner_id)
  })
}

/**
 * After people lost folders of an owner's: the projects they had put there
 * leave them, so nothing comes back shared if they are invited again.
 * Returns what was dropped, for "Undo".
 */
async function dropLeftBehind(ownerId) {
  const all = await (await folders()).find({ owner_id: ownerId }).toArray()
  const homes = await (await items())
    .find({ folder_id: { $in: all.map(folder => folder._id) }, kind: 'home' })
    .toArray()
  const living = new Set((await livingHomes(homes, all)).map(h => str(h._id)))
  const left = homes.filter(home => !living.has(str(home._id)))
  if (left.length) {
    await (await items()).deleteMany({ _id: { $in: left.map(h => h._id) } })
  }
  return left
}

/** Let the people who can edit a folder add to it, or not */
export async function setEditorsAdd(userId, folderId, on) {
  const folder = await ownFolder(userId, folderId)
  await (await folders()).updateOne(
    { _id: folder._id },
    on ? { $unset: { editors_add: 1 } } : { $set: { editors_add: false } }
  )
}

/** The user opened a folder shared with them: it is no longer new */
export async function markSeen(userId, folderId) {
  await (await grants()).updateMany(
    { folder_id: oid(folderId), kind: 'user', user_id: oid(userId), seen: false },
    { $unset: { seen: 1 } }
  )
}

// ---------- the owner's side ----------

const linkPath = token => `/sumitex/shared/${encodeURIComponent(token)}`
// The site's address as configured; the dialog uses the one in the browser
const linkUrl = token => `${Settings.siteUrl ?? ''}${linkPath(token)}`

const displayName = user =>
  [user.first_name, user.last_name].filter(Boolean).join(' ').trim() ||
  user.email

/**
 * A folder's sharing, for its owner or someone who may share it (`mine`:
 * what they may do there): the people invited, the link, who
 * joined through it, and what in it is not shared (shortcuts to others'
 * projects), with the folders above that share it already.
 */
export async function sharingOf(userId, folderId) {
  await ensureIndexes()
  const by = await sharedBy(userId, folderId)
  const { folder, isOwner } = by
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
  const invitedIds = new Set(invited.map(g => str(g.user_id)))
  // Those who opened the link signed in (the invited are listed already)
  const joined = here.filter(
    g => g.kind === 'user' && g.via === 'link' && !invitedIds.has(str(g.user_id))
  )
  const link = here.find(g => g.kind === 'link')
  const users =
    invited.length || joined.length
      ? await UserGetter.promises.getUsers(
          { _id: { $in: [...invited, ...joined].map(g => g.user_id) } },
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

  const persons = list =>
    list
      .map(grant => {
        const user = byUser.get(str(grant.user_id))
        return user
          ? {
              user_id: str(grant.user_id),
              email: user.email,
              name: displayName(user),
              role: grant.role,
              permissions: permissionsOf(grant),
            }
          : null
      })
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name))

  // Someone who shares it for the owner sees no folder above theirs by name,
  // nor the shortcuts, which only the owner has
  const known = new Set(above.slice(0, by.sees - 1))
  const [owner] = await UserGetter.promises.getUsers(
    { _id: { $in: [folder.owner_id] } },
    { email: 1, first_name: 1, last_name: 1 }
  )
  return {
    folder: { _id: str(folder._id), name: folder.name },
    mine: by.mine,
    isOwner,
    owner: owner ? { email: owner.email, name: displayName(owner) } : null,
    editorsAdd: folder.editors_add !== false,
    people: persons(invited),
    link: link
      ? {
          role: link.role,
          permissions: permissionsOf(link),
          url: linkUrl(link.token),
          path: linkPath(link.token),
          people: persons(joined),
        }
      : null,
    above: {
      people: new Set(inherited.map(g => str(g.user_id))).size,
      link: Boolean(linkAbove),
      // off on a folder above: off here too
      editorsAdd: (await chainFrom(folder._id)).docs
        .slice(1)
        .every(above => above.editors_add !== false),
      folders: [...new Set(list.filter(g => !g.folder_id.equals(folder._id)).map(g => str(g.folder_id)))]
        .filter(id => isOwner || known.has(id))
        .map(id => names.get(id))
        .filter(Boolean),
    },
    notShared: (isOwner ? shortcuts : [])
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
export async function addPeople(userId, folderId, emails, input) {
  await ensureIndexes()
  const by = await sharedBy(userId, folderId)
  const { folder } = by
  const clean = cleanEmails(emails)
  const access = cleanAccess(input)
  within(by.mine, access)
  const found = []
  const notFound = []
  for (const email of clean) {
    const user = await UserGetter.promises.getUserByAnyEmail(email, { _id: 1 })
    if (!user) notFound.push(email)
    else if (str(user._id) === str(folder.owner_id)) continue
    else if (str(user._id) === str(userId)) continue
    else found.push(user._id)
  }
  await mayChange(by, userId, found)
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
    await withLiveAccess({ ownerId: folder.owner_id }, async () => {
      await col.bulkWrite(
        found.map(id => ({
          updateOne: {
            filter: { folder_id: folder._id, kind: 'user', user_id: id, via: 'invite' },
            update: {
              ...writeAccess(access),
              $setOnInsert: { granted_by: oid(userId), created_at: now, seen: false },
            },
            upsert: true,
          },
        })),
        { ordered: false }
      )
      // Wanted back: the link works for them again too
      await col.deleteMany({
        folder_id: folder._id,
        kind: 'blocked',
        user_id: { $in: found },
      })
    })
  }
  return { added: found.length, notFound }
}

/** Give someone invited another role, or single permissions */
export async function setAccess(userId, folderId, personId, input) {
  const by = await sharedBy(userId, folderId)
  const { folder } = by
  const access = cleanAccess(input)
  within(by.mine, access)
  await mayChange(by, userId, [oid(personId)])
  const filter = {
    folder_id: folder._id,
    kind: 'user',
    user_id: oid(personId),
    via: 'invite',
  }
  const { matchedCount } = await withLiveAccess(
    { ownerId: folder.owner_id },
    async () => (await grants()).updateOne(filter, writeAccess(access))
  )
  if (!matchedCount) throw new ShareRuleError('not_found', 'Not shared with them')
}

/**
 * Take someone's access away, however they got it. While the folder's link
 * is on, it stops working for their account too, or it would let them
 * straight back in. ("Undo": restoreAccess)
 */
export async function removePerson(userId, folderId, personId) {
  const by = await sharedBy(userId, folderId)
  const { folder } = by
  const person = oid(personId)
  await mayChange(by, userId, [person])
  const col = await grants()
  await withLiveAccess({ ownerId: folder.owner_id }, async () => {
    if (await col.findOne({ folder_id: folder._id, kind: 'link' })) {
      await col.updateOne(
        { folder_id: folder._id, kind: 'blocked', user_id: person },
        { $setOnInsert: { created_at: new Date() } },
        { upsert: true }
      )
    }
    const theirs = { folder_id: folder._id, kind: 'user', user_id: person }
    const had = await col.find(theirs).toArray()
    await col.deleteMany(theirs)
    const homes = await dropLeftBehind(folder.owner_id)
    if (had.length) {
      await remember(folder._id, person, userId, { grants: had, homes })
    }
  })
}

/**
 * "Undo" for the hour after taking someone's access away, or turning the
 * link off (`what`: their id, or 'link'): the same access, the same link,
 * and the projects they had put there. As much as whoever undoes it may give.
 */
export async function restoreAccess(userId, folderId, what) {
  const by = await sharedBy(userId, folderId)
  const { folder } = by
  const isLink = what === 'link'
  const was = await recall(folder._id, isLink ? what : oid(what), userId)
  if (!was) throw new ShareRuleError('not_found', 'It is too late to undo that')
  const col = await grants()
  const link = await col.findOne({ folder_id: folder._id, kind: 'link' })
  let back = was.grants
  if (isLink) {
    if (link) throw new ShareRuleError('invalid', 'The link is on again already')
  } else {
    const theirs = { folder_id: folder._id, kind: 'user', user_id: oid(what) }
    if (await col.findOne(theirs)) {
      throw new ShareRuleError('invalid', 'They have access again already')
    }
    // What they had through the link is what the link gives now, if it's on
    back = back
      .filter(grant => grant.via !== 'link' || link)
      .map(grant => {
        if (grant.via !== 'link') return grant
        const { permissions, ...rest } = grant
        return {
          ...rest,
          role: link.role,
          ...(link.permissions ? { permissions: link.permissions } : {}),
        }
      })
    if (!back.length) {
      throw new ShareRuleError('not_found', 'The link they came with is off')
    }
  }
  for (const grant of back) {
    if (grant.kind !== 'blocked') within(by.mine, grant)
  }
  await withLiveAccess({ ownerId: folder.owner_id }, async () => {
    if (!isLink) {
      await col.deleteMany({
        folder_id: folder._id,
        kind: 'blocked',
        user_id: oid(what),
      })
    }
    await col.insertMany(back)
    await bringHome(was.homes ?? [])
  })
  await forgetUndo(folder._id, isLink ? what : oid(what))
}

/** Projects back in the folders they were in, unless they moved since */
async function bringHome(homes) {
  if (!homes.length) return
  const col = await items()
  const [placed, there] = await Promise.all([
    col
      .find({ kind: 'home', project_id: { $in: homes.map(h => h.project_id) } })
      .toArray(),
    (await folders())
      .find(
        { _id: { $in: homes.map(h => h.folder_id) } },
        { projection: { _id: 1 } }
      )
      .toArray(),
  ])
  const taken = new Set(placed.map(home => str(home.project_id)))
  const exists = new Set(there.map(folder => str(folder._id)))
  const back = homes.filter(
    home => !taken.has(str(home.project_id)) && exists.has(str(home.folder_id))
  )
  if (back.length) await col.insertMany(back)
}

/**
 * The folder's link: on with a role or permissions (the same link when only
 * those change), or off (null), which also takes back what it gave.
 */
export async function setLink(userId, folderId, input) {
  await ensureIndexes()
  const by = await sharedBy(userId, folderId)
  const { folder } = by
  const access = input === null ? null : linkAccess(input)
  if (access) within(by.mine, access)
  const now = await (await grants()).findOne({ folder_id: folder._id, kind: 'link' })
  if (now && !holds(by.mine, permissionsOf(now))) {
    throw new ShareRuleError(
      'forbidden',
      'Only the folder’s owner can change this link: it gives more than you have'
    )
  }
  return await withLiveAccess({ ownerId: folder.owner_id }, () =>
    changeLink(userId, folder, access)
  )
}

async function changeLink(userId, folder, access) {
  const col = await grants()
  if (access === null) {
    // The next link is a new one: it starts with nobody blocked
    const its = {
      folder_id: folder._id,
      $or: [{ kind: { $in: ['link', 'blocked'] } }, { kind: 'user', via: 'link' }],
    }
    const had = await col.find(its).toArray()
    await col.deleteMany(its)
    const homes = await dropLeftBehind(folder.owner_id)
    if (had.some(grant => grant.kind === 'link')) {
      await remember(folder._id, 'link', userId, { grants: had, homes })
    }
    return null
  }
  await col.updateOne(
    { folder_id: folder._id, kind: 'link' },
    {
      ...writeAccess(access),
      $setOnInsert: {
        token: crypto.randomBytes(18).toString('base64url'),
        granted_by: oid(userId),
        created_at: new Date(),
      },
    },
    { upsert: true }
  )
  // Those who joined through it get what the link gives
  await col.updateMany(
    { folder_id: folder._id, kind: 'user', via: 'link' },
    writeAccess(access)
  )
  const link = await col.findOne({ folder_id: folder._id, kind: 'link' })
  return {
    role: link.role,
    permissions: permissionsOf(link),
    url: linkUrl(link.token),
    path: linkPath(link.token),
  }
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

/**
 * A signed-in user opened a folder's link: it joins their dashboard. Null
 * when there is no such link, or its owner removed them from the folder.
 */
export async function joinThroughLink(userId, token) {
  const found = await linkFolder(token)
  if (!found) return null
  const { link, folder } = found
  if (str(folder.owner_id) !== str(userId)) {
    const blocked = await (await grants()).findOne({
      folder_id: folder._id,
      kind: 'blocked',
      user_id: oid(userId),
    })
    if (blocked) return null
    await (await grants()).updateOne(
      { folder_id: folder._id, kind: 'user', user_id: oid(userId), via: 'link' },
      {
        ...writeAccess(link),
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
  const living = await livingHomes(
    homes,
    all.map(f => ({ ...f, owner_id: folder.owner_id }))
  )
  const projects = living.length
    ? await db.projects
        .find(
          { _id: { $in: living.map(h => h.project_id) } },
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

/**
 * An account was deleted: what was shared with it goes. Where it was blocked
 * it stays so, as it can be restored, until it is purged (`blocks`).
 */
export async function forgetUser(userId, { blocks = false } = {}) {
  await (await grants()).deleteMany({
    user_id: oid(userId),
    kind: { $in: blocks ? ['user', 'blocked'] : ['user'] },
  })
}

export default {
  mayAddTo,
  roleOn,
  livingHomes,
  setEditorsAdd,
  privilegeThroughFolders,
  permissionsThroughFolders,
  sharedWith,
  projectsSharedWith,
  markSharedOut,
  linksReaching,
  leave,
  markSeen,
  sharingOf,
  addPeople,
  setAccess,
  removePerson,
  restoreAccess,
  setLink,
  linkFolder,
  joinThroughLink,
  linkTree,
  linkReaches,
  forgetFolder,
  forgetUser,
}
