/**
 * Folders from Overleaf's tags, once (the plan: planMigration in
 * folder-rules.mjs). Run by the startup migration
 * (tools/migrations/20261213140000_sumitex_folders_from_tags.mjs), or by
 * hand with a dry run first:
 *
 *   node modules/sumitex/scripts/migrate_folders_from_tags.mjs --dry-run
 *
 * Tags are read and never changed, so the old folders stay as they were.
 * Each tag is converted once: the ids of converted tags are kept (collection
 * sumitexFolderTagsDone), so running it again never brings back a folder
 * or shortcut that was deleted since; it only converts tags made since.
 *
 * It needs only a way to get a collection, so it runs both in the web
 * service and in tools/migrations, which has its own connection.
 */
import { planMigration } from './folder-rules.mjs'

export const FOLDERS = 'sumitexFolders'
export const ITEMS = 'sumitexFolderItems'
export const TAGS_DONE = 'sumitexFolderTagsDone'

export const FOLDER_INDEXES = [
  { key: { owner_id: 1 }, name: 'owner_id_1' },
  { key: { parent_id: 1 }, name: 'parent_id_1' },
]

// One home per project; one item per project in a folder
export const ITEM_INDEXES = [
  {
    key: { project_id: 1 },
    name: 'project_id_home',
    unique: true,
    partialFilterExpression: { kind: 'home' },
  },
  {
    key: { folder_id: 1, project_id: 1 },
    name: 'folder_id_1_project_id_1',
    unique: true,
  },
  { key: { project_id: 1, kind: 1 }, name: 'project_id_1_kind_1' },
  { key: { user_id: 1 }, name: 'user_id_1' },
]

const BATCH = 1000

const chunks = (list, size) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, i * size + size)
  )

const ID = /^[0-9a-f]{24}$/

/**
 * @param {(name: string) => Promise<import('mongodb').Collection>} collection
 * @param {{ObjectId: any, dryRun?: boolean, log?: (line: string) => void}} options
 *   ObjectId: the caller's, so ids match its driver
 */
export async function migrateFoldersFromTags(
  collection,
  { ObjectId, dryRun = false, log = () => {}, userId }
) {
  // With a user: only their tags (FolderManager converts tags made since,
  // e.g. by an admin's "transfer projects", when their dashboard loads)
  const forUser = userId !== undefined
  const tagsCol = await collection('tags')
  const projectsCol = await collection('projects')
  const foldersCol = await collection(FOLDERS)
  const itemsCol = await collection(ITEMS)
  const doneCol = await collection(TAGS_DONE)

  const tags = await tagsCol
    .find(
      forUser
        ? { user_id: { $in: [String(userId), ...(ID.test(String(userId)) ? [new ObjectId(String(userId))] : [])] } }
        : {},
      { projection: { user_id: 1, name: 1, color: 1, parent_id: 1, project_ids: 1 } })
    .toArray()
  const done = new Set(
    (
      await doneCol
        .find(forUser ? { _id: { $in: tags.map(tag => tag._id) } } : {}, {
          projection: { _id: 1 },
        })
        .toArray()
    ).map(d =>
      String(d._id)
    )
  )
  // A tag with a user id that isn't an ObjectId can't own a folder
  const usable = tags.filter(
    tag => ID.test(String(tag.user_id)) && !done.has(String(tag._id))
  )

  const projectIds = [
    ...new Set(
      usable.flatMap(tag => (tag.project_ids || []).map(String)).filter(id => ID.test(id))
    ),
  ]
  const projects = new Map()
  for (const batch of chunks(projectIds, BATCH)) {
    const found = await projectsCol
      .find(
        { _id: { $in: batch.map(id => new ObjectId(id)) } },
        {
          projection: {
            owner_ref: 1,
            collaberator_refs: 1,
            readOnly_refs: 1,
            reviewer_refs: 1,
            tokenAccessReadOnly_refs: 1,
            tokenAccessReadAndWrite_refs: 1,
          },
        }
      )
      .toArray()
    for (const project of found) projects.set(String(project._id), project)
  }

  // Nothing new for this user: no more work (and no writes)
  if (forUser && usable.length === 0) return null

  const existingFolders = new Set(
    (
      await foldersCol
        .find(
          forUser
            ? { _id: { $in: usable.map(tag => new ObjectId(String(tag._id))) } }
            : {},
          { projection: { _id: 1 } }
        )
        .toArray()
    ).map(f =>
      String(f._id)
    )
  )
  const existingItems = await itemsCol
    .find(
      forUser
        ? { project_id: { $in: projectIds.map(id => new ObjectId(id)) } }
        : {},
      { projection: { folder_id: 1, project_id: 1, kind: 1 } }
    )
    .toArray()
  const existingHomes = new Map(
    existingItems
      .filter(item => item.kind === 'home')
      .map(item => [String(item.project_id), String(item.folder_id)])
  )
  const existingShortcuts = new Set(
    existingItems.map(item => `${item.folder_id}:${item.project_id}`)
  )

  const plan = planMigration({
    tags: usable,
    projects,
    existingFolders,
    existingHomes,
    existingShortcuts,
  })

  const homes = plan.items.filter(item => item.kind === 'home').length
  const summary = {
    tags: tags.length,
    alreadyConverted: tags.filter(tag => done.has(String(tag._id))).length,
    skippedTags: tags.filter(tag => !ID.test(String(tag.user_id))).length,
    users: new Set(plan.folders.map(folder => folder.owner_id)).size,
    folders: plan.folders.length,
    homes,
    shortcuts: plan.items.length - homes,
    ...plan.skipped,
    dryRun,
  }
  log(
    `${dryRun ? '[dry run] ' : ''}${summary.folders} folders for ${summary.users} users, ` +
      `${summary.homes} projects moved in, ${summary.shortcuts} shortcuts; ` +
      `left out: ${summary.deletedProject} deleted projects, ` +
      `${summary.noAccess} projects the user can no longer open`
  )
  if (dryRun) return summary

  await foldersCol.createIndexes(FOLDER_INDEXES)
  await itemsCol.createIndexes(ITEM_INDEXES)
  const now = new Date()
  for (const batch of chunks(plan.folders, BATCH)) {
    await foldersCol.bulkWrite(
      batch.map(folder => ({
        updateOne: {
          filter: { _id: new ObjectId(folder._id) },
          update: {
            $setOnInsert: {
              owner_id: new ObjectId(folder.owner_id),
              name: folder.name,
              ...(folder.color ? { color: folder.color } : {}),
              parent_id: folder.parent_id ? new ObjectId(folder.parent_id) : null,
              migrated_from_tag: true,
              created_at: now,
              updated_at: now,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    )
  }
  for (const batch of chunks(plan.items, BATCH)) {
    await itemsCol.bulkWrite(
      batch.map(item => ({
        updateOne: {
          filter: {
            folder_id: new ObjectId(item.folder_id),
            project_id: new ObjectId(item.project_id),
          },
          update: {
            $setOnInsert: {
              kind: item.kind,
              user_id: new ObjectId(item.user_id),
              created_at: now,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    )
  }
  // Converted: never again, whatever happens to the folder from now on
  for (const batch of chunks(usable, BATCH)) {
    await doneCol.bulkWrite(
      batch.map(tag => ({
        updateOne: {
          filter: { _id: tag._id },
          update: { $setOnInsert: { at: now } },
          upsert: true,
        },
      })),
      { ordered: false }
    )
  }
  return summary
}
