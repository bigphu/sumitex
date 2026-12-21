/**
 * A whole folder at once: a copy of it, or a zip to download. Both take
 * everything inside, in the same folders, up to MAX_PROJECTS_AT_ONCE
 * projects; archived and trashed projects stay out, as on the dashboard.
 */
import archiver from 'archiver'
import logger from '@overleaf/logger'
import { promisify, promiseMapWithLimit } from '@overleaf/promise-utils'
import {
  db,
  ObjectId,
} from '../../../../../app/src/infrastructure/mongodb.mjs'
import AuthorizationManager from '../../../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import DocumentUpdaterHandler from '../../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import ProjectAuditLogHandler from '../../../../../app/src/Features/Project/ProjectAuditLogHandler.mjs'
import ProjectDuplicator from '../../../../../app/src/Features/Project/ProjectDuplicator.mjs'
import ProjectZipStreamManager from '../../../../../app/src/Features/Downloads/ProjectZipStreamManager.mjs'
import { prepareZipAttachment } from '../../../../../app/src/infrastructure/Response.mjs'
import { livingHomes, roleOn, sharesReaching } from '../sharing/ShareManager.mjs'
import { editableFolder, folders, items } from './FolderManager.mjs'
import {
  FolderRuleError,
  MAX_FOLDERS_PER_USER,
  MAX_PROJECTS_AT_ONCE,
  copyName,
  parentMap,
  safeFileName,
  subtreeOf,
  zipPaths,
} from './folder-rules.mjs'

const COPIES_AT_ONCE = 3
const ID = /^[0-9a-f]{24}$/

const has = (list, userId) =>
  Array.isArray(list) && list.some(id => String(id) === String(userId))

/** A folder's tree, and what is in it: its items, with their projects */
async function contentsOf(userId, folder) {
  const all = await (await folders()).find({ owner_id: folder.owner_id }).toArray()
  const inside = subtreeOf(parentMap(all), folder._id)
  const tree = all.filter(f => inside.has(String(f._id)))
  const list = await (await items())
    .find({ folder_id: { $in: tree.map(f => f._id) } })
    .toArray()
  const living = new Set(
    (
      await livingHomes(list.filter(item => item.kind === 'home'), all)
    ).map(home => String(home._id))
  )
  const projects = await db.projects
    .find(
      { _id: { $in: list.map(item => item.project_id) } },
      { projection: { name: 1, owner_ref: 1, archived: 1, trashed: 1 } }
    )
    .toArray()
  const byId = new Map(
    projects
      .filter(p => !has(p.archived, userId) && !has(p.trashed, userId))
      .map(p => [String(p._id), p])
  )
  return {
    all,
    tree,
    held: list
      .filter(item => item.kind === 'shortcut' || living.has(String(item._id)))
      .map(item => ({ item, project: byId.get(String(item.project_id)) }))
      .filter(({ project }) => project),
  }
}

const tooMany = (n, what) =>
  new FolderRuleError(
    'invalid',
    `This folder holds ${n} projects; at most ${MAX_PROJECTS_AT_ONCE} can be ${what} at once`
  )

/**
 * Copy one of the user's folders with everything inside: new copies of
 * their own projects, and the same shortcuts. Others' projects in it are
 * theirs, and are left out. The copy is private: it goes next to the
 * folder, or to the top when the folder above is shared.
 *
 * @param {{_id: any, first_name?: string, last_name?: string,
 *   email?: string}} user
 * @returns {Promise<{folder_id: string, copied: number, skipped: number,
 *   failed: string[]}>} failed: the names of projects that weren't copied
 */
