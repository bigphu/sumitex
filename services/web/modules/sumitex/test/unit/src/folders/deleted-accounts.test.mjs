import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb-legacy'

const PATH = '../../../../../../app/src'
const oid = n => new ObjectId(String(n).padStart(24, '0'))

const ALICE = oid('a1') // the account deleted
const BOB = oid('b1')
const CAROL = oid('c1')
const PAPERS = oid('f1') // Alice's
const DRAFTS = oid('f2') // Alice's, in Papers
const TEAM = oid('f3') // Bob's
const HERS = oid('d1') // a project of Alice's
const BOBS = oid('d2') // Bob's, that he put in Papers
const CAROLS = oid('d3') // Carol's: Alice had a shortcut to it

// Only the account's own business: these go when it is purged
const PERSONAL = [
  'sumitexRecent',
  'sumitexFolderOrder',
  'sumitexGuideMembers',
  'sumitexPlaygrounds',
]

const same = (a, b) => a != null && b != null && String(a) === String(b)

/** Does a document match? (as much of Mongo's language as is used) */
function matches(doc, query) {
  return Object.entries(query).every(([key, want]) => {
    if (key === '$or') return want.some(part => matches(doc, part))
    const [field, inner] = key.split('.')
    const values = inner
      ? (doc[field] ?? []).map(item => item[inner])
      : [doc[field]]
    if (want?.$in) return values.some(v => want.$in.some(w => same(v, w)))
    if (want?.$exists !== undefined) {
      return (values[0] !== undefined) === want.$exists
    }
    return values.some(v => v === want || same(v, want))
  })
}

function fakeCollection(docs = []) {
  const col = {
    docs,
    find: (query = {}) => ({
      toArray: async () => col.docs.filter(doc => matches(doc, query)),
    }),
    findOne: async query => col.docs.find(doc => matches(doc, query)) ?? null,
    deleteMany: async query => {
      col.docs = col.docs.filter(doc => !matches(doc, query))
    },
    insertMany: async added => {
      col.docs.push(...added)
    },
    updateMany: async (query, { $pull }) => {
      for (const doc of col.docs.filter(doc => matches(doc, query))) {
        for (const [field, gone] of Object.entries($pull)) {
          doc[field] = (doc[field] ?? []).filter(item => !matches(item, gone))
        }
      }
    },
    bulkWrite: async ops => {
      for (const { updateOne } of ops) {
        if (col.docs.some(doc => matches(doc, updateOne.filter))) continue
        col.docs.push({ ...updateOne.filter, ...updateOne.update.$setOnInsert })
      }
    },
    createIndexes: async () => {},
  }
  return col
}

const ids = docs => docs.map(doc => String(doc._id)).sort()

