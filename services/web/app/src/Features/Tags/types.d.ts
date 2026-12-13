export type Tag = {
  _id: string
  user_id: string
  name: string
  color?: string
  project_ids?: string[]
  parent_id?: string | null // SumiTeX: the folder this one sits in
  // SumiTeX: of project_ids, those that are shortcuts (the rest live here)
  shortcut_ids?: string[]
  updated_at?: string // SumiTeX: when the folder was last renamed or moved
}
