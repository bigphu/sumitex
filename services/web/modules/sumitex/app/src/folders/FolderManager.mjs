/**
 * Dashboard folders in the database (the model: folder-rules.mjs).
 *
 * - sumitexFolders      { _id, owner_id, name, color?, parent_id, created_at,
 *                         updated_at, created_by? (an editor it is shared
 *                         with made it), editors_add? (false: only its
 *                         owner adds to it) }
 * - sumitexFolderItems  { _id, folder_id, project_id, kind: 'home'|'shortcut',
 *                         user_id (who put it there), created_at }
 * - sumitexDeletedFolders  what a deleted folder was, for an hour: "Undo"
 *                         (a deleted account's: deleted-accounts.mjs)
 *
 * A project has at most one 'home' item (a unique index makes sure), and a
 * folder at most one item per project.
 */
import {
  db,
  getCollectionInternal,
  ObjectId,
} from '../../../../../app/src/infrastructure/mongodb.mjs'
import AuthorizationManager from '../../../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import PrivilegeLevels from '../../../../../app/src/Features/Authorization/PrivilegeLevels.mjs'
import {
  FolderRuleError,
  MAX_FOLDERS_PER_USER,
  canAddTo,
  checkParent,
  cleanColor,
  cleanName,
  dashboardView,
  parentMap,
  placement,
  removal,
} from './folder-rules.mjs'
import { STARS, forgetFolder } from '../drive/DriveManager.mjs'
import {
  GRANTS,
  forgetFolder as forgetFolderGrants,
  livingHomes,
  mayAddTo,
  roleOn,
  sharedWith,
} from '../sharing/ShareManager.mjs'
import { recheckProject, withLiveAccess } from '../sharing/live-access.mjs'
import logger from '@overleaf/logger'
import {
  FOLDERS,
  FOLDER_INDEXES,
  ITEMS,
  ITEM_INDEXES,
  TAGS_DONE,
  migrateFoldersFromTags,
} from './migrate-from-tags.mjs'

const ID = /^[0-9a-f]{24}$/
const MAX_PROJECTS_PER_CALL = 1000
const DELETED = 'sumitexDeletedFolders'
const UNDO_SECONDS = 60 * 60

export { FOLDERS, ITEMS }

export const folders = () => getCollectionInternal(FOLDERS)
export const items = () => getCollectionInternal(ITEMS)
export const deletedFolders = () => getCollectionInternal(DELETED)

/** An ObjectId from a string, or a 'not_found' error */
function oid(id) {
  const value = String(id ?? '')
  if (!ID.test(value)) throw new FolderRuleError('not_found', 'Not found')
  return new ObjectId(value)
}

let indexed
/** The indexes, made once per process (and by the migration) */
export function ensureIndexes() {
  indexed ??= (async () => {
    await (await folders()).createIndexes(FOLDER_INDEXES)
    await (await items()).createIndexes(ITEM_INDEXES)
    await (await deletedFolders()).createIndexes([
      { key: { deleted_at: 1 }, name: 'undo', expireAfterSeconds: UNDO_SECONDS },
    ])
  })().catch(err => {
    indexed = undefined
    throw err
  })
  return indexed
}

/** A user's own folders */
async function foldersOf(userId) {
  return (await folders())
    .find({ owner_id: oid(userId) })
    .sort({ _id: 1 })
    .toArray()
}

/** One of the user's own folders, or an error */
export async function editableFolder(userId, folderId) {
  const folder = await (await folders()).findOne({ _id: oid(folderId) })
  if (!folder || !canAddTo(userId, folder)) {
    throw new FolderRuleError('not_found', 'Folder not found')
  }
  return folder
}

/**
 * A folder the user can put things in: their own, or one shared with them
 * to edit, unless its owner keeps that to themselves
 */
async function openToAdd(userId, folderId) {
  const folder = await (await folders()).findOne({ _id: oid(folderId) })
  if (folder && canAddTo(userId, folder)) return folder
  if (!folder || !(await roleOn(userId, folderId))) {
    throw new FolderRuleError('not_found', 'Folder not found')
  }
  if (!(await mayAddTo(userId, folderId))) {
    throw new FolderRuleError('forbidden', 'You can’t add to this folder')
  }
  return folder
}

