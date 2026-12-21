/**
 * Single permissions of a project's members (the rules, and what each
 * permission means: ProjectPermissions.mjs in Overleaf's Authorization).
 *
 * - sumitexProjectPermissions: { project_id, user_id, permissions, set_by,
 *   updated_at }, at most one per project and person
 *
 * Overleaf keeps a member's role; a set of permissions is kept here next to
 * it, and counts only while it fits that role. So a role chosen in any other
 * way (Overleaf's own menu, a request granted) is the plain role again.
 *
 * What someone may do is all of what they have: as a member, and through
 * shared folders (ShareManager.mjs).
 */
import {
  db,
  getCollectionInternal,
  ObjectId,
} from '../../../../../app/src/infrastructure/mongodb.mjs'
import {
  FULL_ACCESS,
  PERMISSIONS,
  cleanPermissions,
  holds,
  isPlainRole,
  levelOf,
  permissionsOfLevel,
  unite,
} from '../../../../../app/src/Features/Authorization/ProjectPermissions.mjs'
import { OrderedPrivilegeLevels } from '../../../../../app/src/Features/Authorization/PrivilegeLevels.mjs'
import PrivilegeLevels from '../../../../../app/src/Features/Authorization/PrivilegeLevels.mjs'
import AuthorizationManager from '../../../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import CollaboratorsGetter from '../../../../../app/src/Features/Collaborators/CollaboratorsGetter.mjs'
import CollaboratorsHandler from '../../../../../app/src/Features/Collaborators/CollaboratorsHandler.mjs'
import EditorRealTimeController from '../../../../../app/src/Features/Editor/EditorRealTimeController.mjs'
import LimitationsManager from '../../../../../app/src/Features/Subscription/LimitationsManager.mjs'
import ProjectGetter from '../../../../../app/src/Features/Project/ProjectGetter.mjs'
import ShareManager from './ShareManager.mjs'
import { ShareRuleError } from './share-rules.mjs'
import { forgetUndo, recall, remember } from './share-undo.mjs'

const COLLECTION = 'sumitexProjectPermissions'
const ID = /^[0-9a-f]{24}$/
// Putting things in a dashboard folder means nothing in one project
const FOLDER_ONLY = ['add']
const inProject = list => list.filter(item => !FOLDER_ONLY.includes(item))

const kept = () => getCollectionInternal(COLLECTION)

let indexed
function ensureIndexes() {
  indexed ??= (async () => {
    await (await kept()).createIndexes([
      { key: { project_id: 1, user_id: 1 }, name: 'one_each', unique: true },
      { key: { user_id: 1 }, name: 'user' },
    ])
  })().catch(err => {
    indexed = undefined
    throw err
  })
  return indexed
}

/** What a member's kept set gives, when it still fits their role */
const fitting = (doc, level) => {
  const permissions = doc && cleanPermissions(doc.permissions)
  return permissions && levelOf(permissions) === level ? permissions : null
}

/** What someone may do as a member of the project (or []) */
async function asMember(userId, projectId) {
  if (!ID.test(String(userId ?? ''))) return []
  const access = await CollaboratorsGetter.promises.getProjectAccess(projectId)
  const level = access.privilegeLevelForUser(userId)
  if (!level) return []
  if (level === PrivilegeLevels.OWNER) return PERMISSIONS
  const doc = await (await kept()).findOne({
    project_id: new ObjectId(String(projectId)),
    user_id: new ObjectId(String(userId)),
  })
  return fitting(doc, level) ?? permissionsOfLevel(level)
}

const rank = level => OrderedPrivilegeLevels.indexOf(level || PrivilegeLevels.NONE)

/** All that someone with this level on a project may do there */
export async function permissionsFor(userId, projectId, token, level) {
  if (level === PrivilegeLevels.OWNER) return PERMISSIONS
  const [member, folders] = await Promise.all([
    asMember(userId, projectId),
    ShareManager.permissionsThroughFolders(userId, projectId, token),
  ])
  const all = unite(member, folders)
  const known = member.length || folders ? levelOf(all) : PrivilegeLevels.NONE
  // Their level comes from elsewhere: a project's own link
  return rank(known) < rank(level) ? unite(all, permissionsOfLevel(level)) : all
}

const permissionsNow = async (userId, projectId) =>
  await permissionsFor(
    userId,
    projectId,
    null,
    await AuthorizationManager.promises.getPrivilegeLevelForProject(
      userId,
      projectId,
      null,
      { ignoreSiteAdmin: true, ignorePublicAccess: true }
    )
  )

