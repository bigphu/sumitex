/**
 * The dashboard's folder routes (the model: folder-rules.mjs). They answer
 * like Overleaf's tag routes did, so the project list reads them the same.
 *
 * - GET    /sumitex/folders                      → [folder]: the user's,
 *          then those shared with them (with `shared: { role }`)
 * - POST   /sumitex/folders                      { name, color?, parentId? } → folder
 * - POST   /sumitex/folders/:id/edit             { name, color? } → 204
 * - POST   /sumitex/folders/:id/move             { parentId | null } → 204
 * - DELETE /sumitex/folders/:id                  → 204
 * - POST   /sumitex/folders/:id/projects         { projectIds } →
 *          { homes, shortcuts, movedFrom }
 * - POST   /sumitex/folders/:id/projects/remove  { projectIds } →
 *          { removed, kept }
 *
 * A rule broken (inside itself, too deep, no name) answers 400; a folder
 * that isn't there, or isn't the user's, 404.
 */
import { expressify } from '@overleaf/promise-utils'
import AuthenticationController from '../../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import SessionManager from '../../../../../app/src/Features/Authentication/SessionManager.mjs'
import FolderManager from './FolderManager.mjs'
import ShareManager from '../sharing/ShareManager.mjs'
import { FolderRuleError } from './folder-rules.mjs'

const STATUS = { not_found: 404, invalid: 400, forbidden: 403 }

/** Run a handler; a folder rule broken answers with its status */
const handle = run =>
  expressify(async (req, res) => {
    const userId = SessionManager.getLoggedInUserId(req.session)
    try {
      await run(userId, req, res)
    } catch (error) {
      if (error instanceof FolderRuleError) {
        res.status(STATUS[error.kind] ?? 400).json({ message: error.message })
        return
      }
      throw error
    }
  })

const projectIdsOf = req => {
  const ids = req.body?.projectIds
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) {
    throw new FolderRuleError('invalid', 'Expected a list of project ids')
  }
  return ids
}

export default {
  apply(webRouter) {
    const login = AuthenticationController.requireLogin()

    webRouter.get(
      '/sumitex/folders',
      login,
      handle(async (userId, req, res) => {
        const [own, shared] = await Promise.all([
          FolderManager.listForUser(userId),
          ShareManager.sharedWith(userId),
        ])
        res.json([
          ...(await ShareManager.markSharedOut(own)),
          ...shared.folders,
        ])
      })
    )

    webRouter.post(
      '/sumitex/folders',
      login,
      handle(async (userId, req, res) => {
        const { name, color, parentId } = req.body ?? {}
        res.json(
          await FolderManager.createFolder(userId, { name, color, parentId })
        )
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/edit',
      login,
      handle(async (userId, req, res) => {
        const { name, color } = req.body ?? {}
        await FolderManager.editFolder(userId, req.params.folderId, {
          name,
          color,
        })
        res.sendStatus(204)
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/move',
      login,
      handle(async (userId, req, res) => {
        await FolderManager.moveFolder(
          userId,
          req.params.folderId,
          req.body?.parentId ?? null
        )
        res.sendStatus(204)
      })
    )

    webRouter.delete(
      '/sumitex/folders/:folderId',
      login,
      handle(async (userId, req, res) => {
        await FolderManager.deleteFolder(userId, req.params.folderId)
        res.sendStatus(204)
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/projects',
      login,
      handle(async (userId, req, res) => {
        res.json(
          await FolderManager.addProjects(
            userId,
            req.params.folderId,
            projectIdsOf(req)
          )
        )
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/projects/remove',
      login,
      handle(async (userId, req, res) => {
        res.json(
          await FolderManager.removeProjects(
            userId,
            req.params.folderId,
            projectIdsOf(req)
          )
        )
      })
    )
  },
}
