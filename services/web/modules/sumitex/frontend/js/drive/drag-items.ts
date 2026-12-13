/**
 * Dragging items around the Drive-style dashboard: projects and folders
 * from the list or grid onto folders (tiles, rows, the path at the top, the
 * sidebar's tree) or onto "Your projects" (the top).
 *
 * A drag carries every selected item when it starts on a selected one. It
 * also says what the sidebar's tree (folders/folder-list.tsx) understands:
 * the projects, or the one folder.
 */
import { PROJECTS_DRAG_TYPE } from '../folders/drag-projects'

export const ITEMS_DRAG_TYPE = 'application/x-sumitex-items'
export const FOLDER_DRAG_TYPE = 'application/x-sumitex-folder'

export type DraggedItems = { projects: string[]; folders: string[] }

// The folder being dragged: dragover can't read the drag data itself
let draggedFolderId: string | null = null
export const getDraggedFolder = () => draggedFolderId
export const setDraggedFolder = (id: string | null) => {
  draggedFolderId = id
}

export function startItemsDrag(
  event: React.DragEvent,
  items: DraggedItems,
  label: string
) {
  const { projects, folders } = items
  event.dataTransfer.setData(ITEMS_DRAG_TYPE, JSON.stringify(items))
  if (folders.length === 0) {
    event.dataTransfer.setData(PROJECTS_DRAG_TYPE, JSON.stringify(projects))
  }
  if (folders.length === 1 && projects.length === 0) {
    event.dataTransfer.setData(FOLDER_DRAG_TYPE, folders[0])
    draggedFolderId = folders[0]
  }
  event.dataTransfer.setData('text/plain', label)
  event.dataTransfer.effectAllowed = 'move'

  // A small label to drag, rather than a picture of the whole tile
  const tag = document.createElement('div')
  tag.className = 'sx-project-drag-label'
  tag.textContent = label
  document.body.appendChild(tag)
  event.dataTransfer.setDragImage(tag, 12, 12)
  window.setTimeout(() => tag.remove(), 0)
}

export function endItemsDrag() {
  draggedFolderId = null
}

/** Does this drag carry dashboard items? */
export const carriesItems = (event: React.DragEvent) =>
  event.dataTransfer.types.includes(ITEMS_DRAG_TYPE) ||
  event.dataTransfer.types.includes(PROJECTS_DRAG_TYPE)

export function droppedItems(event: React.DragEvent): DraggedItems {
  const read = (type: string) => {
    try {
      return JSON.parse(event.dataTransfer.getData(type))
    } catch {
      return null
    }
  }
  const strings = (value: unknown) =>
    Array.isArray(value) ? value.filter(id => typeof id === 'string') : []
  const items = read(ITEMS_DRAG_TYPE)
  if (items) {
    return { projects: strings(items.projects), folders: strings(items.folders) }
  }
  return { projects: strings(read(PROJECTS_DRAG_TYPE)), folders: [] }
}
