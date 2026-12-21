import AnonymousEditorRouter from './app/src/AnonymousEditorRouter.mjs'
import GuideRouter from './app/src/GuideRouter.mjs'
import FolderOrderRouter from './app/src/FolderOrderRouter.mjs'
import FolderRouter from './app/src/folders/FolderRouter.mjs'
import FolderManager from './app/src/folders/FolderManager.mjs'
import DeletedAccounts from './app/src/folders/deleted-accounts.mjs'
import DriveRouter from './app/src/drive/DriveRouter.mjs'
import DriveManager from './app/src/drive/DriveManager.mjs'
import ShareRouter from './app/src/sharing/ShareRouter.mjs'
import ShareManager from './app/src/sharing/ShareManager.mjs'
import ProjectPermissionManager from './app/src/sharing/ProjectPermissionManager.mjs'
import ProjectPermissionRouter from './app/src/sharing/ProjectPermissionRouter.mjs'
import ThumbnailRouter, { deleteThumbnail } from './app/src/ThumbnailRouter.mjs'
import { ensureGuideMember } from './app/src/GuideManager.mjs'

/**
 * SumiTeX's server-side module: what SumiTeX needs from the web service
 * without editing Overleaf's own files.
 *
 * - Saving after an anonymous edit (AnonymousEditorRouter.mjs)
 * - The SumiTeX guide: the handbook shared with everyone, and a playground
 *   per user (GuideManager.mjs, GuideRouter.mjs)
 * - The dashboard's folders, as Google Drive has them (folders/): the
 *   routes, and hooks that give Overleaf's dashboard, editor, copies,
 *   deletions and "leave project" folders in place of tags
 * - What becomes of an account's folders, and of what was shared with it,
 *   when it is deleted, restored or purged (folders/deleted-accounts.mjs)
 * - The order of the dashboard's folders (FolderOrderRouter.mjs)
 * - Stars and each user's recent opens for the dashboard (drive/), with
 *   the projectOpened hook from the editor
 * - Sharing folders, as Google Drive does (sharing/): with people and by
 *   link, the access passed down to everything inside; the
 *   folderPrivilegeLevel hook from AuthorizationManager, and the shared
 *   folders and projects on the dashboard
 * - Single permissions for a person, in a folder or a project (sharing/,
 *   and ProjectPermissions.mjs in Overleaf's Authorization, whose guards
 *   ask the hooks here)
 * - Project thumbnails for the dashboard (ThumbnailRouter.mjs), removed when
 *   a project is deleted for good (the projectExpired hook)
 *
 * @import { WebModule } from "../../types/web-module"
 */

/** @type {WebModule} */
const SumitexModule = {
  router: {
    applyNonCsrfRouter: AnonymousEditorRouter.applyNonCsrfRouter,
    apply(webRouter, privateApiRouter, publicApiRouter) {
      GuideRouter.apply(webRouter, privateApiRouter, publicApiRouter)
      FolderOrderRouter.apply(webRouter)
      FolderRouter.apply(webRouter)
      DriveRouter.apply(webRouter)
      ShareRouter.apply(webRouter)
      ProjectPermissionRouter.apply(webRouter)
      ThumbnailRouter.apply(webRouter)
    },
  },
  hooks: {
    // Every sign-in: join the handbook once (it never blocks signing in)
    preFinishLogin(req, res, user, callback) {
      ensureGuideMember(user?._id).then(() => callback(), () => callback())
    },
    promises: {
      // A project deleted for good: its dashboard thumbnail goes with it
      async projectExpired(projectId) {
        await deleteThumbnail(projectId)
        await ProjectPermissionManager.forget(projectId)
      },
      // Folders in place of Overleaf's tags (folders/folder-rules.mjs)
      async getDashboardFolders(userId) {
        await FolderManager.convertNewTags(userId)
        const [own, shared] = await Promise.all([
          FolderManager.listForUser(userId),
          ShareManager.sharedWith(userId),
        ])
        return [...(await ShareManager.markSharedOut(own)), ...shared.folders]
      },
      // Folder sharing (sharing/share-rules.mjs)
      async folderPrivilegeLevel(userId, projectId, token) {
        return await ShareManager.privilegeThroughFolders(userId, projectId, token)
      },
      async getFolderSharedProjects(userId, fields) {
        const { permissions, ...found } = await ShareManager.projectsSharedWith(
          userId,
          fields
        )
        const noDownload = await ProjectPermissionManager.notDownloadable(
          userId,
          permissions
        )
        return { ...found, noDownload }
      },
      // Single permissions (sharing/ProjectPermissionManager.mjs)
      async projectPermissions(userId, projectId, token, level) {
        return await ProjectPermissionManager.permissionsFor(userId, projectId, token, level)
      },
      async mayShareProject(userId, projectId, change) {
        return await ProjectPermissionManager.mayShare(userId, projectId, change)
      },
      async projectFileAt(projectId, place) {
        return await ProjectPermissionManager.fileAt(projectId, place)
      },
      async projectSyncAllowed(userId, projectId, way) {
        return await ProjectPermissionManager.maySync(userId, projectId, way)
      },
      async projectRoleSet(projectId, userId) {
        await ProjectPermissionManager.forget(projectId, userId)
      },
      async projectOwnershipTransferred(projectId, previousOwnerId, newOwnerId) {
        await FolderManager.ownerChanged(projectId, previousOwnerId, newOwnerId)
        await ProjectPermissionManager.forget(projectId, newOwnerId)
      },
      async getProjectFolders(userId, projectId) {
        return await FolderManager.foldersForProject(userId, projectId)
      },
      async placeProjectCopy(userId, projectId, folderIds) {
        await FolderManager.placeCopy(userId, projectId, folderIds)
        return true
      },
      async projectSoftDeleted(projectId) {
        await FolderManager.forgetProject(projectId)
        await DriveManager.forgetProject(projectId)
      },
      async userLeftProject(userId, projectId) {
        await FolderManager.forgetShortcutsOf(userId, projectId)
        await ProjectPermissionManager.forget(projectId, userId)
        await DriveManager.forgetUserProject(userId, projectId)
      },
      // An account deleted; restored by an admin; or purged, for good
      // (folders/deleted-accounts.mjs)
      async deleteUser(userId) {
        await DeletedAccounts.accountDeleted(userId)
      },
      async restoreDeletedUser(userId) {
        await DeletedAccounts.accountRestored(userId)
      },
      async expireDeletedUser(userId) {
        await DeletedAccounts.accountPurged(userId)
      },
      // Stars and Recent on the dashboard (drive/drive-rules.mjs)
      async projectOpened(userId, projectId) {
        await DriveManager.markOpened(userId, projectId)
      },
    },
  },
}

export default SumitexModule
