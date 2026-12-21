/**
 * Dashboard folders, as Google Drive has them: the rules, as pure functions
 * (no database), so the server, the tag migration and the tests share them.
 *
 * The model
 * - A folder is an object of its own (collection sumitexFolders): one owner,
 *   a name, a colour and a parent folder (null: at the top of the owner's
 *   folders). Folders nest at most MAX_FOLDER_DEPTH levels.
 * - A project lives in at most one folder, its *home* (collection
 *   sumitexFolderItems, kind 'home'). The home is the same for everyone who
 *   can see that folder. Only the project's owner moves it. A project with
 *   no home is "not in a folder".
 * - Anyone can also put a *shortcut* to a project in a folder they can add
 *   to (kind 'shortcut'): a pointer that shows the project there too. This
 *   is how a project someone else owns goes into your folders.
 * - Sharing a folder gives access to the projects living in it, and lets
 *   its editors add their own (sharing/share-rules.mjs). A project they add
 *   stays theirs; a folder they make in it belongs to the owner of the
 *   folder it is in, so a tree has one owner.
 *
 * What replaced what
 * - Overleaf's tags were personal labels: one user, any number per project.
 *   Folders made from tags keep the tag's _id, so links (?tag=…), the saved
 *   folder order and the folded state carry over. The tags themselves stay
 *   in the database, untouched, so the change can be undone.
 */

export const MAX_FOLDER_DEPTH = 5
export const MAX_FOLDER_NAME_LENGTH = 50
export const MAX_FOLDERS_PER_USER = 2000
export const UNTITLED_FOLDER = 'Untitled folder'

