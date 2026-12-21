import { describe, it, expect } from 'vitest'
import {
  ShareRuleError,
  accessSignals,
  betterRole,
  chainOf,
  cleanEmails,
  cleanRole,
  livingIn,
  mayAdd,
  cleanAccess,
  permissionsOf,
  permissionsOnChain,
  privilegeOf,
  roleOnChain,
  sharedView,
} from '../../../../app/src/sharing/share-rules.mjs'
import {
  ROLE_PERMISSIONS,
  roleOf,
} from '../../../../../../app/src/Features/Authorization/ProjectPermissions.mjs'

const EDITOR = ROLE_PERMISSIONS.editor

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
    expect(privilegeOf(permissionsOf({ role: 'viewer' }))).toBe('readOnly')
    expect(privilegeOf(permissionsOf({ role: 'reviewer' }))).toBe('review')
    expect(privilegeOf(permissionsOf({ role: 'editor' }))).toBe('readAndWrite')
    expect(privilegeOf(null)).toBe(null)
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
    expect(Object.fromEntries([...projects].map(([id, p]) => [id, roleOf(p.permissions)]))).toEqual({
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
    expect(projects.get('p5')).toEqual({ permissions: EDITOR, ownerId: CAROL })
  })

  it('marks a folder new until it is opened, older grants never', function () {
    const isNew = grants =>
      sharedView({ userId: BOB, grants, folders, homes }).folders.find(
        f => f._id === TEACHING
      ).shared.is_new
    const invited = { folder_id: TEACHING, role: 'viewer', seen: false }
    expect(isNew([invited])).toBe(true)
    expect(isNew([{ folder_id: TEACHING, role: 'viewer' }])).toBeUndefined()
    // had it by its link already
    expect(isNew([invited, { folder_id: TEACHING, role: 'viewer' }])).toBeUndefined()
  })
})

describe('accessSignals', function () {
  const editor = (userId, level, projectId = 'p1') => ({ projectId, userId, level })
  const REMOVED = 'userRemovedFromProject'
  const CHANGED = 'project:collaboratorAccessLevel:changed'

  it('says nothing to those whose access is the same', function () {
    const same = [editor('bob', 'readOnly'), editor('anonymous-user', 'tok:viewer')]
    expect(accessSignals(same, same)).toEqual([])
  })

  it('sends away who lost it, and reconnects who has another role', function () {
    expect(
      accessSignals(
        [editor('bob', 'readAndWrite'), editor('carol', 'readAndWrite')],
        [editor('bob', false), editor('carol', 'readOnly')]
      )
    ).toEqual([
      { projectId: 'p1', message: REMOVED, payload: 'bob' },
      { projectId: 'p1', message: CHANGED, payload: { userId: 'carol' } },
    ])
  })

  it('keeps projects apart', function () {
    expect(
      accessSignals(
        [editor('bob', 'readOnly', 'p1'), editor('bob', 'readOnly', 'p2')],
        [editor('bob', 'readOnly', 'p1'), editor('bob', false, 'p2')]
      ).map(signal => signal.projectId)
    ).toEqual(['p2'])
  })

  it('has visitors without an account reconnect, never "removed"', function () {
    expect(
      accessSignals([editor('anonymous-user', 'tok:viewer')], [editor('anonymous-user', false)])
    ).toEqual([
      { projectId: 'p1', message: CHANGED, payload: { userId: 'anonymous-user' } },
    ])
  })

  it('checks again anyone it knew nothing about', function () {
    expect(
      accessSignals([], [editor('bob', 'readOnly'), editor('carol', false)]).map(s => s.message)
    ).toEqual([CHANGED, REMOVED])
  })
})

describe('who may add to a folder shared with them', function () {
  const grant = (role, folder = TEACHING) => ({ folder_id: folder, role, user_id: BOB })
  const chain = [{ _id: DRAFTS }, { _id: TEACHING }]

  it('its editors, also through a folder above', function () {
    expect(mayAdd(chain, [grant('editor')])).toBe(true)
    expect(mayAdd(chain, [grant('viewer')])).toBe(false)
    expect(mayAdd(chain, [])).toBe(false)
  })

  it('not where its owner turned that off, or above it', function () {
    const off = { editors_add: false }
    expect(mayAdd([{ ...chain[0], ...off }, chain[1]], [grant('editor')])).toBe(false)
    expect(mayAdd([chain[0], { ...chain[1], ...off }], [grant('editor')])).toBe(false)
  })
})

