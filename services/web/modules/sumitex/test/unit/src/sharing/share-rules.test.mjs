import { describe, it, expect } from 'vitest'
import {
  ShareRuleError,
  betterRole,
  chainOf,
  cleanEmails,
  cleanRole,
  privilegeOf,
  roleOnChain,
  sharedView,
} from '../../../../app/src/sharing/share-rules.mjs'

const ALICE = 'a00000000000000000000001'
const BOB = 'b00000000000000000000002'
const CAROL = 'c00000000000000000000003'

// Alice's tree: Papers > Drafts > Old; Teaching at the top
const PAPERS = 'f00000000000000000000001'
const DRAFTS = 'f00000000000000000000002'
const OLD = 'f00000000000000000000003'
const TEACHING = 'f00000000000000000000004'
// Carol's folder
const CAROLS = 'f00000000000000000000005'

const folders = [
  { _id: PAPERS, owner_id: ALICE, name: 'Papers', parent_id: null },
  { _id: DRAFTS, owner_id: ALICE, name: 'Drafts', parent_id: PAPERS },
  { _id: OLD, owner_id: ALICE, name: 'Old', parent_id: DRAFTS },
  { _id: TEACHING, owner_id: ALICE, name: 'Teaching', parent_id: null },
  { _id: CAROLS, owner_id: CAROL, name: 'Carol', parent_id: null },
]
const parents = new Map(folders.map(f => [f._id, f.parent_id]))

describe('roles', function () {
  it('takes the better role', function () {
    expect(betterRole(null, 'viewer')).toBe('viewer')
    expect(betterRole('editor', 'viewer')).toBe('editor')
    expect(betterRole('viewer', 'editor')).toBe('editor')
    expect(betterRole(null, null)).toBe(null)
  })

  it("maps roles to Overleaf's privilege levels", function () {
    expect(privilegeOf('viewer')).toBe('readOnly')
    expect(privilegeOf('editor')).toBe('readAndWrite')
    expect(privilegeOf('owner')).toBe(null)
  })

  it('accepts only viewer and editor', function () {
    expect(cleanRole('editor')).toBe('editor')
    expect(() => cleanRole('owner')).toThrow(ShareRuleError)
  })
})

describe('cleanEmails', function () {
  it('trims, lowers and removes repeats', function () {
    expect(cleanEmails([' Bob@Example.com', 'bob@example.com', 'c@d.e'])).toEqual([
      'bob@example.com',
      'c@d.e',
    ])
  })

  it('refuses nothing, too many, or a bad address', function () {
    expect(() => cleanEmails([])).toThrow(ShareRuleError)
    expect(() => cleanEmails(Array(51).fill('a@b.c'))).toThrow(ShareRuleError)
    expect(() => cleanEmails(['not an email'])).toThrow(/not an email/i)
  })
})

describe('chainOf and roleOnChain', function () {
  it('walks up from a folder to the top', function () {
    expect(chainOf(parents, OLD)).toEqual([OLD, DRAFTS, PAPERS])
    expect(chainOf(parents, 'f00000000000000000000099')).toEqual([])
  })

  it('stops on a loop', function () {
    const loop = new Map([
      ['x', 'y'],
      ['y', 'x'],
    ])
    expect(chainOf(loop, 'x')).toEqual(['x', 'y'])
  })

  it('gives the best grant anywhere above', function () {
    const grants = [
      { folder_id: PAPERS, role: 'viewer' },
      { folder_id: DRAFTS, role: 'editor' },
    ]
    expect(roleOnChain(chainOf(parents, OLD), grants)).toBe('editor')
    expect(roleOnChain(chainOf(parents, PAPERS), grants)).toBe('viewer')
    expect(roleOnChain(chainOf(parents, TEACHING), grants)).toBe(null)
  })
})

describe('sharedView', function () {
  const homes = [
    { folder_id: PAPERS, project_id: 'p1' },
    { folder_id: DRAFTS, project_id: 'p2' },
    { folder_id: OLD, project_id: 'p3' },
    { folder_id: TEACHING, project_id: 'p4' },
    { folder_id: CAROLS, project_id: 'p5' },
  ]

  it('shares the whole tree below a folder, with roles passed down', function () {
    const { folders: shared, projects } = sharedView({
      userId: BOB,
      grants: [
        { folder_id: PAPERS, role: 'viewer' },
        { folder_id: OLD, role: 'editor' },
      ],
      folders,
      homes,
    })
    expect(shared.map(f => [f.name, f.parent_id, f.shared.role])).toEqual([
      ['Papers', null, 'viewer'],
      ['Drafts', PAPERS, 'viewer'],
      ['Old', DRAFTS, 'editor'],
    ])
    expect(Object.fromEntries([...projects].map(([id, p]) => [id, p.role]))).toEqual({
      p1: 'viewer',
      p2: 'viewer',
      p3: 'editor',
    })
    expect(projects.get('p1').ownerId).toBe(ALICE)
    expect(shared.every(f => f.user_id === ALICE && f.shortcut_ids.length === 0)).toBe(true)
  })

  it('puts a shared subfolder at the top when the folder above is not shared', function () {
    const { folders: shared } = sharedView({
      userId: BOB,
      grants: [{ folder_id: DRAFTS, role: 'editor' }],
      folders,
      homes,
    })
    expect(shared.map(f => [f.name, f.parent_id])).toEqual([
      ['Drafts', null],
      ['Old', DRAFTS],
    ])
  })

  it('ignores grants on your own folders and unknown roles', function () {
    const { folders: shared, projects } = sharedView({
      userId: ALICE,
      grants: [{ folder_id: PAPERS, role: 'editor' }, { folder_id: CAROLS, role: 'owner' }],
      folders,
      homes,
    })
    expect(shared).toEqual([])
    expect(projects.size).toBe(0)
  })

  it('keeps owners apart', function () {
    const { folders: shared, projects } = sharedView({
      userId: BOB,
      grants: [
        { folder_id: TEACHING, role: 'viewer' },
        { folder_id: CAROLS, role: 'editor' },
      ],
      folders,
      homes,
    })
    expect(shared.map(f => [f.name, f.user_id])).toEqual([
      ['Teaching', ALICE],
      ['Carol', CAROL],
    ])
    expect(projects.get('p5')).toEqual({ role: 'editor', ownerId: CAROL })
  })
})
