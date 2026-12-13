import { describe, expect, it } from 'vitest'
import {
  DriveRuleError,
  MAX_RECENT,
  cleanStarRequest,
  driveView,
} from '../../../../app/src/drive/drive-rules.mjs'

const A = 'a'.repeat(24)
const B = 'b'.repeat(24)

describe('cleanStarRequest', function () {
  it('accepts projects and folders, and drops repeats', function () {
    expect(
      cleanStarRequest({ kind: 'project', ids: [A, A, B], starred: true })
    ).toEqual({ kind: 'project', ids: [A, B], starred: true })
    expect(
      cleanStarRequest({ kind: 'folder', ids: [A], starred: false })
    ).toEqual({ kind: 'folder', ids: [A], starred: false })
  })

  it('refuses anything else', function () {
    const bad = [
      undefined,
      { kind: 'file', ids: [A], starred: true },
      { kind: 'project', ids: [], starred: true },
      { kind: 'project', ids: ['nope'], starred: true },
      { kind: 'project', ids: [{ $gt: '' }], starred: true },
      { kind: 'project', ids: [A], starred: 'yes' },
      { kind: 'project', ids: Array(1001).fill(A), starred: true },
    ]
    for (const body of bad) {
      expect(() => cleanStarRequest(body)).toThrow(DriveRuleError)
    }
  })
})

describe('driveView', function () {
  it('groups stars by kind and lists opens newest first', function () {
    const view = driveView(
      [
        { kind: 'project', item_id: A },
        { kind: 'folder', item_id: B },
        { kind: 'other', item_id: B },
      ],
      [
        { project_id: A, opened_at: new Date('2026-01-01') },
        { project_id: B, opened_at: new Date('2026-02-01') },
      ]
    )
    expect(view.stars).toEqual({ project: [A], folder: [B] })
    expect(view.recent.map(open => open.project_id)).toEqual([B, A])
    expect(view.recent[0].opened_at).toBe('2026-02-01T00:00:00.000Z')
  })

  it(`keeps at most ${MAX_RECENT} opens`, function () {
    const opens = Array.from({ length: MAX_RECENT + 5 }, (_, i) => ({
      project_id: A,
      opened_at: new Date(2026, 0, 1, 0, i),
    }))
    expect(driveView([], opens).recent).toHaveLength(MAX_RECENT)
  })
})
