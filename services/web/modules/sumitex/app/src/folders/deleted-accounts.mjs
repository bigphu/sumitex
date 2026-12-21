/**
 * An account deleted, restored or purged: its dashboard folders, and what was
 * shared with it.
 *
 * Deleted: its folders go at once, with their sharing, so a folder nobody
 * owns never keeps giving people access to what is in it. Projects others had
 * put there stay theirs, in no folder, as when a folder is deleted. What was
 * shared with the account goes too.
 *
 * Restored (an admin can, until it is purged): the folders come back with the
 * account's own projects and the people and link they were shared with, as
 * its projects come back with their collaborators. What was other people's
 * doesn't: neither the projects they had put in these folders, nor what they
 * had shared with the account (Overleaf doesn't give that back either).
 *
 * Purged: nothing is kept. Its stars, recent opens, folder order and guide
 * records go only now: they give nobody access, and a restore finds them.
 *
 * Until then each folder is kept in sumitexDeletedFolders, next to those an
 * owner can still undo, but `with_account` and without `deleted_at`: the
 * index that empties it after an hour leaves documents without that date.
 */
import {
  db,
  getCollectionInternal,
  ObjectId,
} from '../../../../../app/src/infrastructure/mongodb.mjs'
import { forgetOrder } from '../FolderOrderRouter.mjs'
import { forgetUser as forgetGuide } from '../GuideManager.mjs'
import { STARS, forgetUser as forgetDrive } from '../drive/DriveManager.mjs'
import { GRANTS, forgetUser } from '../sharing/ShareManager.mjs'
import ProjectPermissionManager from '../sharing/ProjectPermissionManager.mjs'
import { withLiveAccess } from '../sharing/live-access.mjs'
import { forgetUndoOf } from '../sharing/share-undo.mjs'
import {
  deletedFolders,
  ensureIndexes,
  folders,
  items,
  putBack,
} from './FolderManager.mjs'

const grants = () => getCollectionInternal(GRANTS)
const stars = () => getCollectionInternal(STARS)
const oid = id => new ObjectId(String(id))

/** Folder id → its documents, among these */
function byFolder(docs, field) {
  const map = new Map()
  for (const doc of docs) {
    const id = String(doc[field])
    if (!map.has(id)) map.set(id, [])
    map.get(id).push(doc)
  }
  return id => map.get(String(id)) ?? []
}

/** The account is being deleted (before its projects are) */
export async function accountDeleted(userId) {
  await ensureIndexes()
  // Editors open now: the people who had something through these folders,
  // and the account's own
  await withLiveAccess({ userId, ownerId: userId }, () => takeAway(userId))
}

async function takeAway(userId) {
  const user = oid(userId)
  const own = await (await folders()).find({ owner_id: user }).toArray()
  const ids = own.map(folder => folder._id)
  const inThem = { folder_id: { $in: ids } }
  const onThem = { kind: 'folder', item_id: { $in: ids } }
  const kept = await deletedFolders()

  // Folders they deleted themselves in the last hour stay deleted
  await kept.deleteMany({ owner_id: user, deleted_at: { $exists: true } })
  if (own.length) {
    const [held, given, starred] = await Promise.all([
      (await items()).find(inThem).toArray(),
      (await grants()).find(inThem).toArray(),
      (await stars()).find(onThem).toArray(),
    ])
    const itemsOf = byFolder(held, 'folder_id')
    const grantsOf = byFolder(given, 'folder_id')
    const starsOf = byFolder(starred, 'item_id')
    // Deleting an account can fail halfway and be tried again: what was kept
    // the first time is the whole of it
    await kept.bulkWrite(
      own.map(folder => ({
        updateOne: {
          filter: { _id: folder._id },
          update: {
            $setOnInsert: {
              owner_id: user,
              with_account: true,
              folder,
              items: itemsOf(folder._id),
              grants: grantsOf(folder._id),
              stars: starsOf(folder._id),
            },
          },
          upsert: true,
        },
      }))
    )
    await (await grants()).deleteMany(inThem)
    await (await items()).deleteMany(inThem)
    await (await stars()).deleteMany(onThem)
    await (await folders()).deleteMany({ owner_id: user })
  }

  await forgetUser(user)
  // (nor does it come back with someone else's folder)
  await kept.updateMany(
    { 'grants.user_id': user },
    { $pull: { grants: { kind: 'user', user_id: user } } }
  )
  await ProjectPermissionManager.forgetUser(user)
  await forgetUndoOf(user)
}

/** An admin restored the account, and its projects */
export async function accountRestored(userId) {
  await ensureIndexes()
  const user = oid(userId)
  const mine = { owner_id: user, with_account: true }
  const was = await (await deletedFolders()).find(mine).toArray()
  if (!was.length) return
  const held = was.flatMap(row => row.items)
  const own = new Set(
    (
      await db.projects
        .find(
          { _id: { $in: held.map(item => item.project_id) }, owner_ref: user },
          { projection: { _id: 1 } }
        )
        .toArray()
    ).map(project => String(project._id))
  )
  await putBack(await folders(), was.map(row => row.folder))
  await putBack(
    await items(),
    held.filter(item => own.has(String(item.project_id)))
  )
  await putBack(await grants(), was.flatMap(row => row.grants))
  await putBack(await stars(), was.flatMap(row => row.stars))
  await (await deletedFolders()).deleteMany(mine)
}

/** The deleted account is purged: it can't be restored any more */
export async function accountPurged(userId) {
  const user = oid(userId)
  // Never a living account's (one restored since)
  if (await db.users.findOne({ _id: user }, { projection: { _id: 1 } })) return
  await takeAway(user) // accounts deleted before SumiTeX did this
  await forgetUser(user, { blocks: true })
  const kept = await deletedFolders()
  await kept.deleteMany({ owner_id: user })
  // What it had on folders kept for someone else
  await kept.updateMany(
    { $or: [{ 'grants.user_id': user }, { 'stars.user_id': user }] },
    { $pull: { grants: { user_id: user }, stars: { user_id: user } } }
  )
  await forgetDrive(user)
  await forgetOrder(user)
  await forgetGuide(user)
}

export default { accountDeleted, accountRestored, accountPurged }
