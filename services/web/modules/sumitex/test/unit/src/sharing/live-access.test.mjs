import { beforeEach, describe, expect, it, vi } from 'vitest'

const OWNER = 'a'.repeat(24)
const BOB = 'b'.repeat(24)
const CAROL = 'c'.repeat(24)
const MINE = '1'.repeat(24)
const OTHER = '2'.repeat(24)
const PATH = '../../../../../../app/src'

describe('live-access', function () {
  beforeEach(async function (ctx) {
    vi.resetModules()
    ctx.clients = [
      { project_id: MINE, user_id: OWNER },
      { project_id: MINE, user_id: BOB },
      { project_id: MINE, user_id: BOB }, // a second tab
      { project_id: MINE, user_id: CAROL },
      { project_id: OTHER, user_id: BOB }, // someone else's project
      {}, // still connecting
    ]
    ctx.levels = { [OWNER]: 'owner', [BOB]: 'readAndWrite', [CAROL]: 'readOnly' }
    ctx.link = false
    // others' projects in the owner's folder
    ctx.homes = []
    ctx.fetchJson = vi.fn(async () => ctx.clients)
    ctx.emit = vi.fn(async () => {})
    vi.doMock('@overleaf/settings', () => ({
      default: { apis: { realTime: { url: 'http://real-time:3026' } } },
    }))
    vi.doMock('@overleaf/logger', () => ({
      default: { warn: vi.fn(), error: vi.fn() },
    }))
    vi.doMock('@overleaf/fetch-utils', () => ({ fetchJson: ctx.fetchJson }))
    vi.doMock(`${PATH}/infrastructure/mongodb.mjs`, () => ({
      ObjectId: String,
      db: {
        projects: {
          find: query => ({
            toArray: async () =>
              query._id.$in
                .filter(id => String(id) === MINE)
                .map(_id => ({ _id })),
          }),
        },
      },
    }))
    vi.doMock(`${PATH}/Features/Authorization/AuthorizationManager.mjs`, () => ({
      default: {
        promises: {
          getPrivilegeLevelForProject: vi.fn(async userId => ctx.levels[userId]),
          getProjectPermissions: vi.fn(
            async userId => ctx.permissions?.[userId] ?? ['download']
          ),
        },
      },
    }))
    vi.doMock(`${PATH}/Features/Editor/EditorRealTimeController.mjs`, () => ({
      default: { emitToRoom: ctx.emit },
    }))
    vi.doMock('../../../../app/src/sharing/ShareManager.mjs', () => ({
      linksReaching: async () => ctx.link,
    }))
    vi.doMock('../../../../app/src/folders/FolderManager.mjs', () => ({
      items: async () => ({
        find: () => ({
          toArray: async () =>
            ctx.homes.map(id => ({ project_id: id, folder_id: 'folder' })),
        }),
      }),
      folders: async () => ({ distinct: async () => ['folder'] }),
    }))
    ctx.live = await import('../../../../app/src/sharing/live-access.mjs')
  })

  it('tells only the person whose access went, once', async function (ctx) {
    const result = await ctx.live.withLiveAccess({ ownerId: OWNER }, async () => {
      ctx.levels[BOB] = false
      return 'done'
    })
    expect(result).toBe('done')
    expect(ctx.emit.mock.calls).toEqual([[MINE, 'userRemovedFromProject', BOB]])
  })

  it('reconnects someone made a viewer', async function (ctx) {
    await ctx.live.withLiveAccess({ ownerId: OWNER }, async () => {
      ctx.levels[BOB] = 'readOnly'
    })
    expect(ctx.emit.mock.calls).toEqual([
      [MINE, 'project:collaboratorAccessLevel:changed', { userId: BOB }],
    ])
  })

  it('looks only at your own editors when you leave a folder', async function (ctx) {
    await ctx.live.withLiveAccess({ userId: BOB }, async () => {
      ctx.levels = {}
    })
    expect(ctx.emit.mock.calls.map(call => [call[0], call[2]])).toEqual([
      [MINE, BOB],
      [OTHER, BOB],
    ])
  })

  it('follows a project someone else had put in your folder', async function (ctx) {
    ctx.homes = [OTHER]
    ctx.clients = [
      { project_id: OTHER, user_id: OWNER },
      { project_id: OTHER, user_id: CAROL },
    ]
    ctx.levels = { [OWNER]: 'readAndWrite', [CAROL]: 'owner' }
    await ctx.live.withLiveAccess({ ownerId: OWNER }, async () => {
      ctx.homes = [] // taken out of it
      ctx.levels[OWNER] = false
    })
    expect(ctx.emit.mock.calls).toEqual([
      [OTHER, 'userRemovedFromProject', OWNER],
    ])
  })

  it('reconnects someone whose single permissions changed', async function (ctx) {
    ctx.clients = [{ project_id: MINE, user_id: BOB }]
    ctx.levels = { [BOB]: 'readAndWrite' }
    ctx.permissions = { [BOB]: ['edit', 'delete'] }
    await ctx.live.withLiveAccess({ ownerId: OWNER }, async () => {
      ctx.permissions[BOB] = ['edit']
    })
    expect(ctx.emit.mock.calls).toEqual([
      [MINE, 'project:collaboratorAccessLevel:changed', { userId: BOB }],
    ])
  })

  it('reconnects visitors when the link goes', async function (ctx) {
    ctx.clients = [{ project_id: MINE, user_id: 'anonymous-user' }]
    ctx.link = 'tok:viewer'
    await ctx.live.withLiveAccess({ ownerId: OWNER }, async () => {
      ctx.link = false
    })
    expect(ctx.emit.mock.calls).toEqual([
      [MINE, 'project:collaboratorAccessLevel:changed', { userId: 'anonymous-user' }],
    ])
  })

  it('still makes the change when real-time is down', async function (ctx) {
    ctx.fetchJson.mockRejectedValue(new Error('refused'))
    const change = vi.fn(async () => 'done')
    expect(await ctx.live.withLiveAccess({ ownerId: OWNER }, change)).toBe('done')
    expect(change).toHaveBeenCalledOnce()
    expect(ctx.emit).not.toHaveBeenCalled()
  })

  it('passes on the error of a change that fails', async function (ctx) {
    const failure = await ctx.live
      .withLiveAccess({ ownerId: OWNER }, async () => {
        throw new Error('no')
      })
      .catch(err => err.message)
    expect(failure).toBe('no')
    expect(ctx.emit).not.toHaveBeenCalled()
  })
})
