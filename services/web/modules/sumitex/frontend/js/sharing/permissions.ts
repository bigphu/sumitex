/**
 * What a person may do in a shared folder or project, one permission at a
 * time, for the Share popups, the editor and the dashboard. The server's
 * list, which decides: app/src/Features/Authorization/ProjectPermissions.mjs
 * (a test keeps the two the same).
 */
export type Permission =
  | 'edit'
  | 'review'
  | 'upload'
  | 'delete'
  | 'organize'
  | 'download'
  | 'add'
  | 'share'

export type Role = 'viewer' | 'reviewer' | 'editor'

export const PERMISSIONS: Permission[] = [
  'edit',
  'review',
  'upload',
  'delete',
  'organize',
  'download',
  'add',
  'share',
]

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  viewer: ['download'],
  reviewer: ['review', 'download'],
  editor: ['edit', 'review', 'upload', 'delete', 'organize', 'download', 'add'],
}

export const ROLE_NAMES: Record<Role, string> = {
  viewer: 'Viewer',
  reviewer: 'Reviewer',
  editor: 'Editor',
}

/** Overleaf's names for the roles, in a project */
export const LEVEL_ROLES = {
  readOnly: 'viewer',
  review: 'reviewer',
  readAndWrite: 'editor',
} as const satisfies Record<string, Role>

export const LABELS: Record<Permission, { label: string; hint?: string }> = {
  edit: { label: 'Edit text' },
  review: {
    label: 'Suggest changes',
    hint: 'An editor accepts or rejects them',
  },
  upload: { label: 'Upload and add files' },
  delete: { label: 'Delete files', hint: 'Or replace them by uploading' },
  organize: { label: 'Rename and move files' },
  download: {
    label: 'Download and copy',
    hint: 'Off: they can still read, and see the PDF',
  },
  add: { label: 'Add projects and folders', hint: 'What they add stays theirs' },
  share: {
    label: 'Share with others',
    hint: 'Giving at most what they have',
  },
}

const VERBS: Record<Permission, string> = {
  edit: 'edit',
  review: 'suggest changes',
  upload: 'add files',
  delete: 'delete files',
  organize: 'rename files',
  download: 'download',
  add: 'add projects',
  share: 'share',
}

/** In order, each once; editing includes suggesting */
export function cleanPermissions(list: Permission[]): Permission[] {
  const has = new Set(list)
  if (has.has('edit')) has.add('review')
  return PERMISSIONS.filter(item => has.has(item))
}

export const holds = (has: Permission[], needs: Permission[]) =>
  needs.every(item => has.includes(item))

/** The nearest role */
export function roleOf(permissions: Permission[]): Role {
  if (permissions.includes('edit')) return 'editor'
  return permissions.includes('review') ? 'reviewer' : 'viewer'
}

/** What differs from the nearest role (`shown`: the ones that count here) */
function differences(permissions: Permission[], shown: Permission[]) {
  const plain = ROLE_PERMISSIONS[roleOf(permissions)]
  return {
    missing: shown.filter(p => plain.includes(p) && !permissions.includes(p)),
    extra: shown.filter(p => !plain.includes(p) && permissions.includes(p)),
  }
}

export function isPlainRole(permissions: Permission[], shown = PERMISSIONS) {
  const { missing, extra } = differences(permissions, shown)
  return !missing.length && !extra.length
}

const listOf = (items: Permission[], last: string) => {
  const words = items.map(item => VERBS[item])
  return words.length > 1
    ? `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`
    : words[0]
}

/** "Editor, but can’t delete files", "Viewer who can also add files" */
export function describePermissions(
  permissions: Permission[],
  shown = PERMISSIONS
): string {
  const name = ROLE_NAMES[roleOf(permissions)]
  const { missing, extra } = differences(permissions, shown)
  const can = extra.length && `can also ${listOf(extra, 'and')}`
  const cannot = missing.length && `can’t ${listOf(missing, 'or')}`
  if (can && cannot) return `${name} who ${can}, but ${cannot}`
  if (can) return `${name} who ${can}`
  return cannot ? `${name}, but ${cannot}` : name
}