describe('livingIn', function () {
  const tree = [
    { _id: TEACHING, owner_id: ALICE, parent_id: null },
    { _id: DRAFTS, owner_id: ALICE, parent_id: TEACHING },
  ]
  const home = (project, owner) => ({
    folder_id: DRAFTS,
    project_id: project,
    owner_id: owner,
  })
  const homes = [home('hers', ALICE), home('bobs', BOB), home('carols', CAROL), home('gone', null)]
  const ids = grants => livingIn(homes, tree, grants).map(h => h.project_id)

  it('keeps the owner’s projects, and those of people who have the folder', function () {
    const bob = { folder_id: TEACHING, user_id: BOB, role: 'editor' }
    expect(ids([bob])).toEqual(['hers', 'bobs'])
    // made a viewer: what they added stays shared until they lose the folder
    expect(ids([{ ...bob, role: 'viewer' }])).toEqual(['hers', 'bobs'])
    expect(ids([])).toEqual(['hers'])
  })
})

describe('sharedView in a team folder', function () {
  const tree = [
    { _id: TEACHING, owner_id: ALICE, parent_id: null, name: 'Teaching' },
    { _id: DRAFTS, owner_id: ALICE, parent_id: TEACHING, name: 'Drafts', created_by: BOB },
  ]
  const homes = [
    { folder_id: TEACHING, project_id: 'p1', owner_id: ALICE },
    { folder_id: TEACHING, project_id: 'p2', owner_id: BOB },
    { folder_id: TEACHING, project_id: 'p3', owner_id: CAROL },
  ]
  const view = role =>
    sharedView({
      userId: BOB,
      grants: [{ folder_id: TEACHING, role }],
      folders: tree,
      homes,
    })

  it('shows everything in it, and shares what isn’t theirs already', function () {
    const { folders: shared, projects } = view('editor')
    expect(shared.find(f => f._id === TEACHING).project_ids).toEqual(['p1', 'p2', 'p3'])
    expect([...projects]).toEqual([
      ['p1', { permissions: EDITOR, ownerId: ALICE }],
      ['p3', { permissions: EDITOR, ownerId: CAROL }],
    ])
  })

  it('says what they may add, and which folders they made', function () {
    const editor = view('editor').folders
    expect(editor.every(f => f.shared.can_add)).toBe(true)
    expect(editor.map(f => Boolean(f.shared.made_by_you))).toEqual(
      editor.map(f => f._id === DRAFTS)
    )
    expect(view('viewer').folders.some(f => f.shared.can_add || f.shared.made_by_you)).toBe(false)
  })
})

describe('single permissions', function () {
  const own = (permissions, folder = TEACHING) => ({
    folder_id: folder,
    role: 'editor',
    permissions,
  })

  it('keeps a set that is just a role as that role', function () {
    expect(cleanAccess({ permissions: [...EDITOR].reverse() })).toEqual({
      role: 'editor',
    })
    expect(cleanAccess({ role: 'reviewer' })).toEqual({ role: 'reviewer' })
    expect(cleanAccess({ permissions: ['upload', 'edit'] })).toEqual({
      role: 'editor',
      permissions: ['edit', 'review', 'upload'],
    })
    expect(() => cleanAccess({ permissions: ['fly'] })).toThrow(ShareRuleError)
    expect(() => cleanAccess({})).toThrow(ShareRuleError)
  })

  it('takes all that the grants on the way up give', function () {
    const grants = [own(['upload']), own(['delete'], PAPERS), own(['share'], CAROLS)]
    expect(permissionsOnChain([TEACHING, PAPERS], grants)).toEqual([
      'upload',
      'delete',
    ])
    expect(permissionsOnChain([OLD], grants)).toBe(null)
  })

  it('lets someone add by that permission, not by their role', function () {
    const chain = [{ _id: TEACHING }]
    expect(mayAdd(chain, [own(['edit'])])).toBe(false)
    expect(mayAdd(chain, [own(['add'])])).toBe(true)
  })
})
