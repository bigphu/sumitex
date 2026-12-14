/**
 * Dashboard folders in the database (the model: folder-rules.mjs).
 *
 * - sumitexFolders      { _id, owner_id, name, color?, parent_id, created_at,
 *                         updated_at }
 * - sumitexFolderItems  { _id, folder_id, project_id, kind: 'home'|'shortcut',
 *                         user_id (who put it there), created_at }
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
import { forgetFolder } from '../drive/DriveManager.mjs'
import { forgetFolder as forgetFolderGrants } from '../sharing/ShareManager.mjs'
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

export { FOLDERS, ITEMS }

export const folders = () => getCollectionInternal(FOLDERS)
export const items = () => getCollectionInternal(ITEMS)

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
  })().catch(err => {
    indexed = undefined
    throw err
  })
  return indexed
}

/** A user's own folders (later: and those shared with them) */
async function foldersOf(userId) {
  return (await folders())
    .find({ owner_id: oid(userId) })
    .sort({ _id: 1 })
    .toArray()
}

/** A folder the user can add to, or an error */
async function editableFolder(userId, folderId) {
  const folder = await (await folders()).findOne({ _id: oid(folderId) })
  if (!folder) throw new FolderRuleError('not_found', 'Folder not found')
  if (!canAddTo(userId, folder)) {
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
  return dashboardView(mine, list)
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
 * A project's owner changed: the old owner (now a collaborator) keeps it
 * in their folder as a shortcut; the new owner's first shortcut to it, if
 * any, becomes where it lives.
 */
export async function ownerChanged(projectId, previousOwnerId, newOwnerId) {
  await ensureIndexes()
  const project = oid(projectId)
  const col = await items()
  const home = await col.findOne({ project_id: project, kind: 'home' })
  if (home) {
    await col.updateOne(
      { _id: home._id },
      { $set: { kind: 'shortcut', user_id: oid(previousOwnerId) } }
    )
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

export async function createFolder(userId, { name, color, parentId }) {
  await ensureIndexes()
  const mine = await foldersOf(userId)
  if (mine.length >= MAX_FOLDERS_PER_USER) {
    throw new FolderRuleError('invalid', 'You have too many folders')
  }
  checkParent(mine, null, parentId || null)
  const now = new Date()
  const folder = {
    _id: new ObjectId(),
    owner_id: oid(userId),
    name: cleanName(name),
    parent_id: parentId ? oid(parentId) : null,
    created_at: now,
    updated_at: now,
  }
  const clean = cleanColor(color)
  if (clean) folder.color = clean
  await (await folders()).insertOne(folder)
  return dashboardView([folder], [])[0]
}

export async function editFolder(userId, folderId, { name, color }) {
  const folder = await editableFolder(userId, folderId)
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
  await (await folders()).updateOne(
    { _id: folder._id },
    { $set: { parent_id: parentId ? oid(parentId) : null, updated_at: new Date() } }
  )
}

/**
 * Delete a folder. The folders inside move up a level, its projects go to
 * "not in a folder", and its shortcuts go. No project is deleted.
 */
export async function deleteFolder(userId, folderId) {
  const folder = await editableFolder(userId, folderId)
  const up = parentMap(await foldersOf(folder.owner_id)).get(String(folder._id))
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
 * a shortcut. Projects the user can't open are left out.
 * @returns {Promise<{homes: string[], shortcuts: string[],
 *   movedFrom: Record<string, string>}>} movedFrom: project → the folder it
 *   left
 */
export async function addProjects(userId, folderId, projectIds) {
  await ensureIndexes()
  const folder = await editableFolder(userId, folderId)
  const result = { homes: [], shortcuts: [], movedFrom: {} }
  const now = new Date()
  for (const fact of await projectFacts(userId, folderId, projectIds)) {
    if (!fact.canOpen) continue
    const action = placement({ userId, folderId: folder._id, ...fact })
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
 * goes to "not in a folder". Someone else's project living there stays.
 * @returns {Promise<{removed: string[], kept: string[]}>}
 */
export async function removeProjects(userId, folderId, projectIds) {
  const folder = await editableFolder(userId, folderId)
  const result = { removed: [], kept: [] }
  for (const fact of await projectFacts(userId, folderId, projectIds)) {
    const action = removal({ userId, folderId: folder._id, ...fact })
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

/** A new copy of a project: into the first of these folders the user can add to */
export async function placeCopy(userId, projectId, folderIds = []) {
  for (const folderId of folderIds) {
    try {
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
  addProjects,
  removeProjects,
  placeCopy,
  forgetProject,
  forgetShortcutsOf,
  ensureIndexes,
  convertNewTags,
  ownerChanged,
}