/** A folder of the user's, or one they made in a folder shared with them */
async function ownOrMade(userId, folderId) {
  const folder = await (await folders()).findOne({ _id: oid(folderId) })
  if (folder && canAddTo(userId, folder)) return folder
  if (
    !folder ||
    String(folder.created_by) !== String(userId) ||
    !(await mayAddTo(userId, folderId))
  ) {
    throw new FolderRuleError('not_found', 'Folder not found')
  }
  return folder
}

/** The dashboard's folders for a user, in the project list's tag shape */
export async function listForUser(userId) {
  await ensureIndexes()
  const mine = await foldersOf(userId)
  const list = mine.length
    ? await (await items())
        .find({ folder_id: { $in: mine.map(folder => folder._id) } })
        .toArray()
    : []
  // What others put in them, while they still have the folder
  const byOthers = list.filter(
    item => item.kind === 'home' && String(item.user_id) !== String(userId)
  )
  if (!byOthers.length) return dashboardView(mine, list)
  const living = new Set(
    (await livingHomes(byOthers, mine)).map(home => String(home._id))
  )
  return dashboardView(
    mine,
    list.filter(item => !byOthers.includes(item) || living.has(String(item._id)))
  )
}

/**
 * Tags made since the migration, as folders: Overleaf still makes tags in a
 * few places (an admin's "transfer projects", core's transfer of every
 * project), and the dashboard shows only folders. Never blocks the page.
 */
export async function convertNewTags(userId) {
  try {
    await migrateFoldersFromTags(getCollectionInternal, {
      ObjectId,
      userId: String(userId),
    })
  } catch (err) {
    logger.warn({ err, userId }, 'could not turn new tags into folders')
  }
}

/**
 * A project's owner changed. It stays where it lives when the new owner has
 * that folder too (it is theirs, or shared with them). Otherwise the old
 * owner (now a collaborator) keeps it in their folder as a shortcut, and
 * the new owner's first shortcut to it, if any, becomes where it lives.
 */
export async function ownerChanged(projectId, previousOwnerId, newOwnerId) {
  await ensureIndexes()
  const project = oid(projectId)
  const col = await items()
  const home = await col.findOne({ project_id: project, kind: 'home' })
  if (home && (await roleOn(newOwnerId, home.folder_id))) {
    await col.updateOne({ _id: home._id }, { $set: { user_id: oid(newOwnerId) } })
    await recheckProject(projectId)
    return
  }
  if (home) {
    if ((await roleOn(previousOwnerId, home.folder_id)) === 'owner') {
      await col.updateOne(
        { _id: home._id },
        { $set: { kind: 'shortcut', user_id: oid(previousOwnerId) } }
      )
    } else {
      // They had put it in someone else's folder: it leaves
      await col.deleteOne({ _id: home._id })
    }
    // Those who had it through that folder no longer do
    await recheckProject(projectId)
  }
  const theirs = (await foldersOf(newOwnerId)).map(folder => folder._id)
  if (theirs.length === 0) return
  const [shortcut] = await col
    .find({ project_id: project, kind: 'shortcut', folder_id: { $in: theirs } })
    .sort({ created_at: 1 })
    .limit(1)
    .toArray()
  if (shortcut) {
    await col.updateOne(
      { _id: shortcut._id },
      { $set: { kind: 'home', user_id: oid(newOwnerId) } }
    )
  }
}

/** The user's folders that hold a project, in the same shape */
export async function foldersForProject(userId, projectId) {
  const all = await listForUser(userId)
  const id = String(projectId)
  return all.filter(folder => folder.project_ids.includes(id))
}

/**
 * Make a folder. In a folder shared with the user (to add to), it belongs to
 * that folder's owner, as the rest of the tree; they can still rename it.
 */