describe('deleted accounts', function () {
  beforeEach(async function (ctx) {
    vi.resetModules()
    const item = (id, folder, project, user, kind = 'home') => ({
      _id: oid(id),
      folder_id: folder,
      project_id: project,
      user_id: user,
      kind,
    })
    const grant = (id, folder, user, kind = 'user') => ({
      _id: oid(id),
      folder_id: folder,
      kind,
      ...(user ? { user_id: user, role: 'editor' } : { token: 'link' }),
    })
    ctx.cols = {
      sumitexFolders: fakeCollection([
        { _id: PAPERS, owner_id: ALICE, name: 'Papers', parent_id: null },
        { _id: DRAFTS, owner_id: ALICE, name: 'Drafts', parent_id: PAPERS },
        { _id: TEAM, owner_id: BOB, name: 'Team', parent_id: null },
      ]),
      sumitexFolderItems: fakeCollection([
        item('e1', DRAFTS, HERS, ALICE),
        item('e2', PAPERS, BOBS, BOB),
        item('e3', PAPERS, CAROLS, ALICE, 'shortcut'),
        item('e4', TEAM, CAROLS, CAROL),
      ]),
      sumitexFolderGrants: fakeCollection([
        grant('91', PAPERS, BOB),
        grant('92', PAPERS, null, 'link'),
        grant('93', TEAM, ALICE),
        grant('94', TEAM, CAROL),
        grant('95', TEAM, ALICE, 'blocked'),
      ]),
      sumitexStars: fakeCollection([
        { _id: oid('81'), user_id: BOB, kind: 'folder', item_id: PAPERS },
        { _id: oid('82'), user_id: BOB, kind: 'folder', item_id: TEAM },
        { _id: oid('83'), user_id: ALICE, kind: 'project', item_id: CAROLS },
      ]),
      sumitexRecent: fakeCollection([
        { _id: oid('51'), user_id: ALICE, project_id: CAROLS },
        { _id: oid('52'), user_id: BOB, project_id: CAROLS },
      ]),
      sumitexFolderOrder: fakeCollection([
        { _id: String(ALICE), order: [String(PAPERS)] },
        { _id: String(BOB), order: [String(TEAM)] },
      ]),
      sumitexGuideMembers: fakeCollection([
        { _id: oid('41'), userId: String(ALICE), projectId: 'guide' },
        { _id: oid('42'), userId: String(BOB), projectId: 'guide' },
      ]),
      sumitexPlaygrounds: fakeCollection([
        { _id: oid('31'), userId: String(ALICE), projectId: 'hers' },
        { _id: oid('32'), userId: String(BOB), projectId: 'bobs' },
      ]),
      sumitexDeletedFolders: fakeCollection([
        { _id: oid('f8'), owner_id: ALICE, deleted_at: new Date(), grants: [] },
        {
          _id: oid('f9'),
          owner_id: BOB,
          deleted_at: new Date(),
          grants: [grant('96', oid('f9'), ALICE), grant('97', oid('f9'), CAROL)],
          stars: [{ _id: oid('84'), user_id: ALICE }, { _id: oid('85'), user_id: BOB }],
        },
      ]),
      sumitexProjectPermissions: fakeCollection([
        { _id: oid('71'), project_id: BOBS, user_id: ALICE },
        { _id: oid('72'), project_id: BOBS, user_id: CAROL },
        { _id: oid('73'), project_id: HERS, user_id: BOB },
      ]),
      sumitexShareUndo: fakeCollection([
        { _id: oid('61'), scope: PAPERS, what: 'link', by: ALICE },
        { _id: oid('62'), scope: TEAM, what: String(ALICE), by: BOB },
        { _id: oid('63'), scope: TEAM, what: String(CAROL), by: BOB },
      ]),
    }
    ctx.db = {
      projects: fakeCollection([
        { _id: HERS, owner_ref: ALICE },
        { _id: BOBS, owner_ref: BOB },
        { _id: CAROLS, owner_ref: CAROL },
      ]),
      users: fakeCollection([{ _id: BOB }, { _id: CAROL }]),
    }
    ctx.withLiveAccess = vi.fn(async (scope, change) => await change())

    vi.doMock(`${PATH}/infrastructure/mongodb.mjs`, () => ({
      ObjectId,
      db: ctx.db,
      getCollectionInternal: async name => ctx.cols[name],
    }))
    vi.doMock('../../../../app/src/sharing/live-access.mjs', () => ({
      withLiveAccess: ctx.withLiveAccess,
      recheckProject: vi.fn(),
    }))
    for (const name of [
      'Authentication/AuthenticationController',
      'Authentication/SessionManager',
      'Authorization/AuthorizationManager',
      'Collaborators/CollaboratorsGetter',
      'Collaborators/CollaboratorsHandler',
      'DocumentUpdater/DocumentUpdaterHandler',
      'Editor/EditorRealTimeController',
      'Project/ProjectDetailsHandler',
      'Project/ProjectDuplicator',
      'Project/ProjectEntityHandler',
      'Project/ProjectGetter',
      'Subscription/LimitationsManager',
      'User/UserGetter',
    ]) {
      vi.doMock(`${PATH}/Features/${name}.mjs`, () => ({ default: { promises: {} } }))
    }
    ctx.accounts = (
      await import('../../../../app/src/folders/deleted-accounts.mjs')
    ).default
    ctx.left = name => ids(ctx.cols[name].docs)
    // What Overleaf does next: the account's projects go
    ctx.deleteProjects = () => {
      ctx.hers = ctx.db.projects.docs.shift()
    }
    ctx.restoreProjects = () => ctx.db.projects.docs.push(ctx.hers)
  })

  describe('deleted', function () {
    beforeEach(async function (ctx) {
      await ctx.accounts.accountDeleted(String(ALICE))
    })

    it('takes its folders away, with what is in and on them', function (ctx) {
      expect(ctx.left('sumitexFolders')).toEqual(ids([{ _id: TEAM }]))
      expect(ctx.left('sumitexFolderItems')).toEqual([String(oid('e4'))])
      expect(ctx.left('sumitexStars')).not.toContain(String(oid('81')))
    })

    it('keeps its stars, recent opens, order and guide for a restore', function (ctx) {
      expect(ctx.left('sumitexStars')).toContain(String(oid('83')))
      for (const name of PERSONAL) expect(ctx.left(name)).toHaveLength(2)
    })

    it('leaves other people’s projects alone', function (ctx) {
      expect(ctx.db.projects.docs).toHaveLength(3)
    })

    it('takes away what was shared with it, but keeps where it is blocked', function (ctx) {
      expect(ctx.left('sumitexFolderGrants')).toEqual([
        String(oid('94')),
        String(oid('95')),
      ])
      expect(ctx.left('sumitexProjectPermissions')).toEqual([
        String(oid('72')),
        String(oid('73')),
      ])
    })

    it('leaves nothing to undo that would bring it back', function (ctx) {
      expect(ctx.left('sumitexShareUndo')).toEqual([String(oid('63'))])
      const deleted = ctx.cols.sumitexDeletedFolders.docs
      expect(ids(deleted)).not.toContain(String(oid('f8')))
      const bobs = deleted.find(row => row._id.equals(oid('f9')))
      expect(ids(bobs.grants)).toEqual([String(oid('97'))])
    })

    it('keeps its folders without the date that expires them', function (ctx) {
      const kept = ctx.cols.sumitexDeletedFolders.docs.filter(row => row.with_account)
      expect(ids(kept)).toEqual(ids([{ _id: PAPERS }, { _id: DRAFTS }]))
      for (const row of kept) expect(row).not.toHaveProperty('deleted_at')
    })

    it('tells the editors open now', function (ctx) {
      expect(ctx.withLiveAccess.mock.calls.map(call => call[0])).toEqual([
        { userId: String(ALICE), ownerId: String(ALICE) },
      ])
    })
  })

  describe('deleted, but only at the second try', function () {
    it('keeps what was there at the first', async function (ctx) {
      const { sumitexFolders: folders } = ctx.cols
      const deleteMany = folders.deleteMany
      folders.deleteMany = async () => {
        throw new Error('connection lost')
      }
      await expect(ctx.accounts.accountDeleted(ALICE)).to.be.rejectedWith('lost')
      expect(ctx.left('sumitexFolders')).toHaveLength(3)
      folders.deleteMany = deleteMany
      await ctx.accounts.accountDeleted(ALICE)
      const drafts = ctx.cols.sumitexDeletedFolders.docs.find(row =>
        row._id.equals(DRAFTS)
      )
      expect(ids(drafts.items)).toEqual([String(oid('e1'))])
    })
  })

  describe('restored', function () {
    beforeEach(async function (ctx) {
      await ctx.accounts.accountDeleted(ALICE)
      ctx.deleteProjects()
    })

    it('brings back its folders, with its own projects only', async function (ctx) {
      ctx.restoreProjects()
      await ctx.accounts.accountRestored(String(ALICE))
      expect(ctx.left('sumitexFolders')).toHaveLength(3)
      const drafts = ctx.cols.sumitexFolders.docs.find(f => f._id.equals(DRAFTS))
      expect(drafts.parent_id).toEqual(PAPERS)
      expect(ctx.left('sumitexFolderItems')).toEqual([
        String(oid('e1')),
        String(oid('e4')),
      ])
    })

    it('brings back who it shared them with, not what others shared', async function (ctx) {
      ctx.restoreProjects()
      await ctx.accounts.accountRestored(ALICE)
      expect(ctx.left('sumitexFolderGrants')).toEqual(
        ['91', '92', '94', '95'].map(id => String(oid(id)))
      )
      expect(ctx.left('sumitexProjectPermissions')).not.toContain(String(oid('71')))
      expect(ctx.left('sumitexStars')).toContain(String(oid('81')))
    })

    it('leaves out a project that could not be restored', async function (ctx) {
      await ctx.accounts.accountRestored(ALICE)
      expect(ctx.left('sumitexFolders')).toHaveLength(3)
      expect(ctx.left('sumitexFolderItems')).toEqual([String(oid('e4'))])
    })

    it('does not bring back someone whose account went since', async function (ctx) {
      await ctx.accounts.accountDeleted(BOB)
      await ctx.accounts.accountRestored(ALICE)
      expect(ctx.left('sumitexFolderGrants')).not.toContain(String(oid('91')))
      expect(ctx.left('sumitexFolderGrants')).toContain(String(oid('92')))
    })

    it('keeps nothing after, and does nothing twice', async function (ctx) {
      await ctx.accounts.accountRestored(ALICE)
      expect(ctx.cols.sumitexDeletedFolders.docs.some(r => r.with_account)).toBe(false)
      const before = ctx.left('sumitexFolders')
      await ctx.accounts.accountRestored(ALICE)
      expect(ctx.left('sumitexFolders')).toEqual(before)
    })
  })

  describe('purged', function () {
    // Every row that names the account, in any collection
    const naming = cols =>
      Object.entries(cols).flatMap(([name, col]) =>
        col.docs
          .filter(doc => JSON.stringify(doc).includes(String(ALICE)))
          .map(() => name)
      )

    it('keeps nothing of the account', async function (ctx) {
      await ctx.accounts.accountDeleted(ALICE)
      await ctx.accounts.accountPurged(String(ALICE))
      expect(naming(ctx.cols)).toEqual([])
      expect(ctx.left('sumitexFolders')).toEqual([String(TEAM)])
    })

    it('leaves everyone else’s', async function (ctx) {
      await ctx.accounts.accountDeleted(ALICE)
      await ctx.accounts.accountPurged(ALICE)
      for (const name of PERSONAL) expect(ctx.left(name)).toHaveLength(1)
      expect(ctx.left('sumitexStars')).toEqual([String(oid('82'))])
      const [bobs] = ctx.cols.sumitexDeletedFolders.docs
      expect(ids(bobs.stars)).toEqual([String(oid('85'))])
    })

    it('tidies up an account deleted before this did', async function (ctx) {
      await ctx.accounts.accountPurged(ALICE)
      expect(naming(ctx.cols)).toEqual([])
    })

    it('never touches an account that is alive', async function (ctx) {
      const before = JSON.stringify(ctx.cols)
      await ctx.accounts.accountPurged(BOB)
      expect(JSON.stringify(ctx.cols)).toBe(before)
      expect(ctx.left('sumitexFolders')).toContain(String(TEAM))
    })
  })
})
