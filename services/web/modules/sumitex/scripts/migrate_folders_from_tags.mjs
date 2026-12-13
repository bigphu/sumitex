/**
 * Make dashboard folders from tags by hand (the startup migration does the
 * same once). In the web container, from /overleaf/services/web:
 *
 *   node modules/sumitex/scripts/migrate_folders_from_tags.mjs --dry-run
 *   node modules/sumitex/scripts/migrate_folders_from_tags.mjs
 *
 * --dry-run counts what it would do and writes nothing.
 */
import {
  getCollectionInternal,
  ObjectId,
  waitForDb,
} from '../../../app/src/infrastructure/mongodb.mjs'
import { migrateFoldersFromTags } from '../app/src/folders/migrate-from-tags.mjs'

const dryRun = process.argv.includes('--dry-run')

try {
  await waitForDb()
  const summary = await migrateFoldersFromTags(getCollectionInternal, {
    ObjectId,
    dryRun,
    log: line => console.log(line),
  })
  console.log(JSON.stringify(summary, null, 2))
  process.exit(0)
} catch (err) {
  console.error(err)
  process.exit(1)
}
