/**
 * Single permissions in a project's own Share popup
 * (ProjectPermissionManager.mjs):
 *
 * - GET  /sumitex/project/:Project_id/permissions
 *        → { mine: string[], people: { userId: string[] } }
 *        (people: those with a set of their own; only for who may share)
 * - POST /sumitex/project/:Project_id/permissions/:user_id  { permissions }
 *        → { level, permissions }
 * - DELETE /sumitex/project/:Project_id/people/:user_id          → 204
 *        Overleaf's own removal, which can be undone for an hour by
 * - POST /sumitex/project/:Project_id/people/:user_id/restore
 *        → { level, permissions }
 */
import { expressify } from '@overleaf/promise-utils'
import AuthenticationController from '../../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import AuthorizationMiddleware from '../../../../../app/src/Features/Authorization/AuthorizationMiddleware.mjs'
import CollaboratorsController from '../../../../../app/src/Features/Collaborators/CollaboratorsController.mjs'
import SessionManager from '../../../../../app/src/Features/Authentication/SessionManager.mjs'
import ProjectPermissionManager from './ProjectPermissionManager.mjs'
import { ShareRuleError } from './share-rules.mjs'

const STATUS = { not_found: 404, invalid: 400, forbidden: 403 }

const handle = run =>
  expressify(async (req, res) => {
    try {
      res.json(await run(SessionManager.getLoggedInUserId(req.session), req))
    } catch (error) {
      if (!(error instanceof ShareRuleError)) throw error
      res.status(STATUS[error.kind] ?? 400).json({ message: error.message })
    }
  })

export default {
  apply(webRouter) {
    webRouter.get(
      '/sumitex/project/:Project_id/permissions',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.blockRestrictedUserFromProject,
      AuthorizationMiddleware.ensureUserCanReadProject,
      expressify(async (req, res) => {
        const userId = SessionManager.getLoggedInUserId(req.session)
        res.json(
          await ProjectPermissionManager.overview(userId, req.params.Project_id)
        )
      })
    )

    webRouter.post(
      '/sumitex/project/:Project_id/permissions/:user_id',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanShareProject,
      handle((userId, req) =>
        ProjectPermissionManager.setPermissions(
          userId,
          req.params.Project_id,
          req.params.user_id,
          req.body?.permissions,
          req.ip
        )
      )
    )

    webRouter.delete(
      '/sumitex/project/:Project_id/people/:user_id',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanShareProject,
      expressify(async (req, res, next) => {
        await ProjectPermissionManager.rememberMember(
          SessionManager.getLoggedInUserId(req.session),
          req.params.Project_id,
          req.params.user_id
        )
        next()
      }),
      CollaboratorsController.removeUserFromProject
    )

    webRouter.post(
      '/sumitex/project/:Project_id/people/:user_id/restore',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanShareProject,
      handle((userId, req) =>
        ProjectPermissionManager.restoreMember(
          userId,
          req.params.Project_id,
          req.params.user_id,
          req.ip
        )
      )
    )
  },
}