export async function createFolder(userId, { name, color, parentId }) {
  await ensureIndexes()
  const parent = parentId ? await openToAdd(userId, parentId) : null
  const ownerId = parent ? parent.owner_id : oid(userId)
  const byGuest = String(ownerId) !== String(userId)
  const tree = await foldersOf(ownerId)
  if (tree.length >= MAX_FOLDERS_PER_USER) {
    throw new FolderRuleError(
      'invalid',
      byGuest ? 'The folder’s owner has too many folders' : 'You have too many folders'
    )
  }
  checkParent(tree, null, parentId || null)
  const now = new Date()
  const folder = {
    _id: new ObjectId(),
    owner_id: ownerId,
    name: cleanName(name),
    parent_id: parentId ? oid(parentId) : null,
    created_at: now,
    updated_at: now,
  }
  const clean = cleanColor(color)
  if (clean) folder.color = clean
  if (byGuest) folder.created_by = oid(userId)
  await (await folders()).insertOne(folder)
  if (byGuest) {
    // As the dashboard lists it: a folder shared with them
    const view = await sharedWith(userId)
    return view.folders.find(shared => shared._id === String(folder._id))
  }
  return dashboardView([folder], [])[0]
}

export async function editFolder(userId, folderId, { name, color }) {
  const folder = await ownOrMade(userId, folderId)
  const clean = cleanColor(color)
  const update = {
    $set: { name: cleanName(name), updated_at: new Date() },
  }
  if (clean) update.$set.color = clean
  else update.$unset = { color: 1 }
  await (await folders()).updateOne({ _id: folder._id }, update)
}

export async function moveFolder(userId, folderId, parentId) {
  const folder = await editableFolder(userId, folderId)
  if (parentId) {
    const parent = await editableFolder(userId, parentId)
    // Folders move within one owner's tree, until folders can be shared
    if (String(parent.owner_id) !== String(folder.owner_id)) {
      throw new FolderRuleError('invalid', 'Folder not found')
    }
  }
  checkParent(await foldersOf(folder.owner_id), folderId, parentId || null)
  await withLiveAccess({ ownerId: folder.owner_id }, async () => {
    await (await folders()).updateOne(
      { _id: folder._id },
      { $set: { parent_id: parentId ? oid(parentId) : null, updated_at: new Date() } }
    )
  })
}

/**
 * Delete a folder. The folders inside move up a level, its projects go to
 * "not in a folder", and its shortcuts go. No project is deleted. What it
 * was is kept for a while, to put back (restoreFolder).
 *
 * Someone who made a folder in one shared with them can delete it while it
 * is empty.
 */
export async function deleteFolder(userId, folderId) {
  const folder = await ownOrMade(userId, folderId)
  if (!canAddTo(userId, folder)) {
    const [inside, held] = await Promise.all([
      (await folders()).countDocuments({ parent_id: folder._id }, { limit: 1 }),
      (await items()).countDocuments({ folder_id: folder._id }, { limit: 1 }),
    ])
    if (inside || held) {
      throw new FolderRuleError(
        'invalid',
        'Only an empty folder can be deleted here. Its owner can delete it.'
      )
    }
  }
  await withLiveAccess({ ownerId: folder.owner_id }, () => removeFolder(folder))
}

async function removeFolder(folder) {
  const up = parentMap(await foldersOf(folder.owner_id)).get(String(folder._id))
  const [children, held, given, starred] = await Promise.all([
    (await folders()).distinct('_id', { parent_id: folder._id }),
    (await items()).find({ folder_id: folder._id }).toArray(),
    (await getCollectionInternal(GRANTS)).find({ folder_id: folder._id }).toArray(),
    (await getCollectionInternal(STARS))
      .find({ kind: 'folder', item_id: folder._id })
      .toArray(),
  ])
  await (await deletedFolders()).replaceOne(
    { _id: folder._id },
    {
      owner_id: folder.owner_id,
      deleted_at: new Date(),
      up: up ? new ObjectId(up) : null,
      folder,
      children,
      items: held,
      grants: given,
      stars: starred,
    },
    { upsert: true }
  )
  await (await folders()).updateMany(
    { parent_id: folder._id },
    { $set: { parent_id: up ? new ObjectId(up) : null, updated_at: new Date() } }
  )
  await (await items()).deleteMany({ folder_id: folder._id })
  await (await folders()).deleteOne({ _id: folder._id })
  // A folder made from a tag stays deleted: convertNewTags skips the tag
  await (await getCollectionInternal(TAGS_DONE)).updateOne(
    { _id: folder._id },
    { $setOnInsert: { at: new Date() } },
    { upsert: true }
  )
  await forgetFolder(folder._id)
  await forgetFolderGrants(folder._id)
}

