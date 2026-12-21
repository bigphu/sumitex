import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'
import AuthenticationController from "../../../../app/src/Features/Authentication/AuthenticationController.mjs"
import AuthorizationManager from "../../../../app/src/Features/Authorization/AuthorizationManager.mjs"
import { FULL_ACCESS } from '../../../../app/src/Features/Authorization/ProjectPermissions.mjs' // SumiTeX
import { parseReq, z, zz } from "../../../../app/src/infrastructure/Validation.mjs"
import { requireUserFeature } from "../../../instance-features/app/src/UserFeatures.mjs"
import GitBridgeApiController from "./GitBridgeApiController.mjs"

// git-bridge reads a refusal as no access, and tells the git client so
export const requireGitBridge = requireUserFeature('gitBridge')

const projectParamsSchema = z.object({
    params: z.object({ project_id: zz.objectId() }),
})

export function requireProjectAccess(checkPermission) {
    return expressify(async (req, res, next) => {
        const { params } = parseReq(req, projectParamsSchema)
        if (!(await checkPermission(req.oauth_user._id.toString(), params.project_id))) {
            return res.status(403).json({ message: 'restricted' })
        }
        next()
    })
}

// SumiTeX: git takes the whole project, and a push may do anything to it
const canClone = (userId, projectId) =>
    AuthorizationManager.promises.canUserReadProject(userId, projectId, null, ['download'])
const canPush = (userId, projectId) =>
    AuthorizationManager.promises.canUserWriteProjectContent(userId, projectId, null, FULL_ACCESS)

export default {
    apply(webRouter, privateApiRouter, publicApiRouter) {
        const r = privateApiRouter || webRouter

        logger.debug({}, 'Init git-bridge router')

        // Git Bridge API v0
        r.get('/api/v0/docs/:project_id',
            AuthenticationController.requireOauth('git_bridge'),
            requireGitBridge,
            requireProjectAccess(canClone),
            GitBridgeApiController.getDoc
        )
        r.get(
            '/api/v0/docs/:project_id/saved_vers',
            AuthenticationController.requireOauth('git_bridge'),
            requireGitBridge,
            requireProjectAccess(canClone),
            GitBridgeApiController.getSavedVers
        )
        r.get(
            '/api/v0/docs/:project_id/snapshots/:version',
            AuthenticationController.requireOauth('git_bridge'),
            requireGitBridge,
            requireProjectAccess(canClone),
            GitBridgeApiController.getSnapshot
        )
        r.post(
            '/api/v0/docs/:project_id/snapshots',
            AuthenticationController.requireOauth('git_bridge'),
            requireGitBridge,
            requireProjectAccess(canPush),
            GitBridgeApiController.postSnapshot
        )
    }
}