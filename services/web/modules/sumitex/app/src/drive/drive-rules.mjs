/**
 * The dashboard's Drive-style extras, as pure rules (DriveManager.mjs keeps
 * them in the database):
 *
 * - Stars: a user stars projects and folders; only they see their stars.
 * - Recent: when each user last opened each project, so "Recent" is theirs
 *   (Overleaf's project.lastOpened is shared by everyone on the project).
 */
export const STAR_KINDS = ['project', 'folder']
export const MAX_IDS_PER_CALL = 1000
export const MAX_RECENT = 200
export const MAX_STARS = 5000 // per user

const ID = /^[0-9a-f]{24}$/

export class DriveRuleError extends Error {}

/** A star request's kind, ids (unique, valid) and whether to star */
export function cleanStarRequest(body) {
  const kind = body?.kind
  if (!STAR_KINDS.includes(kind)) {
    throw new DriveRuleError(`kind must be one of ${STAR_KINDS.join(', ')}`)
  }
  const ids = body?.ids
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new DriveRuleError('Expected a list of ids')
  }
  if (ids.length > MAX_IDS_PER_CALL) {
    throw new DriveRuleError(`At most ${MAX_IDS_PER_CALL} at a time`)
  }
  if (!ids.every(id => typeof id === 'string' && ID.test(id))) {
    throw new DriveRuleError('Not a valid id')
  }
  if (typeof body?.starred !== 'boolean') {
    throw new DriveRuleError('starred must be true or false')
  }
  return { kind, ids: [...new Set(ids)], starred: body.starred }
}

/** What the dashboard reads: starred ids by kind, and opens, newest first */
export function driveView(stars, recent) {
  const view = { stars: { project: [], folder: [] }, recent: [] }
  for (const star of stars) {
    if (STAR_KINDS.includes(star.kind)) {
      view.stars[star.kind].push(String(star.item_id))
    }
  }
  view.recent = [...recent]
    .sort((a, b) => new Date(b.opened_at) - new Date(a.opened_at))
    .slice(0, MAX_RECENT)
    .map(open => ({
      project_id: String(open.project_id),
      opened_at: new Date(open.opened_at).toISOString(),
    }))
  return view
}
