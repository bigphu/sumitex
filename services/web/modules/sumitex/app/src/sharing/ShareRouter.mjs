/**
 * Folder sharing routes (the rules: share-rules.mjs).
 *
 * The owner of a folder, or someone who may share it. An access is { role }
 * or { permissions: [...] } (ProjectPermissions.mjs):
 * - GET    /sumitex/folders/:id/sharing                  → sharing
 * - POST   /sumitex/folders/:id/sharing/people           { emails, ...access }
 *          → { added, notFound }
 * - POST   /sumitex/folders/:id/sharing/people/:userId   access → 204
 * - DELETE /sumitex/folders/:id/sharing/people/:userId   → 204
 * - POST   /sumitex/folders/:id/sharing/link             access, or { role: null }
 *          → link | null
 * - POST   /sumitex/folders/:id/sharing/editors-add      { on } → 204
 *          (its owner only: may those allowed to add to it do so?)
 * - POST   /sumitex/folders/:id/sharing/undo/:what      → 204: the person (id)
 *          or 'link' that you took away in the last hour is back
 * Someone it is shared with:
 * - POST   /sumitex/folders/:id/sharing/leave            → 204
 * - POST   /sumitex/folders/:id/sharing/seen             → 204 (opened it)
 * Anyone with a folder's link:
 * - GET    /sumitex/shared/:token                        signed in: the folder
 *          joins their dashboard; otherwise a page listing its projects
 * - GET    /sumitex/shared/:token/project/:projectId     opens a project
 *          through the link (without an account)
 */
import Path from 'node:path'
import { expressify } from '@overleaf/promise-utils'
import AuthenticationController from '../../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import SessionManager from '../../../../../app/src/Features/Authentication/SessionManager.mjs'
import TokenAccessHandler from '../../../../../app/src/Features/TokenAccess/TokenAccessHandler.mjs'
import RateLimiterMiddleware from '../../../../../app/src/Features/Security/RateLimiterMiddleware.mjs'
import { RateLimiter } from '../../../../../app/src/infrastructure/RateLimiter.mjs'
import Features from '../../../../../app/src/infrastructure/Features.mjs'
import ShareManager from './ShareManager.mjs'
import { LINK_TOKEN, ShareRuleError } from './share-rules.mjs'

const __dirname = Path.dirname(new URL(import.meta.url).pathname)
const STATUS = { not_found: 404, invalid: 400, forbidden: 403 }
const PROJECT_ID = /^[0-9a-f]{24}$/

const shareLimiter = new RateLimiter('sumitex-folder-share', {
  points: 60,
  duration: 60,
})
const linkLimiter = new RateLimiter('sumitex-folder-link', {
  points: 60,
  duration: 60,
})

const handle = run =>
  expressify(async (req, res) => {
    const userId = SessionManager.getLoggedInUserId(req.session)
    try {
      await run(userId, req, res)
    } catch (error) {
      if (error instanceof ShareRuleError) {
        res.status(STATUS[error.kind] ?? 400).json({ message: error.message })
        return
      }
      throw error
    }
  })

/** A link that isn't there: the same page for every reason */
const gone = res =>
  res.status(404).render(Path.resolve(__dirname, '../../views/shared-folder'), {
    title: 'Shared folder',
    found: false,
  })

export default {
  apply(webRouter) {
    const login = AuthenticationController.requireLogin()

    webRouter.get(
      '/sumitex/folders/:folderId/sharing',
      login,
      handle(async (userId, req, res) => {
        res.json(await ShareManager.sharingOf(userId, req.params.folderId))
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/sharing/people',
      login,
      RateLimiterMiddleware.rateLimit(shareLimiter),
      handle(async (userId, req, res) => {
        const { emails, role, permissions } = req.body ?? {}
        res.json(
          await ShareManager.addPeople(userId, req.params.folderId, emails, {
            role,
            permissions,
          })
        )
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/sharing/people/:userId',
      login,
      handle(async (userId, req, res) => {
        const { role, permissions } = req.body ?? {}
        await ShareManager.setAccess(
          userId,
          req.params.folderId,
          req.params.userId,
          { role, permissions }
        )
        res.sendStatus(204)
      })
    )

    webRouter.delete(
      '/sumitex/folders/:folderId/sharing/people/:userId',
      login,
      handle(async (userId, req, res) => {
        await ShareManager.removePerson(
          userId,
          req.params.folderId,
          req.params.userId
        )
        res.sendStatus(204)
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/sharing/undo/:what',
      login,
      handle(async (userId, req, res) => {
        await ShareManager.restoreAccess(
          userId,
          req.params.folderId,
          req.params.what
        )
        res.sendStatus(204)
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/sharing/link',
      login,
      RateLimiterMiddleware.rateLimit(shareLimiter),
      handle(async (userId, req, res) => {
        const { role, permissions } = req.body ?? {}
        res.json(
          await ShareManager.setLink(
            userId,
            req.params.folderId,
            role || permissions ? { role, permissions } : null
          )
        )
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/sharing/editors-add',
      login,
      handle(async (userId, req, res) => {
        await ShareManager.setEditorsAdd(
          userId,
          req.params.folderId,
          req.body?.on === true
        )
        res.sendStatus(204)
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/sharing/leave',
      login,
      handle(async (userId, req, res) => {
        await ShareManager.leave(userId, req.params.folderId)
        res.sendStatus(204)
      })
    )

    webRouter.post(
      '/sumitex/folders/:folderId/sharing/seen',
      login,
      handle(async (userId, req, res) => {
        await ShareManager.markSeen(userId, req.params.folderId)
        res.sendStatus(204)
      })
    )

    if (!Features.hasFeature('link-sharing')) return

    webRouter.get(
      '/sumitex/shared/:token',
      RateLimiterMiddleware.rateLimit(linkLimiter),
      expressify(async (req, res) => {
        const { token } = req.params
        if (!LINK_TOKEN.test(token)) return gone(res)
        const userId = SessionManager.getLoggedInUserId(req.session)
        if (userId) {
          const folderId = await ShareManager.joinThroughLink(userId, token)
          if (!folderId) return gone(res)
          return res.redirect(`/project/tags/${folderId}`)
        }
        const shared = await ShareManager.linkTree(token)
        if (!shared) return gone(res)
        res.render(Path.resolve(__dirname, '../../views/shared-folder'), {
          title: shared.tree.name,
          found: true,
          token,
          role: shared.role,
          tree: shared.tree,
          loginUrl: `/login?redir=${encodeURIComponent(`/sumitex/shared/${token}`)}`,
        })
      })
    )

    webRouter.get(
      '/sumitex/shared/:token/project/:projectId',
      RateLimiterMiddleware.rateLimit(linkLimiter),
      expressify(async (req, res) => {
        const { token, projectId } = req.params
        if (!LINK_TOKEN.test(token) || !PROJECT_ID.test(projectId)) {
          return gone(res)
        }
        if (!(await ShareManager.linkReaches(token, projectId))) {
          return gone(res)
        }
        // Signed in: the folder joins their dashboard, and the project opens
        const userId = SessionManager.getLoggedInUserId(req.session)
        if (userId) {
          if (!(await ShareManager.joinThroughLink(userId, token))) {
            return gone(res)
          }
        } else {
          TokenAccessHandler.grantSessionTokenAccess(req, projectId, token)
        }
        res.redirect(`/project/${projectId}`)
      })
    )
  },
}