/** Put documents back, leaving what is there now as it is */
export async function putBack(col, docs) {
  if (!docs.length) return
  try {
    await col.insertMany(docs, { ordered: false })
  } catch (err) {
    if (err?.code !== 11000) throw err // it is there again already
  }
}

/**
 * Undo deleting a folder: it comes back with its projects, shortcuts, the
 * folders that were inside it, who it was shared with, and its stars. What
 * was moved elsewhere since stays there.
 */
export async function restoreFolder(userId, folderId) {
  await ensureIndexes()
  const was = await (await deletedFolders()).findOneAndDelete({
    _id: oid(folderId),
    owner_id: oid(userId),
  })
  if (!was) {
    throw new FolderRuleError('not_found', 'It is too late to undo that')
  }
  await withLiveAccess({ ownerId: userId }, async () => {
    const col = await folders()
    const before = await foldersOf(userId)
    const parent = was.up && before.some(f => f._id.equals(was.up)) ? was.up : null
    await putBack(col, [{ ...was.folder, parent_id: parent }])
    // Those that were in it, unless they were moved since
    for (const child of before) {
      if (!was.children.some(id => id.equals(child._id))) continue
      if (String(child.parent_id) !== String(was.up)) continue
      try {
        checkParent(await foldersOf(userId), child._id, was._id)
      } catch (err) {
        if (err instanceof FolderRuleError) continue // too deep by now
        throw err
      }
      await col.updateOne({ _id: child._id }, { $set: { parent_id: was._id } })
    }
    const there = new Set(
      (
        await db.projects.distinct('_id', {
          _id: { $in: was.items.map(item => item.project_id) },
        })
      ).map(String)
    )
    await putBack(
      await items(),
      was.items.filter(item => there.has(String(item.project_id)))
    )
    await putBack(await getCollectionInternal(GRANTS), was.grants)
    await putBack(await getCollectionInternal(STARS), was.stars)
  })
}

/** project id → { owner, home folder id, can the user open it } */
async function projectFacts(userId, folderId, projectIds) {
  const ids = [...new Set(projectIds.map(String))].slice(0, MAX_PROJECTS_PER_CALL)
  const oids = ids.filter(id => ID.test(id)).map(id => new ObjectId(id))
  const [projects, homes, here] = await Promise.all([
    db.projects
      .find({ _id: { $in: oids } }, { projection: { owner_ref: 1 } })
      .toArray(),
    (await items()).find({ project_id: { $in: oids }, kind: 'home' }).toArray(),
    (await items())
      .find({ project_id: { $in: oids }, folder_id: oid(folderId), kind: 'shortcut' })
      .toArray(),
  ])
  const homeOf = new Map(homes.map(item => [String(item.project_id), item.folder_id]))
  const shortcut = new Set(here.map(item => String(item.project_id)))
  const facts = []
  for (const project of projects) {
    const id = String(project._id)
    const level = await AuthorizationManager.promises.getPrivilegeLevelForProject(
      userId,
      id,
      null,
      { ignorePublicAccess: false }
    )
    facts.push({
      _id: project._id,
      id,
      ownerId: project.owner_ref,
      homeId: homeOf.get(id) ?? null,
      shortcutHere: shortcut.has(id),
      canOpen: Boolean(level) && level !== PrivilegeLevels.NONE,
    })
  }
  return facts
}

/**
 * Put projects in a folder: the user's own projects move there, others get
 * a shortcut. Projects the user can't open are left out. In a folder shared
 * with them, only their own projects go in; they stay theirs.
 * @returns {Promise<{homes: string[], shortcuts: string[],
 *   movedFrom: Record<string, string>}>} movedFrom: project → the folder it
 *   left
 */
