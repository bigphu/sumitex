import { Tag } from '../../../../../app/src/Features/Tags/types'
import {
  GetProjectsResponseBody,
  Sort,
} from '../../../../../types/project/dashboard/api'
import { deleteJSON, getJSON, postJSON } from '../../../infrastructure/fetch-json'

export function getProjects(sortBy: Sort): Promise<GetProjectsResponseBody> {
  return postJSON('/api/project', { body: { sort: sortBy } })
}

// SumiTeX: these call the dashboard folder routes (modules/sumitex,
// folders/FolderRouter.mjs), which answer as the tag routes did. Putting
// your own project in a folder moves it there; someone else's gets a
// shortcut.
const FOLDERS = '/sumitex/folders'

// SumiTeX: your folders, then those shared with you
export function getFolders(): Promise<Tag[]> {
  return getJSON(FOLDERS)
}

export function createTag(
  name: string,
  color?: string,
  parentId?: string | null // SumiTeX: a folder inside another
): Promise<Tag> {
  return postJSON(FOLDERS, {
    body: { name, color, ...(parentId ? { parentId } : {}) },
  })
}

// SumiTeX: move a folder inside another, or to the top (parentId null)
export function moveTag(tagId: string, parentId: string | null) {
  return postJSON(`${FOLDERS}/${tagId}/move`, { body: { parentId } })
}

export function editTag(
  tagId: string,
  newTagName: string,
  newTagColor?: string
) {
  return postJSON(`${FOLDERS}/${tagId}/edit`, {
    body: { name: newTagName, color: newTagColor },
  })
}

export function deleteTag(tagId: string) {
  return deleteJSON(`${FOLDERS}/${tagId}`)
}

export function addProjectsToTag(tagId: string, projectIds: string[]) {
  return postJSON(`${FOLDERS}/${tagId}/projects`, {
    body: {
      projectIds,
    },
  })
}

export function removeProjectFromTag(tagId: string, projectId: string) {
  return postJSON(`${FOLDERS}/${tagId}/projects/remove`, {
    body: { projectIds: [projectId] },
  })
}

export function removeProjectsFromTag(tagId: string, projectIds: string[]) {
  return postJSON(`${FOLDERS}/${tagId}/projects/remove`, {
    body: {
      projectIds,
    },
  })
}

export function archiveProject(projectId: string) {
  return postJSON(`/project/${projectId}/archive`)
}

export function deleteProject(projectId: string) {
  return deleteJSON(`/project/${projectId}`)
}

export function leaveProject(projectId: string) {
  return postJSON(`/project/${projectId}/leave`)
}

export function renameProject(projectId: string, newName: string) {
  return postJSON(`/project/${projectId}/rename`, {
    body: {
      newProjectName: newName,
    },
  })
}

export function trashProject(projectId: string) {
  return postJSON(`/project/${projectId}/trash`)
}

export function unarchiveProject(projectId: string) {
  return deleteJSON(`/project/${projectId}/archive`)
}

export function untrashProject(projectId: string) {
  return deleteJSON(`/project/${projectId}/trash`)
}
