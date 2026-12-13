/**
 * SumiTeX: dashboard folders as Google Drive has them, made once from the
 * tags that were folders until now. Tags are read and left as they were.
 * The logic, and a dry run by hand:
 * services/web/modules/sumitex/app/src/folders/migrate-from-tags.mjs
 */
import { getCollectionInternal, ObjectId } from './lib/mongodb.mjs'
import { migrateFoldersFromTags } from '../../services/web/modules/sumitex/app/src/folders/migrate-from-tags.mjs'

const tags = ['server-ce', 'server-pro']

const migrate = async () => {
  await migrateFoldersFromTags(getCollectionInternal, {
    ObjectId,
    log: line => console.log(`sumitex folders: ${line}`),
  })
}

// The folders stay; the dashboard needs them, and the tags were never
// changed, so there is nothing to undo
const rollback = async () => {}

export default {
  tags,
  migrate,
  rollback,
}
