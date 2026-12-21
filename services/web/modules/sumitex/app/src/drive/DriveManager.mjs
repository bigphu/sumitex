/**
 * Stars and recent opens in the database (the rules: drive-rules.mjs).
 *
 * - sumitexStars   { user_id, kind: 'project'|'folder', item_id, created_at }
 * - sumitexRecent  { user_id, project_id, opened_at }
 */
import {
  getCollectionInternal,
  ObjectId,
} from '../../../../../app/src/infrastructure/mongodb.mjs'
import {
  DriveRuleError,
  MAX_RECENT,
  MAX_STARS,
  driveView,
} from './drive-rules.mjs'

export const STARS = 'sumitexStars'
export const RECENT = 'sumitexRecent'

const stars = () => getCollectionInternal(STARS)
const recent = () => getCollectionInternal(RECENT)

const ID = /^[0-9a-f]{24}$/
const oid = id => (ID.test(String(id)) ? new ObjectId(String(id)) : null)

let indexed
/** The indexes, made once per process */
function ensureIndexes() {
  indexed ??= (async () => {
    await (await stars()).createIndexes([
      { key: { user_id: 1, kind: 1, item_id: 1 }, unique: true },
      { key: { item_id: 1 } },
    ])
    await (await recent()).createIndexes([
      { key: { user_id: 1, project_id: 1 }, unique: true },
      { key: { user_id: 1, opened_at: -1 } },
      { key: { project_id: 1 } },
    ])
  })().catch(err => {
    indexed = undefined
    throw err
  })
  return indexed
}

/** The user's stars and most recent opens */
export async function getView(userId) {
  const user = oid(userId)
  if (!user) return driveView([], [])
  await ensureIndexes()
  const [starList, openList] = await Promise.all([
    (await stars()).find({ user_id: user }).toArray(),
    (await recent())
      .find({ user_id: user })
      .sort({ opened_at: -1 })
      .limit(MAX_RECENT)
      .toArray(),
  ])
  return driveView(starList, openList)
}

/** Star or unstar items (ids already checked by cleanStarRequest) */
export async function setStars(userId, kind, ids, starred) {
  const user = oid(userId)
  if (!user) return
  await ensureIndexes()
  const itemIds = ids.map(id => new ObjectId(id))
  if (!starred) {
    await (await stars()).deleteMany({
      user_id: user,
      kind,
      item_id: { $in: itemIds },
    })
    return
  }
  const have = await (await stars()).countDocuments({ user_id: user })
  if (have + itemIds.length > MAX_STARS) {
    throw new DriveRuleError(`At most ${MAX_STARS} stars`)
  }
  const now = new Date()
  await (await stars()).bulkWrite(
    itemIds.map(item_id => ({
      updateOne: {
        filter: { user_id: user, kind, item_id },
        update: { $setOnInsert: { created_at: now } },
        upsert: true,
      },
    })),
    { ordered: false }
  )
}

/** The user opened a project in the editor */
export async function markOpened(userId, projectId) {
  const user = oid(userId)
  const project = oid(projectId)
  if (!user || !project) return
  await ensureIndexes()
  await (await recent()).updateOne(
    { user_id: user, project_id: project },
    { $set: { opened_at: new Date() } },
    { upsert: true }
  )
}

/** A project deleted: nobody's star or recent open is kept */
export async function forgetProject(projectId) {
  const project = oid(projectId)
  if (!project) return
  await (await stars()).deleteMany({ kind: 'project', item_id: project })
  await (await recent()).deleteMany({ project_id: project })
}

/** A user left a project: their star and recent open go */
export async function forgetUserProject(userId, projectId) {
  const user = oid(userId)
  const project = oid(projectId)
  if (!user || !project) return
  await (await stars()).deleteMany({
    user_id: user,
    kind: 'project',
    item_id: project,
  })
  await (await recent()).deleteMany({ user_id: user, project_id: project })
}

/** A folder deleted: its stars go */
export async function forgetFolder(folderId) {
  const folder = oid(folderId)
  if (!folder) return
  await (await stars()).deleteMany({ kind: 'folder', item_id: folder })
}

/** An account purged: its stars and recent opens go */
export async function forgetUser(userId) {
  const user = oid(userId)
  if (!user) return
  await (await stars()).deleteMany({ user_id: user })
  await (await recent()).deleteMany({ user_id: user })
}

export default {
  getView,
  setStars,
  markOpened,
  forgetProject,
  forgetUserProject,
  forgetFolder,
  forgetUser,
}
