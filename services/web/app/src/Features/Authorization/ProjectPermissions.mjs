/**
 * SumiTeX: what someone may do in a project, one permission at a time.
 *
 * Overleaf knows three levels (viewer, reviewer, editor). Here a level is a
 * set of permissions, and the owner can switch single ones on or off for a
 * person, in a project or in a shared dashboard folder:
 *
 * - edit:     change the text (Overleaf's "readAndWrite")
 * - review:   suggest changes (its "review"); editing includes it
 * - upload:   make and upload files and folders, link files
 * - delete:   delete files, or replace one by uploading over it
 * - organize: rename and move files
 * - download: take a copy: zip, "Make a copy", git, Dropbox, templates
 * - add:      put projects and folders in a shared dashboard folder
 * - share:    let others in, with what they may do themselves at most
 *
 * Reading is having access at all. Without `download` the text can still be
 * read, file by file; it only stops taking the project away whole.
 *
 * Real-time enforces the level (edit, review); the web service the rest:
 * AuthorizationMiddleware asks here what a request needs. The database is
 * modules/sumitex/app/src/sharing/. The same list for the browser:
 * modules/sumitex/frontend/js/sharing/permissions.ts.
 */
import PrivilegeLevels from './PrivilegeLevels.mjs'

export const PERMISSIONS = [
  'edit',
  'review',
  'upload',
  'delete',
  'organize',
  'download',
  'add',
  'share',
]

/** The roles to start from. Sharing is only given on purpose. */
export const ROLE_PERMISSIONS = {
  viewer: ['download'],
  reviewer: ['review', 'download'],
  editor: ['edit', 'review', 'upload', 'delete', 'organize', 'download', 'add'],
}

const LEVEL_ROLE = {
  [PrivilegeLevels.READ_ONLY]: 'viewer',
  [PrivilegeLevels.REVIEW]: 'reviewer',
  [PrivilegeLevels.READ_AND_WRITE]: 'editor',
}

/** In order, each once, or null when it is no list of permissions */
export function cleanPermissions(list) {
  if (!Array.isArray(list)) return null
  if (list.some(item => !PERMISSIONS.includes(item))) return null
  const has = new Set(list)
  if (has.has('edit')) has.add('review')
  return PERMISSIONS.filter(item => has.has(item))
}

export function unite(...lists) {
  const has = new Set(lists.flatMap(list => list ?? []))
  return PERMISSIONS.filter(item => has.has(item))
}

/** Does `has` hold all of `needs`? */
export const holds = (has, needs) => needs.every(item => has.includes(item))

/** The role with these permissions' level: what it is called, and stored as */
export function roleOf(permissions) {
  if (permissions.includes('edit')) return 'editor'
  return permissions.includes('review') ? 'reviewer' : 'viewer'
}

/** Are they exactly their role's? (`ignore`: not told apart by these) */
export function isPlainRole(permissions, ignore = []) {
  const rest = list => list.filter(item => !ignore.includes(item)).join()
  return rest(unite(permissions)) === rest(ROLE_PERMISSIONS[roleOf(permissions)])
}

/** Overleaf's privilege level for a set of permissions */
export function levelOf(permissions) {
  const role = roleOf(permissions)
  return Object.keys(LEVEL_ROLE).find(level => LEVEL_ROLE[level] === role)
}

/** What a level gives when nothing else is said */
export function permissionsOfLevel(level) {
  if (level === PrivilegeLevels.OWNER) return PERMISSIONS
  return ROLE_PERMISSIONS[LEVEL_ROLE[level]] ?? []
}

/** Everything a sync does: it takes the files, and writes them all back */
export const FULL_ACCESS = ['edit', 'upload', 'delete', 'organize', 'download']

// Routes behind ensureUserCanWriteProjectContent; one that isn't here (a new
// one, or a sync's) needs FULL_ACCESS
const WRITE_ROUTES = {
  'POST /project/:/doc': ['upload'],
  'POST /project/:/folder': ['upload'],
  'POST /project/:/upload': ['upload'],
  'POST /project/:/linked_file': ['upload'],
  'POST /project/:/linked_file/:/refresh': ['upload'],
  'POST /project/:/:/:/rename': ['organize'],
  'POST /project/:/:/:/move': ['organize'],
  'DELETE /project/:/file/:': ['delete'],
  'DELETE /project/:/doc/:': ['delete'],
  'DELETE /project/:/folder/:': ['delete'],
  // Brings back a deleted file; puts back a file, or all, as it was
  'POST /project/:/restore_file': ['upload'],
  'POST /project/:/revert_file': ['edit', 'upload', 'delete'],
  'POST /project/:/revert-project': ['edit', 'upload', 'delete', 'organize'],
  'POST /project/:/track_changes': ['edit'],
  'POST /project/:/doc/:/changes/accept': ['edit'],
  'POST /sumitex/project/:/thumbnail': ['edit'],
}

// Routes behind ensureUserCanReadProject that hand out the whole project
const COPY_ROUTES = new Set([
  'GET /project/:/download/zip',
  'GET /project/download/zip',
  'GET /project/:/version/:/zip',
  'GET /project/:/download/conversion/:',
  'GET /project/:/download/conversion/:/:/build/:/output/:',
  'POST /project/:/clone',
  'POST /template/new/:',
  'POST /project/:/dropbox/sync-now',
])

/** "POST /project/:/doc" for a request's route, whatever its names */
export function routeKey(req) {
  const path = String(req?.route?.path ?? '')
    .toLowerCase()
    .replace(/:[a-z_0-9]+(\([^)]*\))?/g, ':')
  return `${req?.method} ${path}`
}

export const writeNeeds = req => WRITE_ROUTES[routeKey(req)] ?? FULL_ACCESS

export const readNeeds = req =>
  COPY_ROUTES.has(routeKey(req)) ? ['download'] : []
