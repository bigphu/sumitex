/**
 * The dashboard's stars and recent opens (drive-rules.mjs).
 *
 * - GET  /sumitex/drive        → { stars: { project, folder }, recent }
 * - POST /sumitex/drive/stars  { kind, ids, starred } → 204
 */
import { expressify } from '@overleaf/promise-utils'
import AuthenticationController from '../../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import SessionManager from '../../../../../app/src/Features/Authentication/SessionManager.mjs'
import DriveManager from './DriveManager.mjs'
import { DriveRuleError, cleanStarRequest } from './drive-rules.mjs'

export default {
  apply(webRouter) {
    const login = AuthenticationController.requireLogin()

    webRouter.get(
      '/sumitex/drive',
      login,
      expressify(async (req, res) => {
        const userId = SessionManager.getLoggedInUserId(req.session)
        res.json(await DriveManager.getView(userId))
      })
    )

    webRouter.post(
      '/sumitex/drive/stars',
      login,
      expressify(async (req, res) => {
        const userId = SessionManager.getLoggedInUserId(req.session)
        try {
          const request = cleanStarRequest(req.body)
          await DriveManager.setStars(
            userId,
            request.kind,
            request.ids,
            request.starred
          )
        } catch (error) {
          if (error instanceof DriveRuleError) {
            return res.status(400).json({ message: error.message })
          }
          throw error
        }
        res.sendStatus(204)
      })
    )
  },
}
