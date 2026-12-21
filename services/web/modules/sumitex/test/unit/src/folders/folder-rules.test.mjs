import { describe, it, expect } from 'vitest'
import {
  MAX_FOLDER_DEPTH,
  UNTITLED_FOLDER,
  FolderRuleError,
  checkParent,
  cleanColor,
  cleanName,
  copyName,
  dashboardView,
  hasProjectAccess,
  placement,
  planMigration,
  removal,
  safeFileName,
  zipPaths,
} from '../../../../app/src/folders/folder-rules.mjs'

const ALICE = 'a00000000000000000000001'
const BOB = 'b00000000000000000000002'
const id = n => n.toString(16).padStart(24, '0')

// A chain of folders 1 → 2 → … → n
const chain = n =>
  Array.from({ length: n }, (_, i) => ({
    _id: id(i + 1),
    owner_id: ALICE,
    parent_id: i ? id(i) : null,
  }))

const kindOf = fn => {
  try {
    fn()
  } catch (err) {
    return err instanceof FolderRuleError ? err.kind : 'other'
  }
  return null
}

describe('folder rules', function () {
  describe('names and colours', function () {
    it('trims names and cuts them to 50 characters', function () {
      expect(cleanName('  Papers ')).toBe('Papers')
      expect(cleanName('x'.repeat(80))).toHaveLength(50)
    })

    it('refuses an empty name', function () {
      expect(kindOf(() => cleanName('   '))).toBe('invalid')
      expect(kindOf(() => cleanName(null))).toBe('invalid')
    })

    it('accepts the colours tags accept, or none', function () {
      expect(cleanColor('#aabbcc')).toBe('#aabbcc')
      expect(cleanColor('hsl(120, 70%, 45%)')).toBe('hsl(120, 70%, 45%)')
      expect(cleanColor('')).toBe(undefined)
      expect(kindOf(() => cleanColor('red'))).toBe('invalid')
    })
  })

  describe('checkParent', function () {
    it('allows the top, and a known parent', function () {
      const folders = chain(2)
      expect(kindOf(() => checkParent(folders, null, null))).toBe(null)
      expect(kindOf(() => checkParent(folders, null, id(2)))).toBe(null)
    })

    it('refuses an unknown parent', function () {
      expect(kindOf(() => checkParent(chain(1), null, id(9)))).toBe('not_found')
    })

    it('refuses a folder inside itself or its own subfolder', function () {
      const folders = chain(3)
      expect(kindOf(() => checkParent(folders, id(1), id(1)))).toBe('invalid')
      expect(kindOf(() => checkParent(folders, id(1), id(3)))).toBe('invalid')
    })

    it(`refuses a tree deeper than ${MAX_FOLDER_DEPTH} levels`, function () {
      const folders = chain(MAX_FOLDER_DEPTH)
      expect(
        kindOf(() => checkParent(folders, null, id(MAX_FOLDER_DEPTH)))
      ).toBe('invalid')
      // Moving a two-level folder under level 4 makes six
      const other = [
        ...folders,
        { _id: id(20), owner_id: ALICE, parent_id: null },
        { _id: id(21), owner_id: ALICE, parent_id: id(20) },
      ]
      expect(kindOf(() => checkParent(other, id(20), id(4)))).toBe('invalid')
      expect(kindOf(() => checkParent(other, id(20), id(3)))).toBe(null)
    })
  })

  describe('placement and removal', function () {
    const base = { userId: ALICE, folderOwnerId: ALICE, folderId: id(1) }

    it("moves the owner's project home", function () {
      expect(placement({ ...base, ownerId: ALICE, homeId: null })).toBe('home')
      expect(placement({ ...base, ownerId: ALICE, homeId: id(2) })).toBe('home')
      expect(placement({ ...base, ownerId: ALICE, homeId: id(1) })).toBe('none')
    })

    it("adds a shortcut to someone else's project", function () {
      expect(placement({ ...base, ownerId: BOB, homeId: id(2) })).toBe('shortcut')
      expect(
        placement({ ...base, ownerId: BOB, homeId: null, shortcutHere: true })
      ).toBe('none')
      expect(placement({ ...base, ownerId: BOB, homeId: id(1) })).toBe('none')
    })

    it('takes a shortcut out, and any project living there', function () {
      expect(removal({ ...base, ownerId: BOB, shortcutHere: true })).toBe(
        'unshortcut'
      )
      expect(removal({ ...base, ownerId: ALICE, homeId: id(1) })).toBe('unhome')
      expect(removal({ ...base, ownerId: BOB, homeId: id(1) })).toBe('unhome')
      expect(removal({ ...base, ownerId: ALICE, homeId: id(2) })).toBe('none')
    })
  })

  describe('dashboardView', function () {
    it('lists homes and shortcuts in the tag shape', function () {
      const view = dashboardView(
        [
          { _id: id(1), owner_id: ALICE, name: 'A', color: '#112233' },
          { _id: id(2), owner_id: ALICE, name: 'B', parent_id: id(1) },
        ],
        [
          { folder_id: id(1), project_id: 'p1', kind: 'home' },
          { folder_id: id(1), project_id: 'p2', kind: 'shortcut' },
          { folder_id: id(9), project_id: 'p3', kind: 'home' },
        ]
      )
      expect(view).toEqual([
        {
          _id: id(1),
          user_id: ALICE,
          name: 'A',
          color: '#112233',
          parent_id: null,
          project_ids: ['p1', 'p2'],
          shortcut_ids: ['p2'],
        },
        {
          _id: id(2),
          user_id: ALICE,
          name: 'B',
          parent_id: id(1),
          project_ids: [],
          shortcut_ids: [],
        },
      ])
    })
  })

  describe('hasProjectAccess', function () {
    it('counts the owner, members and link users', function () {
      expect(hasProjectAccess({ owner_ref: ALICE }, ALICE)).toBe(true)
      expect(hasProjectAccess({ owner_ref: BOB, readOnly_refs: [ALICE] }, ALICE)).toBe(true)
      expect(
        hasProjectAccess({ owner_ref: BOB, tokenAccessReadAndWrite_refs: [ALICE] }, ALICE)
      ).toBe(true)
      expect(hasProjectAccess({ owner_ref: BOB }, ALICE)).toBe(false)
      expect(hasProjectAccess(undefined, ALICE)).toBe(false)
    })
  })

  describe('planMigration', function () {
    const projects = new Map([
      ['p1', { owner_ref: ALICE }],
      ['p2', { owner_ref: BOB, collaberator_refs: [ALICE] }],
      ['p3', { owner_ref: BOB }],
    ])

    it('turns tags into folders, homes and shortcuts', function () {
      const plan = planMigration({
        tags: [
          { _id: id(2), user_id: ALICE, name: 'Later', project_ids: ['p1'] },
          {
            _id: id(1),
            user_id: ALICE,
            name: ' ',
            color: 'not a colour',
            project_ids: ['p1', 'p2', 'p3', 'gone'],
          },
          { _id: id(3), user_id: ALICE, name: 'Child', parent_id: id(1) },
        ],
        projects,
      })
      expect(plan.folders).toEqual([
        { _id: id(1), owner_id: ALICE, name: UNTITLED_FOLDER, parent_id: null },
        { _id: id(2), owner_id: ALICE, name: 'Later', parent_id: null },
        { _id: id(3), owner_id: ALICE, name: 'Child', parent_id: id(1) },
      ])
      expect(plan.items).toEqual([
        // the oldest tag gets the home…
        { folder_id: id(1), project_id: 'p1', kind: 'home', user_id: ALICE },
        { folder_id: id(1), project_id: 'p2', kind: 'shortcut', user_id: ALICE },
        // …and the later one a shortcut
        { folder_id: id(2), project_id: 'p1', kind: 'shortcut', user_id: ALICE },
      ])
      expect(plan.skipped).toEqual({ deletedProject: 1, noAccess: 1, duplicate: 0 })
    })

    it("keeps one user's folders out of another's tree, and breaks loops", function () {
      const plan = planMigration({
        tags: [
          { _id: id(1), user_id: ALICE, name: 'A', parent_id: id(2) },
          { _id: id(2), user_id: ALICE, name: 'B', parent_id: id(1) },
          { _id: id(3), user_id: BOB, name: 'C', parent_id: id(1) },
        ],
        projects,
      })
      const parent = Object.fromEntries(plan.folders.map(f => [f._id, f.parent_id]))
      expect(parent[id(3)]).toBe(null)
      // a loop can't stay a loop
      expect(parent[id(1)] === id(2) && parent[id(2)] === id(1)).toBe(false)
    })

    it('changes nothing the second time', function () {
      const tags = [
        { _id: id(1), user_id: ALICE, name: 'A', project_ids: ['p1', 'p2'] },
        { _id: id(2), user_id: ALICE, name: 'B', project_ids: ['p1'] },
      ]
      const first = planMigration({ tags, projects })
      const second = planMigration({
        tags,
        projects,
        existingFolders: new Set(first.folders.map(f => f._id)),
        existingHomes: new Map(
          first.items
            .filter(i => i.kind === 'home')
            .map(i => [i.project_id, i.folder_id])
        ),
        existingShortcuts: new Set(
          first.items
            .filter(i => i.kind === 'shortcut')
            .map(i => `${i.folder_id}:${i.project_id}`)
        ),
      })
      expect(second.folders).toEqual([])
      expect(second.items).toEqual([])
    })
  })
})