export async function duplicateFolder(user, folderId) {
  const folder = await editableFolder(user._id, folderId)
  const { all, tree, held } = await contentsOf(user._id, folder)
  const mine = ({ project }) => String(project.owner_ref) === String(user._id)
  const homes = held.filter(entry => entry.item.kind === 'home')
  const copies = homes.filter(mine)
  if (copies.length > MAX_PROJECTS_AT_ONCE) throw tooMany(copies.length, 'copied')
  if (all.length + tree.length > MAX_FOLDERS_PER_USER) {
    throw new FolderRuleError('invalid', 'You have too many folders')
  }

  const parent = parentMap(all).get(String(folder._id)) ?? null
  const place = parent && !(await sharesReaching(parent)) ? new ObjectId(parent) : null
  const now = new Date()
  const newIds = new Map(tree.map(f => [String(f._id), new ObjectId()]))
  await (await folders()).insertMany(
    tree.map(f => {
      const isRoot = f._id.equals(folder._id)
      return {
        _id: newIds.get(String(f._id)),
        owner_id: folder.owner_id,
        name: isRoot ? copyName(f.name) : f.name,
        ...(f.color ? { color: f.color } : {}),
        parent_id: isRoot ? place : newIds.get(String(f.parent_id)),
        created_at: now,
        updated_at: now,
      }
    })
  )

  const shortcuts = held.filter(({ item }) => item.kind === 'shortcut')
  if (shortcuts.length) {
    await (await items()).insertMany(
      shortcuts.map(({ item }) => ({
        folder_id: newIds.get(String(item.folder_id)),
        project_id: item.project_id,
        kind: 'shortcut',
        user_id: item.user_id,
        created_at: now,
      }))
    )
  }

  const failed = []
  await promiseMapWithLimit(COPIES_AT_ONCE, copies, async ({ item, project }) => {
    try {
      const copy = await ProjectDuplicator.promises.duplicate(
        user,
        project._id,
        project.name
      )
      await (await items()).insertOne({
        folder_id: newIds.get(String(item.folder_id)),
        project_id: copy._id,
        kind: 'home',
        user_id: folder.owner_id,
        created_at: new Date(),
      })
    } catch (err) {
      logger.warn({ err, projectId: project._id }, 'could not copy a project of a folder')
      failed.push(project.name)
    }
  })
  return {
    folder_id: String(newIds.get(String(folder._id))),
    copied: copies.length - failed.length,
    skipped: homes.length - copies.length,
    failed,
  }
}

const canDownload = async (userId, projectId) =>
  await AuthorizationManager.promises.canUserReadProject(
    userId,
    String(projectId),
    null,
    ['download']
  )

const addDocs = promisify((id, archive, callback) =>
  ProjectZipStreamManager.addAllDocsToArchive(id, archive, callback)
)
const addFiles = promisify((id, archive, callback) =>
  ProjectZipStreamManager.addAllFilesToArchive(id, archive, callback)
)

/**
 * Send a folder as a zip, for its owner or anyone it is shared with: a real
 * folder for each folder and project inside.
 */
export async function downloadFolder(userId, folderId, req, res) {
  const role = await roleOn(userId, folderId)
  const folder = role
    ? await (await folders()).findOne({ _id: new ObjectId(String(folderId)) })
    : null
  if (!folder) throw new FolderRuleError('not_found', 'Folder not found')

  const { tree, held } = await contentsOf(userId, folder)
  const seen = new Set()
  const projects = []
  for (const { item, project } of held) {
    // A shortcut is the owner's own; the others in the folder don't see it
    if (item.kind === 'shortcut' && role !== 'owner') continue
    const id = String(project._id)
    if (seen.has(id) || !ID.test(id) || !(await canDownload(userId, id))) continue
    seen.add(id)
    projects.push({ _id: id, name: project.name, folder_id: item.folder_id })
  }
  if (!projects.length) {
    throw new FolderRuleError(
      'invalid',
      'There are no projects in this folder that you can download'
    )
  }
  if (projects.length > MAX_PROJECTS_AT_ONCE) {
    throw tooMany(projects.length, 'downloaded')
  }

  // Asked first by the dashboard, so a reason not to shows as a message
  if (req.query.check) return res.sendStatus(204)

  // What is open in an editor now is in the zip too
  await DocumentUpdaterHandler.promises.flushMultipleProjectsToMongo(
    projects.map(project => project._id)
  )
  for (const { _id } of projects) {
    ProjectAuditLogHandler.addEntryInBackground(
      _id,
      'project-downloaded',
      userId,
      req.ip
    )
  }

  const paths = zipPaths(tree, folder._id, projects)
  const archive = archiver('zip')
  const stopped = new Promise((resolve, reject) => {
    archive.on('error', reject)
    res.on('close', () => reject(new Error('the download was stopped')))
  })
  stopped.catch(() => {})
  prepareZipAttachment(res, `${safeFileName(folder.name)}.zip`)
  archive.pipe(res)
  try {
    for (const path of paths.folders) archive.append('', { name: `${path}/` })
    const missing = []
    for (const { id, path } of paths.projects) {
      const inFolder = {
        append: (content, { name }) =>
          archive.append(content, { name: `${path}/${name}` }),
      }
      try {
        await Promise.race([addDocs(id, inFolder), stopped])
        await Promise.race([addFiles(id, inFolder), stopped])
      } catch (err) {
        if (res.destroyed) throw err
        logger.warn({ err, projectId: id }, 'a project is not whole in a folder zip')
        missing.push(path)
      }
    }
    if (missing.length) {
      archive.append(
        `Some files of these projects could not be read:\n\n${missing.join('\n')}\n`,
        { name: `${paths.folders[0]}/Not complete.txt` }
      )
    }
    await archive.finalize()
  } catch (err) {
    archive.abort()
    if (!res.destroyed) res.destroy(err)
    logger.debug({ err, folderId }, 'folder download ended early')
  }
}