/**
 * May someone who isn't the owner make this change to the project's sharing?
 * They need the 'share' permission, and everything they give or take.
 * @param {{personId?: string, inviteId?: string, level?: string}} change
 */
export async function mayShare(userId, projectId, change = {}) {
  if (!ID.test(String(userId ?? ''))) return false
  const mine = await permissionsNow(userId, projectId)
  if (!mine.includes('share')) return false
  const have = list => holds(mine, inProject(list))
  if (change.level && !have(permissionsOfLevel(change.level))) return false
  if (change.personId) {
    if (String(change.personId) === String(userId)) return false
    if (!have(await asMember(change.personId, projectId))) return false
  }
  if (change.inviteId) {
    if (!ID.test(String(change.inviteId))) return false
    const invite = await db.projectInvites.findOne(
      {
        _id: new ObjectId(String(change.inviteId)),
        projectId: new ObjectId(String(projectId)),
      },
      { projection: { privileges: 1 } }
    )
    if (invite && !have(permissionsOfLevel(invite.privileges))) return false
  }
  return true
}

/** For the Share popup: what you may do, and what each member may */
export async function overview(userId, projectId) {
  await ensureIndexes()
  const isOwner = await AuthorizationManager.promises.canUserAdminProject(
    userId,
    projectId,
    null
  )
  const mine = isOwner ? PERMISSIONS : await permissionsNow(userId, projectId)
  const people = {}
  if (mine.includes('share')) {
    const access = await CollaboratorsGetter.promises.getProjectAccess(projectId)
    const docs = await (await kept())
      .find({ project_id: new ObjectId(String(projectId)) })
      .toArray()
    for (const doc of docs) {
      const id = String(doc.user_id)
      const permissions = fitting(doc, access.privilegeLevelForUser(id))
      if (permissions) people[id] = permissions
    }
  }
  return { mine: inProject(mine), people }
}

/** Give a member of the project single permissions (or a plain role) */
export async function setPermissions(actorId, projectId, personId, list, ip) {
  await ensureIndexes()
  const clean = cleanPermissions(list)
  if (!clean) throw new ShareRuleError('invalid', 'Not a list of permissions')
  const permissions = inProject(clean)
  if (!ID.test(String(personId ?? ''))) {
    throw new ShareRuleError('not_found', 'Not found')
  }
  const isOwner = await AuthorizationManager.promises.canUserAdminProject(
    actorId,
    projectId,
    null
  )
  if (!isOwner && !holds(await permissionsNow(actorId, projectId), permissions)) {
    throw new ShareRuleError(
      'forbidden',
      'You can only give permissions you have yourself'
    )
  }
  const access = await CollaboratorsGetter.promises.getProjectAccess(projectId)
  const now = access.privilegeLevelForUser(personId)
  if (!now || now === PrivilegeLevels.OWNER || !access.isUserInvitedMember(personId)) {
    throw new ShareRuleError('not_found', 'They are not in this project')
  }
  const level = levelOf(permissions)
  if (
    level !== now &&
    !(await LimitationsManager.promises.canChangeCollaboratorPrivilegeLevel(
      projectId,
      personId,
      level
    ))
  ) {
    throw new ShareRuleError('forbidden', 'This project can’t have more editors')
  }
  const filter = {
    project_id: new ObjectId(String(projectId)),
    user_id: new ObjectId(String(personId)),
  }
  if (isPlainRole(permissions, FOLDER_ONLY)) {
    await (await kept()).deleteOne(filter)
  } else {
    await (await kept()).updateOne(
      filter,
      {
        $set: {
          permissions,
          set_by: new ObjectId(String(actorId)),
          updated_at: new Date(),
        },
      },
      { upsert: true }
    )
  }
  if (level !== now) {
    await CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
      projectId,
      personId,
      level,
      {},
      { ipAddress: ip, initiatorId: actorId }
    )
  }
  // An editor they have open connects again, with the new permissions
  EditorRealTimeController.emitToRoom(
    projectId,
    'project:collaboratorAccessLevel:changed',
    { userId: String(personId) }
  )
  return { level, permissions }
}

/** Before a member is removed: what they have, for "Undo" */
export async function rememberMember(actorId, projectId, personId) {
  const access = await CollaboratorsGetter.promises.getProjectAccess(projectId)
  const level = access.privilegeLevelForUser(personId)
  if (!level || level === PrivilegeLevels.OWNER) return
  if (!access.isUserInvitedMember(personId)) return
  await remember(projectId, personId, actorId, {
    level,
    permissions: inProject(await asMember(personId, projectId)),
  })
}

