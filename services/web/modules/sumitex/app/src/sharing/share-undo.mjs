/**
 * What a change to sharing took away, for an hour: "Undo" in the Share popup.
 *
 * - sumitexShareUndo: { scope, what, by, data, at }, one per scope and what
 *   scope  the folder or project
 *   what   whose access it was (a user id), or 'link'
 *   by     who took it away: only they can undo it
 */
import {
  getCollectionInternal,
  ObjectId,
} from '../../../../../app/src/infrastructure/mongodb.mjs'

const SECONDS = 60 * 60
const kept = () => getCollectionInternal('sumitexShareUndo')
const key = (scope, what) => ({
  scope: new ObjectId(String(scope)),
  what: String(what),
})

let indexed
function ensureIndexes() {
  indexed ??= (async () => {
    await (await kept()).createIndexes([
      { key: { scope: 1, what: 1 }, name: 'one_each', unique: true },
      { key: { at: 1 }, name: 'an_hour', expireAfterSeconds: SECONDS },
    ])
  })().catch(err => {
    indexed = undefined
    throw err
  })
  return indexed
}

export async function remember(scope, what, by, data) {
  await ensureIndexes()
  await (await kept()).updateOne(
    key(scope, what),
    { $set: { by: new ObjectId(String(by)), data, at: new Date() } },
    { upsert: true }
  )
}

/** What it was, or null when it is too late (or someone else's change) */
export async function recall(scope, what, by) {
  const doc = await (await kept()).findOne({
    ...key(scope, what),
    by: new ObjectId(String(by)),
  })
  // (Mongo deletes expired ones only once a minute)
  return doc && Date.now() - doc.at < SECONDS * 1000 ? doc.data : null
}

export async function forgetUndo(scope, what) {
  await (await kept()).deleteOne(key(scope, what))
}

/** An account was deleted: what it took away, and what it had, stay gone */
export async function forgetUndoOf(userId) {
  await (await kept()).deleteMany({
    $or: [{ by: new ObjectId(String(userId)) }, { what: String(userId) }],
  })
}