export async function addProjects(userId, folderId, projectIds) {
  await ensureIndexes()
  const folder = await openToAdd(userId, folderId)
  return await withLiveAccess({ ownerId: userId }, () =>
    placeProjects(userId, folder, projectIds)
  )
}

async function placeProjects(userId, folder, projectIds) {
  const folderId = folder._id
  const result = { homes: [], shortcuts: [], movedFrom: {} }
  const now = new Date()
  for (const fact of await projectFacts(userId, folderId, projectIds)) {
    if (!fact.canOpen) continue
    const action = placement({
      userId,
      folderOwnerId: folder.owner_id,
      folderId: folder._id,
      ...fact,
    })
    if (action === 'home') {
      await (await items()).updateOne(
        { project_id: fact._id, kind: 'home' },
        {
          $set: { folder_id: folder._id, user_id: oid(userId), created_at: now },
        },
        { upsert: true }
      )
      // Its own shortcut here, if any, is no longer needed
      await (await items()).deleteOne({
        project_id: fact._id,
        folder_id: folder._id,
        kind: 'shortcut',
      })
      if (fact.homeId) result.movedFrom[fact.id] = String(fact.homeId)
      result.homes.push(fact.id)
    } else if (action === 'shortcut') {
      await (await items()).updateOne(
        { project_id: fact._id, folder_id: folder._id },
        {
          $setOnInsert: {
            kind: 'shortcut',
            user_id: oid(userId),
            created_at: now,
          },
        },
        { upsert: true }
      )
      result.shortcuts.push(fact.id)
    }
  }
  return result
}

/**
 * Take projects out of a folder: a shortcut goes; the user's own project
 * goes to "not in a folder", and so does one someone else put in the
 * user's folder. In a folder shared with them, people take out only theirs.
 * @returns {Promise<{removed: string[], kept: string[]}>}
 */
export async function removeProjects(userId, folderId, projectIds) {
  const folder = await (await folders()).findOne({ _id: oid(folderId) })
  if (!folder || !(await roleOn(userId, folderId))) {
    throw new FolderRuleError('not_found', 'Folder not found')
  }
  return await withLiveAccess({ ownerId: userId }, () =>
    takeOutProjects(userId, folder, projectIds)
  )
}

async function takeOutProjects(userId, folder, projectIds) {
  const folderId = folder._id
  const result = { removed: [], kept: [] }
  for (const fact of await projectFacts(userId, folderId, projectIds)) {
    const action = removal({
      userId,
      folderOwnerId: folder.owner_id,
      folderId: folder._id,
      ...fact,
    })
    if (action === 'unshortcut') {
      await (await items()).deleteOne({
        project_id: fact._id,
        folder_id: folder._id,
        kind: 'shortcut',
      })
      result.removed.push(fact.id)
    } else if (action === 'unhome') {
      await (await items()).deleteOne({ project_id: fact._id, kind: 'home' })
      result.removed.push(fact.id)
    } else if (action === 'forbidden') {
      result.kept.push(fact.id)
    }
  }
  return result
}

/**
 * A new copy of a project: into the first of these folders that is the
 * user's own (not one shared with them, which would share the copy)
 */
export async function placeCopy(userId, projectId, folderIds = []) {
  for (const folderId of folderIds) {
    try {
      await editableFolder(userId, folderId)
      await addProjects(userId, folderId, [projectId])
      return
    } catch (err) {
      if (!(err instanceof FolderRuleError)) throw err
    }
  }
}

/** A project deleted: it leaves every folder */
export async function forgetProject(projectId) {
  await (await items()).deleteMany({ project_id: new ObjectId(String(projectId)) })
}

/** A user left a project: their shortcuts to it go */
export async function forgetShortcutsOf(userId, projectId) {
  await (await items()).deleteMany({
    project_id: new ObjectId(String(projectId)),
    user_id: oid(userId),
    kind: 'shortcut',
  })
}

export default {
  listForUser,
  foldersForProject,
  createFolder,
  editFolder,
  moveFolder,
  deleteFolder,
  restoreFolder,
  addProjects,
  removeProjects,
  placeCopy,
  forgetProject,
  forgetShortcutsOf,
  ensureIndexes,
  convertNewTags,
  ownerChanged,
}