// The colours Overleaf's tags accept: hex, or the HSL made from an id
export const FOLDER_COLOR = /^(#[a-fA-F0-9]{6}|hsl\(\d{1,3}, 70%, 45%\))$/

export class FolderRuleError extends Error {
  /** @param {'not_found'|'invalid'|'forbidden'} kind */
  constructor(kind, message) {
    super(message)
    this.kind = kind
  }
}

const str = id => (id == null ? null : String(id))

/** A folder name, trimmed and cut to length; throws when empty */
export function cleanName(name) {
  const clean = String(name ?? '')
    .trim()
    .slice(0, MAX_FOLDER_NAME_LENGTH)
  if (!clean) throw new FolderRuleError('invalid', 'A folder needs a name')
  return clean
}

/** A colour Overleaf accepts, or undefined for none */
export function cleanColor(color) {
  if (color == null || color === '') return undefined
  if (!FOLDER_COLOR.test(color)) {
    throw new FolderRuleError('invalid', 'That colour is not valid')
  }
  return color
}

/**
 * Folder id → parent id (null at the top). A parent that isn't in the list
 * counts as the top, so old or odd data still forms a tree.
 * @param {{_id: any, parent_id?: any}[]} folders
 */
export function parentMap(folders) {
  const ids = new Set(folders.map(folder => str(folder._id)))
  return new Map(
    folders.map(folder => {
      const parent = str(folder.parent_id)
      const id = str(folder._id)
      return [id, parent && parent !== id && ids.has(parent) ? parent : null]
    })
  )
}

/** 1 for a top-level folder (stops on a loop) */
export function depthOf(parents, id) {
  let depth = 0
  for (let cur = str(id); cur && parents.has(cur); cur = parents.get(cur)) {
    depth++
    if (depth > parents.size) break
  }
  return depth
}

/** How many levels a folder and everything inside it take up */
export function heightOf(parents, id) {
  const children = [...parents].filter(([, parent]) => parent === str(id))
  return 1 + Math.max(0, ...children.map(([child]) => heightOf(parents, child)))
}

/** A folder and every folder inside it, at any depth */
export function subtreeOf(parents, id) {
  const found = new Set([str(id)])
  let grew = true
  while (grew) {
    grew = false
    for (const [child, parent] of parents) {
      if (parent && found.has(parent) && !found.has(child)) {
        found.add(child)
        grew = true
      }
    }
  }
  return found
}

/**
 * Throws when folder `id` (null for a new folder) can't go inside
 * `parentId` (null for the top): the parent is unknown, the move puts a
 * folder inside itself, or the tree gets too deep.
 */
export function checkParent(folders, id, parentId) {
  if (!parentId) return
  const parents = parentMap(folders)
  const parent = str(parentId)
  if (!parents.has(parent)) {
    throw new FolderRuleError('not_found', 'Folder not found')
  }
  if (id && subtreeOf(parents, id).has(parent)) {
    throw new FolderRuleError('invalid', 'A folder cannot go inside itself')
  }
  const height = id ? heightOf(parents, id) : 1
  if (depthOf(parents, parent) + height > MAX_FOLDER_DEPTH) {
    throw new FolderRuleError(
      'invalid',
      `Folders can be at most ${MAX_FOLDER_DEPTH} levels deep`
    )
  }
}

/**
 * Is the user the folder's owner? (What people it is shared with may do:
 * sharing/share-rules.mjs, mayAdd.)
 * @returns {'owner'|null}
 */
export function folderRole(userId, folder) {
  return folder && str(folder.owner_id) === str(userId) ? 'owner' : null
}

/** Is the folder the user's own, to change as they like? */
export function canAddTo(userId, folder) {
  return folderRole(userId, folder) !== null
}

/**
 * What putting a project in a folder does, for one project:
 * - its owner moves it there ('home'; out of the folder it was in)
 * - anyone else adds a shortcut ('shortcut')
 * - nothing, if it is there already ('none')
 *
 * @param {{userId: any, ownerId: any, folderOwnerId: any, folderId: any,
 *   homeId: any, shortcutHere: boolean}} p
 * @returns {'home'|'shortcut'|'none'}
 */
export function placement({
  userId,
  ownerId,
  folderOwnerId,
  folderId,
  homeId,
  shortcutHere,
}) {
  if (str(ownerId) === str(userId)) {
    return str(homeId) === str(folderId) ? 'none' : 'home'
  }
  // In a folder shared with them, people add only their own projects
  if (str(folderOwnerId) !== str(userId)) return 'none'
  if (str(homeId) === str(folderId) || shortcutHere) return 'none'
  return 'shortcut'
}

/**
 * What taking a project out of a folder does:
 * - its home folder: the project's owner can, or the folder's owner (someone
 *   added theirs to a shared folder); it goes to "not in a folder"
 * - a shortcut there: removed, by the folder's owner
 * @returns {'unhome'|'unshortcut'|'none'|'forbidden'}
 */
export function removal({
  userId,
  ownerId,
  folderOwnerId,
  folderId,
  homeId,
  shortcutHere,
}) {
  const ownsFolder = str(folderOwnerId) === str(userId)
  if (shortcutHere) return ownsFolder ? 'unshortcut' : 'forbidden'
  if (str(homeId) === str(folderId)) {
    return ownsFolder || str(ownerId) === str(userId) ? 'unhome' : 'forbidden'
  }
  return 'none'
}

/**
 * The dashboard's list of folders for one user, in the shape the project
 * list already reads (Overleaf's tag shape, plus `shortcut_ids`):
 * `project_ids` holds every project in the folder, homes and shortcuts.
 *
 * @param {{_id: any, owner_id: any, name: string, color?: string,
 *   parent_id?: any}[]} folders
 * @param {{folder_id: any, project_id: any, kind: string}[]} items
 */
export function dashboardView(folders, items) {
  const parents = parentMap(folders)
  const byFolder = new Map(
    folders.map(folder => [str(folder._id), { homes: [], shortcuts: [] }])
  )
  for (const item of items) {
    const entry = byFolder.get(str(item.folder_id))
    if (!entry) continue
    const list = item.kind === 'home' ? entry.homes : entry.shortcuts
    list.push(str(item.project_id))
  }
  return folders.map(folder => {
    const id = str(folder._id)
    const { homes, shortcuts } = byFolder.get(id)
    return {
      _id: id,
      user_id: str(folder.owner_id),
      name: folder.name,
      ...(folder.color ? { color: folder.color } : {}),
      parent_id: parents.get(id),
      ...(folder.updated_at ? { updated_at: new Date(folder.updated_at).toISOString() } : {}),
      project_ids: [...new Set([...homes, ...shortcuts])],
      shortcut_ids: [...new Set(shortcuts)],
      // Its owner keeps the people it is shared with from adding to it
      ...(folder.editors_add === false ? { editors_add: false } : {}),
    }
  })
}

/** Does the user have any access to the project (a project document)? */
export function hasProjectAccess(project, userId) {
  if (!project) return false
  const id = str(userId)
  if (str(project.owner_ref) === id) return true
  const lists = [
    'collaberator_refs',
    'readOnly_refs',
    'reviewer_refs',
    'tokenAccessReadOnly_refs',
    'tokenAccessReadAndWrite_refs',
  ]
  return lists.some(list => (project[list] || []).some(ref => str(ref) === id))
}

/**
 * The migration from tags, for any number of users: which folders and
 * which items to create. Pure, so a dry run reports exactly what a real run
 * does.
 *
 * - Each tag becomes a folder with the tag's _id, owned by the tag's user,
 *   in the same parent (if that tag is the same user's and there is no
 *   loop). An empty name becomes "Untitled folder".
 * - A project the user owns goes home in the first of their folders it was
 *   in (oldest tag first); in any other folder it gets a shortcut.
 * - A project someone else owns gets a shortcut, if the user can still open
 *   it; otherwise it is left out.
 * - Folders and items that exist already are left alone, so running it
 *   twice changes nothing.
 *
 * @param {object} input
 * @param {{_id: any, user_id: any, name?: string, color?: string,
 *   parent_id?: any, project_ids?: any[]}[]} input.tags
 * @param {Map<string, object>} input.projects project id → project document
 *   (owner_ref and the access lists); missing means deleted
 * @param {Set<string>} [input.existingFolders] folder ids already there
 * @param {Map<string, string>} [input.existingHomes] project id → its
 *   home folder id, for projects that have one
 * @param {Set<string>} [input.existingShortcuts] `${folderId}:${projectId}`
 */
export function planMigration({
  tags,
  projects,
  existingFolders = new Set(),
  existingHomes = new Map(),
  existingShortcuts = new Set(),
}) {
  const sorted = [...tags].sort((a, b) => (str(a._id) < str(b._id) ? -1 : 1))
  const folders = []
  const items = []
  const skipped = { deletedProject: 0, noAccess: 0, duplicate: 0 }
  const homes = new Map([...existingHomes].map(([p, f]) => [str(p), str(f)]))
  const placed = new Set(existingShortcuts)

  const byUser = new Map()
  for (const tag of sorted) {
    const user = str(tag.user_id)
    if (!byUser.has(user)) byUser.set(user, [])
    byUser.get(user).push(tag)
  }

  for (const [user, userTags] of byUser) {
    const parents = parentMap(userTags)
    for (const tag of userTags) {
      const id = str(tag._id)
      if (!existingFolders.has(id)) {
        let parent = parents.get(id)
        // A loop in old data: the folder goes to the top
        if (parent && subtreeOf(parents, id).has(parent)) parent = null
        folders.push({
          _id: id,
          owner_id: user,
          name: String(tag.name ?? '').trim().slice(0, MAX_FOLDER_NAME_LENGTH) ||
            UNTITLED_FOLDER,
          ...(tag.color && FOLDER_COLOR.test(tag.color) ? { color: tag.color } : {}),
          parent_id: parent,
        })
      }
      for (const raw of new Set((tag.project_ids || []).map(str))) {
        const project = projects.get(raw)
        if (!project) {
          skipped.deletedProject++
          continue
        }
        if (homes.get(raw) === id) continue // home here already
        if (str(project.owner_ref) === user && !homes.has(raw)) {
          homes.set(raw, id)
          items.push({ folder_id: id, project_id: raw, kind: 'home', user_id: user })
          continue
        }
        if (!hasProjectAccess(project, user)) {
          skipped.noAccess++
          continue
        }
        const key = `${id}:${raw}`
        if (placed.has(key)) {
          skipped.duplicate++
          continue
        }
        placed.add(key)
        items.push({ folder_id: id, project_id: raw, kind: 'shortcut', user_id: user })
      }
    }
  }
  return { folders, items, skipped }
}

/** A folder copied or downloaded holds at most this many projects */
export const MAX_PROJECTS_AT_ONCE = 50

/** The name of a folder's copy: "Teaching (Copy)", within the length allowed */
export function copyName(name) {
  const suffix = ' (Copy)'
  return (
    String(name).slice(0, MAX_FOLDER_NAME_LENGTH - suffix.length).trimEnd() +
    suffix
  )
}

/** A name as a folder in a zip, for Windows too */
export function safeFileName(name) {
  const clean = String(name ?? '')
    .replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
  return clean || 'Untitled'
}

/**
 * Where everything in a folder goes in its zip: a real folder for each
 * folder and project, "Teaching/Week 1/Lab report". Two of the same name in
 * one place get " (2)", also when only capitals differ (Windows).
 *
 * @param {{_id: any, name: string, parent_id?: any}[]} folders the folder
 *   itself and every folder inside it
 * @param {any} rootId
 * @param {{folder_id: any, _id: any, name: string}[]} projects
 * @returns {{folders: string[], projects: {id: string, path: string}[]}}
 */
export function zipPaths(folders, rootId, projects) {
  const taken = new Set()
  const place = (parent, name) => {
    const base = safeFileName(name)
    for (let n = 1; ; n++) {
      const path = `${parent}${n === 1 ? base : `${base} (${n})`}`
      if (!taken.has(path.toLowerCase())) {
        taken.add(path.toLowerCase())
        return path
      }
    }
  }
  const result = { folders: [], projects: [] }
  const seen = new Set()
  const walk = (folder, parent) => {
    const id = str(folder._id)
    if (seen.has(id)) return
    seen.add(id)
    const path = place(parent, folder.name)
    result.folders.push(path)
    for (const child of folders) {
      if (str(child.parent_id) === id && id !== str(child._id)) {
        walk(child, `${path}/`)
      }
    }
    for (const project of projects) {
      if (str(project.folder_id) !== id) continue
      result.projects.push({
        id: str(project._id),
        path: place(`${path}/`, project.name),
      })
    }
  }
  const root = folders.find(folder => str(folder._id) === str(rootId))
  if (root) walk(root, '')
  return result
}
