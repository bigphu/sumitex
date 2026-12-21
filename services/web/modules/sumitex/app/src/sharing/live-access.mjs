/**
 * Folder access changed: editors already open follow at once.
 *
 * Real-time checks what someone may do when they open a project, and not
 * again while they stay connected. Overleaf's own sharing disconnects a
 * collaborator it removes; this does the same for access through folders.
 * Someone who lost it is sent to their dashboard ("removed from the
 * project"); someone whose access changed reconnects, with the new one.
 *
 * Only people whose access to a project really changed are touched: each
 * open editor's access is read before the change and after it. (Someone the
 * project is also shared with directly keeps working.)
 */
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { fetchJson } from '@overleaf/fetch-utils'
import {
  db,
  ObjectId,
} from '../../../../../app/src/infrastructure/mongodb.mjs'
import AuthorizationManager from '../../../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import EditorRealTimeController from '../../../../../app/src/Features/Editor/EditorRealTimeController.mjs'
import { folders, items } from '../folders/FolderManager.mjs'
import { linksReaching } from './ShareManager.mjs'
import { ANONYMOUS, accessSignals } from './share-rules.mjs'

const ID = /^[0-9a-f]{24}$/
const TIMEOUT = 5000

const editorKey = editor => `${editor.projectId}:${editor.userId}`

/** Who has which project open: real-time's list, one entry per editor */
async function openEditors() {
  const url = new URL(Settings.apis.realTime.url)
  url.pathname = '/clients'
  const clients = await fetchJson(url, { signal: AbortSignal.timeout(TIMEOUT) })
  const seen = new Map()
  for (const { project_id: projectId, user_id: userId } of clients) {
    if (!ID.test(projectId) || !userId) continue // still connecting
    seen.set(`${projectId}:${userId}`, { projectId, userId: String(userId) })
  }
  return [...seen.values()]
}

/**
 * The projects open now that are someone's, or live in a folder of theirs
 * (others may have added some)
 */
async function projectsWith(ownerId, projectIds) {
  const owner = new ObjectId(String(ownerId))
  const ids = projectIds.map(id => new ObjectId(id))
  const [owned, homes] = await Promise.all([
    db.projects
      .find({ _id: { $in: ids }, owner_ref: owner }, { projection: { _id: 1 } })
      .toArray(),
    (await items())
      .find(
        { project_id: { $in: ids }, kind: 'home' },
        { projection: { project_id: 1, folder_id: 1 } }
      )
      .toArray(),
  ])
  const theirs = homes.length
    ? await (await folders()).distinct('_id', {
        _id: { $in: homes.map(home => home.folder_id) },
        owner_id: owner,
      })
    : []
  const inTheirs = new Set(theirs.map(String))
  return new Set([
    ...owned.map(project => String(project._id)),
    ...homes
      .filter(home => inTheirs.has(String(home.folder_id)))
      .map(home => String(home.project_id)),
  ])
}

/**
 * The open editors a change can reach, with what each may do now.
 * @param {{ownerId?: any, userId?: any, projectId?: any}} scope one
 *   project; or the projects someone owns or has in their folders, one
 *   person's open projects, or both
 * @param {Set<string>} [also] editors to look at besides (editorKey)
 */
async function accessNow({ ownerId, userId, projectId }, also = new Set()) {
  let editors = await openEditors()
  if (projectId) {
    editors = editors.filter(e => e.projectId === String(projectId))
  } else if (editors.length) {
    const ids = ownerId
      ? await projectsWith(ownerId, [...new Set(editors.map(e => e.projectId))])
      : new Set()
    editors = editors.filter(
      e =>
        ids.has(e.projectId) ||
        also.has(editorKey(e)) ||
        (userId && e.userId === String(userId))
    )
  }
  const levelIn = async ({ userId: person, projectId: id }) => {
    const { getPrivilegeLevelForProject, getProjectPermissions } =
      AuthorizationManager.promises
    const level = await getPrivilegeLevelForProject(person, id, null)
    // With the single permissions, which the editor shows too
    return (
      level &&
      [level, ...(await getProjectPermissions(person, id, null, level))].join(' ')
    )
  }
  const access = []
  for (const editor of editors) {
    access.push({
      ...editor,
      // Visitors without an account: real-time doesn't say which link they
      // came with, so theirs changes when the links reaching the project do
      level:
        editor.userId === ANONYMOUS
          ? await linksReaching(editor.projectId)
          : await levelIn(editor),
    })
  }
  return access
}

async function signal(before, scope) {
  // A project may have left the folders since: who had it is still looked at
  const also = new Set(before.map(editorKey))
  const now = await accessNow(scope, also)
  for (const { projectId, message, payload } of accessSignals(before, now)) {
    await EditorRealTimeController.emitToRoom(projectId, message, payload)
  }
}

/**
 * Make a change to folders or their sharing, then tell the open editors it
 * reached. The change itself never fails because of this.
 */
export async function withLiveAccess(scope, change) {
  let before = []
  try {
    before = await accessNow(scope)
  } catch (err) {
    logger.warn({ err, scope }, 'could not read who has projects open')
  }
  const result = await change()
  try {
    await signal(before, scope)
  } catch (err) {
    logger.error({ err, scope }, 'open editors not told of an access change')
  }
  return result
}

/** The change is made already: everyone in the project checks again */
export async function recheckProject(projectId) {
  try {
    await signal([], { projectId })
  } catch (err) {
    logger.error({ err, projectId }, 'open editors not told of an access change')
  }
}

export default { withLiveAccess, recheckProject }
