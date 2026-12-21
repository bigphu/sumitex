import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  FULL_ACCESS,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  cleanPermissions,
  isPlainRole,
  levelOf,
  permissionsOfLevel,
  readNeeds,
  roleOf,
  writeNeeds,
} from '../../../../../../app/src/Features/Authorization/ProjectPermissions.mjs'
import * as browser from '../../../../frontend/js/sharing/permissions'

const req = (method, path) => ({ method, route: { path } })

describe('project permissions', function () {
  it('has the same list and roles in the browser', function () {
    expect(browser.PERMISSIONS).toEqual(PERMISSIONS)
    expect(browser.ROLE_PERMISSIONS).toEqual(ROLE_PERMISSIONS)
  })

  it('says in words how someone differs from their role', function () {
    const editor = ROLE_PERMISSIONS.editor
    const says = browser.describePermissions
    expect(says(editor)).toBe('Editor')
    expect(says(editor.filter(p => p !== 'delete'))).toBe('Editor, but can’t delete files')
    expect(says(['upload', 'delete', 'download'])).toBe(
      'Viewer who can also add files and delete files'
    )
    expect(says(['review', 'share'])).toBe(
      'Reviewer who can also share, but can’t download'
    )
  })

  it('gives each of Overleaf’s levels its role, and back', function () {
    for (const level of ['readOnly', 'review', 'readAndWrite']) {
      expect(levelOf(permissionsOfLevel(level))).toBe(level)
    }
    expect(permissionsOfLevel('owner')).toEqual(PERMISSIONS)
    expect(permissionsOfLevel(false)).toEqual([])
    expect(roleOf(['upload', 'delete'])).toBe('viewer')
  })

  it('knows a plain role, whatever the order', function () {
    expect(isPlainRole(['download'])).toBe(true)
    expect(isPlainRole(['download', 'share'])).toBe(false)
    expect(isPlainRole(ROLE_PERMISSIONS.editor.filter(p => p !== 'add'))).toBe(false)
    expect(isPlainRole(ROLE_PERMISSIONS.editor.filter(p => p !== 'add'), ['add'])).toBe(true)
  })

  it('counts suggesting as part of editing', function () {
    expect(cleanPermissions(['edit'])).toEqual(['edit', 'review'])
    expect(cleanPermissions(['nope'])).toBe(null)
    expect(cleanPermissions('edit')).toBe(null)
  })

  it('knows what a request needs by its route', function () {
    expect(writeNeeds(req('POST', '/Project/:Project_id/upload'))).toEqual(['upload'])
    expect(
      writeNeeds(req('POST', '/project/:Project_id/:entity_type/:entity_id/rename'))
    ).toEqual(['organize'])
    expect(writeNeeds(req('DELETE', '/project/:Project_id/doc/:entity_id'))).toEqual([
      'delete',
    ])
    // (deletes the file, then writes the old one)
    expect(writeNeeds(req('POST', '/project/:project_id/revert_file'))).toContain('delete')
    expect(readNeeds(req('GET', '/Project/:Project_id/download/zip'))).toEqual([
      'download',
    ])
    expect(readNeeds(req('GET', '/Project/:Project_id/file/:File_id'))).toEqual([])
  })

  it('asks for everything where a route isn’t known', function () {
    expect(writeNeeds(req('POST', '/project/:project_id/github-sync/pull'))).toEqual(
      FULL_ACCESS
    )
    expect(writeNeeds({ method: 'POST' })).toEqual(FULL_ACCESS)
  })

  // A route renamed upstream would quietly ask for something else
  it('lists only routes that exist', function () {
    const root = new URL('../../../../../../', import.meta.url)
    const files = [
      'app/src/router.mjs',
      'app/src/Features/Editor/EditorRouter.mjs',
      'app/src/Features/Uploads/UploadsRouter.mjs',
      'app/src/Features/LinkedFiles/LinkedFilesRouter.mjs',
      'app/src/Features/History/HistoryRouter.mjs',
      'modules/track-changes/app/src/TrackChangesRouter.mjs',
      'modules/template-gallery/app/src/Router.mjs',
      'modules/dropbox/app/src/DropboxRouter.mjs',
      'modules/sumitex/app/src/ThumbnailRouter.mjs',
    ]
    const shape = path => path.toLowerCase().replace(/:[a-z_0-9]+(\([^)]*\))?/g, ':')
    const routes = new Set(
      files.flatMap(file =>
        [...readFileSync(new URL(file, root), 'utf8').matchAll(/'(\/[^']+)'/g)].map(
          match => shape(match[1])
        )
      )
    )
    const listed = [
      ...readFileSync(
        new URL('app/src/Features/Authorization/ProjectPermissions.mjs', root),
        'utf8'
      ).matchAll(/'(?:GET|POST|DELETE) (\/[^']+)'/g),
    ].map(match => match[1])
    expect(listed.length).toBeGreaterThan(20)
    expect(listed.filter(path => !routes.has(path))).toEqual([])
  })
})
