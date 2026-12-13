import { describe, it, expect } from 'vitest'
import { ObjectId } from 'mongodb-legacy'
import { migrateFoldersFromTags } from '../../../../app/src/folders/migrate-from-tags.mjs'

const ALICE = new ObjectId('a00000000000000000000001')
const BOB = new ObjectId('b00000000000000000000002')
const P1 = new ObjectId('c00000000000000000000001')
const P2 = new ObjectId('c00000000000000000000002')
const T1 = new ObjectId('d00000000000000000000001')
const T2 = new ObjectId('d00000000000000000000002')

// Just enough of a collection for the migration: find, bulkWrite (upserts
// that only set on insert) and createIndexes
function fakeCollection(docs = []) {
  const col = {
    docs,
    indexes: [],
    // { field: { $in: [...] } } on any field; anything else matches all
    find(query = {}) {
      const found = docs.filter(doc =>
        Object.entries(query).every(([key, value]) =>
          value?.$in ? value.$in.map(String).includes(String(doc[key])) : true
        )
      )
      return { toArray: async () => found.map(doc => ({ ...doc })) }
    },
    async bulkWrite(ops) {
      for (const { updateOne } of ops) {
        const { filter, update } = updateOne
        const match = docs.find(doc =>
          Object.entries(filter).every(([key, value]) => String(doc[key]) === String(value))
        )
        if (!match) docs.push({ _id: new ObjectId(), ...filter, ...update.$setOnInsert })
      }
    },
    async createIndexes(list) {
      col.indexes.push(...list.map(index => index.name))
    },
  }
  return col
}

function setup() {
  const cols = {
    tags: fakeCollection([
      { _id: T1, user_id: String(ALICE), name: 'Papers', project_ids: [String(P1), String(P2)] },
      { _id: T2, user_id: String(ALICE), name: 'Drafts', parent_id: String(T1), project_ids: [String(P1)] },
      { _id: new ObjectId(), user_id: 'not-an-id', name: 'Odd', project_ids: [] },
    ]),
    projects: fakeCollection([
      { _id: P1, owner_ref: ALICE },
      { _id: P2, owner_ref: BOB, readOnly_refs: [ALICE] },
    ]),
    sumitexFolders: fakeCollection(),
    sumitexFolderItems: fakeCollection(),
    sumitexFolderTagsDone: fakeCollection(),
  }
  const collection = async name => cols[name]
  return { cols, collection }
}

describe('migrateFoldersFromTags', function () {
  it('writes nothing on a dry run', async function () {
    const { cols, collection } = setup()
    const summary = await migrateFoldersFromTags(collection, { ObjectId, dryRun: true })
    expect(summary).toMatchObject({ folders: 2, homes: 1, shortcuts: 2, skippedTags: 1 })
    expect(cols.sumitexFolders.docs).toEqual([])
    expect(cols.sumitexFolderItems.docs).toEqual([])
  })

  it('makes folders with the tag ids, homes and shortcuts', async function () {
    const { cols, collection } = setup()
    await migrateFoldersFromTags(collection, { ObjectId })

    const folders = cols.sumitexFolders.docs
    expect(folders.map(f => [String(f._id), f.name, f.parent_id && String(f.parent_id)])).toEqual([
      [String(T1), 'Papers', null],
      [String(T2), 'Drafts', String(T1)],
    ])
    expect(folders.every(f => f.owner_id instanceof ObjectId)).toBe(true)

    const items = cols.sumitexFolderItems.docs.map(i => [
      String(i.folder_id),
      String(i.project_id),
      i.kind,
    ])
    expect(items).toEqual([
      [String(T1), String(P1), 'home'],
      [String(T1), String(P2), 'shortcut'],
      [String(T2), String(P1), 'shortcut'],
    ])
    expect(cols.sumitexFolderItems.indexes).toContain('project_id_home')
    // the tags are left as they were
    expect(cols.tags.docs).toHaveLength(3)
  })

  it('adds nothing when run again', async function () {
    const { cols, collection } = setup()
    await migrateFoldersFromTags(collection, { ObjectId })
    const summary = await migrateFoldersFromTags(collection, { ObjectId })
    expect(summary).toMatchObject({ folders: 0, homes: 0, shortcuts: 0 })
    expect(cols.sumitexFolders.docs).toHaveLength(2)
    expect(cols.sumitexFolderItems.docs).toHaveLength(3)
  })

  it('never brings back a folder or shortcut deleted since', async function () {
    const { cols, collection } = setup()
    await migrateFoldersFromTags(collection, { ObjectId })
    // the user deletes Drafts and the shortcut to P2
    cols.sumitexFolders.docs.splice(1, 1)
    cols.sumitexFolderItems.docs.splice(1, 2)
    const summary = await migrateFoldersFromTags(collection, { ObjectId })
    expect(summary).toMatchObject({ folders: 0, homes: 0, shortcuts: 0, alreadyConverted: 2 })
    expect(cols.sumitexFolders.docs).toHaveLength(1)
    expect(cols.sumitexFolderItems.docs).toHaveLength(1)
  })

  it('converts a tag made since', async function () {
    const { cols, collection } = setup()
    await migrateFoldersFromTags(collection, { ObjectId })
    cols.tags.docs.push({
      _id: new ObjectId('d00000000000000000000009'),
      user_id: String(ALICE),
      name: 'New',
      project_ids: [String(P2)],
    })
    const summary = await migrateFoldersFromTags(collection, { ObjectId })
    expect(summary).toMatchObject({ folders: 1, shortcuts: 1 })
  })

  it('converts only one user\'s new tags, and then nothing', async function () {
    const { cols, collection } = setup()
    const T3 = new ObjectId('d00000000000000000000003')
    cols.tags.docs.push({ _id: T3, user_id: String(BOB), name: 'Bob', project_ids: [String(P2)] })

    const summary = await migrateFoldersFromTags(collection, { ObjectId, userId: String(ALICE) })
    expect(summary).toMatchObject({ folders: 2, homes: 1, shortcuts: 2 })
    expect(cols.sumitexFolders.docs.map(f => f.name)).toEqual(['Papers', 'Drafts'])
    expect(cols.sumitexFolderTagsDone.docs.map(d => String(d._id))).toEqual([String(T1), String(T2)])

    expect(await migrateFoldersFromTags(collection, { ObjectId, userId: String(ALICE) })).toBe(null)

    await migrateFoldersFromTags(collection, { ObjectId, userId: String(BOB) })
    expect(cols.sumitexFolders.docs.map(f => f.name)).toEqual(['Papers', 'Drafts', 'Bob'])
  })
})