describe('folders shared with people who add to them', function () {
  const facts = { folderOwnerId: ALICE, folderId: id(1), homeId: null, shortcutHere: false }

  it('take only their own projects', function () {
    expect(placement({ ...facts, userId: BOB, ownerId: BOB })).toBe('home')
    expect(placement({ ...facts, userId: BOB, ownerId: ALICE })).toBe('none')
  })

  it('let them, and the folder’s owner, take those out', function () {
    const bobs = { ...facts, ownerId: BOB, homeId: id(1) }
    expect(removal({ ...bobs, userId: BOB })).toBe('unhome')
    expect(removal({ ...bobs, userId: ALICE })).toBe('unhome')
    expect(removal({ ...bobs, userId: BOB, ownerId: ALICE })).toBe('forbidden')
    expect(removal({ ...facts, userId: BOB, ownerId: BOB, shortcutHere: true })).toBe('forbidden')
  })
})

describe('copies and downloads', function () {
  it('names a copy within the length allowed', function () {
    expect(copyName('Teaching')).toBe('Teaching (Copy)')
    expect(copyName('x'.repeat(50))).toHaveLength(50)
  })

  it('makes names safe in a zip', function () {
    expect(safeFileName('A/B: "C"?')).toBe('A_B_ _C__')
    expect(safeFileName('../..')).toBe('.._')
    expect(safeFileName('ends. ')).toBe('ends')
    expect(safeFileName('...')).toBe('Untitled')
    expect(safeFileName('Báo cáo tuần 1')).toBe('Báo cáo tuần 1')
  })

  it('puts each project in its folder, and tells same names apart', function () {
    const tree = [
      { _id: id(1), name: 'Teaching', parent_id: null },
      { _id: id(2), name: 'Week 1', parent_id: id(1) },
    ]
    const projects = [
      { _id: 'a', name: 'Lab', folder_id: id(2) },
      { _id: 'b', name: 'lab', folder_id: id(2) },
      { _id: 'c', name: 'week 1', folder_id: id(1) },
    ]
    expect(zipPaths(tree, id(1), projects)).toEqual({
      folders: ['Teaching', 'Teaching/Week 1'],
      projects: [
        { id: 'a', path: 'Teaching/Week 1/Lab' },
        { id: 'b', path: 'Teaching/Week 1/lab (2)' },
        { id: 'c', path: 'Teaching/week 1 (2)' },
      ],
    })
  })
})
