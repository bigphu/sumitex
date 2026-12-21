// SumiTeX: who one of your folders is shared with (the link: its role)
export type SharedTo = {
  people: { id: string; name: string; role: 'viewer' | 'reviewer' | 'editor' }[]
  link: 'viewer' | 'reviewer' | 'editor' | null
  joined?: number // how many of the people have it only through the link
}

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
  // SumiTeX: a folder someone shared with you, and your role in it (is_new:
  // you haven't opened it yet)
  shared?: {
    role: 'viewer' | 'reviewer' | 'editor'
    // what you may do in it (ProjectPermissions.mjs)
    permissions?: string[]
    owner?: string | null
    is_new?: boolean
    can_add?: boolean // you may put projects and folders in it
    made_by_you?: boolean // a folder you made in someone else's
    link?: boolean // anyone with a link can open it too
  }
  // SumiTeX: one of your folders that you shared (with people or a link)
  shared_out?: boolean
  shared_to?: SharedTo // SumiTeX
  editors_add?: boolean // SumiTeX: false: only you add to it, not its editors
}