/**
 * "Undo" for the hour after removing a member: they had accepted, so they
 * are back without another invitation.
 */
export async function restoreMember(actorId, projectId, personId, ip) {
  const was = ID.test(String(personId ?? ''))
    ? await recall(projectId, personId, actorId)
    : null
  if (!was) throw new ShareRuleError('not_found', 'It is too late to undo that')
  const isOwner = await AuthorizationManager.promises.canUserAdminProject(
    actorId,
    projectId,
    null
  )
  if (
    !isOwner &&
    !holds(await permissionsNow(actorId, projectId), was.permissions)
  ) {
    throw new ShareRuleError(
      'forbidden',
      'You can only give permissions you have yourself'
    )
  }
  const access = await CollaboratorsGetter.promises.getProjectAccess(projectId)
  if (access.isUserInvitedMember(personId)) {
    throw new ShareRuleError('invalid', 'They have access again already')
  }
  if (
    was.level !== PrivilegeLevels.READ_ONLY &&
    !(await LimitationsManager.promises.canAddXEditCollaborators(projectId, 1))
  ) {
    throw new ShareRuleError('forbidden', 'This project can’t have more editors')
  }
  await CollaboratorsHandler.promises.addUserIdToProject(
    projectId,
    actorId,
    personId,
    was.level
  )
  EditorRealTimeController.emitToRoom(projectId, 'project:membership:changed', {
    members: true,
  })
  await forgetUndo(projectId, personId)
  return await setPermissions(actorId, projectId, personId, was.permissions, ip)
}

/**
 * May a sync the user set up (Dropbox) take the project's files, or write
 * them back? (Whether it is synced at all is decided before.)
 * @param {'read'|'write'} way
 */
export async function maySync(userId, projectId, way) {
  const doc = await (await kept()).findOne({
    project_id: new ObjectId(String(projectId)),
    user_id: new ObjectId(String(userId)),
  })
  if (!doc) return true // a plain role: as Overleaf has it
  return holds(
    await permissionsNow(userId, projectId),
    way === 'write' ? FULL_ACCESS : ['download']
  )
}

/**
 * What is at the place a new file goes to: 'doc', 'file', or null.
 * @param {{folderId?: string, name?: string, relativePath?: string}} place
 */
export async function fileAt(projectId, { folderId, name, relativePath }) {
  const project = await ProjectGetter.promises.getProject(projectId, {
    rootFolder: 1,
  })
  const root = project?.rootFolder?.[0]
  if (!root || !name) return null
  const find = folder => {
    if (String(folder._id) === String(folderId)) return folder
    for (const child of folder.folders ?? []) {
      const found = find(child)
      if (found) return found
    }
    return null
  }
  let folder = folderId ? find(root) : root
  if (relativePath && relativePath !== 'null') {
    for (const part of relativePath.split('/').filter(Boolean).slice(0, -1)) {
      folder = folder?.folders?.find(child => child.name === part)
    }
  }
  const named = list => (list ?? []).some(item => item?.name === name)
  if (!folder) return null
  if (named(folder.docs)) return 'doc'
  return named(folder.fileRefs) ? 'file' : null
}

/**
 * Of a user's projects, those they may not download, for the dashboard.
 * @param {Map<string, {permissions: string[]}>} throughFolders
 * @returns {Promise<{member: string[], folder: string[]}>} their own
 *   memberships, and what they have only through folders
 */
export async function notDownloadable(userId, throughFolders) {
  const docs = ID.test(String(userId))
    ? await (await kept())
        .find({ user_id: new ObjectId(String(userId)) })
        .toArray()
    : []
  const may = id => throughFolders.get(id)?.permissions.includes('download')
  return {
    member: docs
      .filter(doc => !cleanPermissions(doc.permissions)?.includes('download'))
      .map(doc => String(doc.project_id))
      .filter(id => !may(id)),
    folder: [...throughFolders.keys()].filter(id => !may(id)),
  }
}

/** Forget someone's set in a project; everyone's (userId undefined) */
export async function forget(projectId, userId) {
  await (await kept()).deleteMany({
    project_id: new ObjectId(String(projectId)),
    ...(userId ? { user_id: new ObjectId(String(userId)) } : {}),
  })
}

/** An account was deleted: it is no longer in any project */
export async function forgetUser(userId) {
  await (await kept()).deleteMany({ user_id: new ObjectId(String(userId)) })
}

export default {
  permissionsFor,
  mayShare,
  overview,
  setPermissions,
  rememberMember,
  restoreMember,
  maySync,
  fileAt,
  notDownloadable,
  forget,
  forgetUser,
}
