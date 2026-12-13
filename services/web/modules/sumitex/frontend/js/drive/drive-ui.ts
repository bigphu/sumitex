/**
 * What the Drive-style dashboard's items (drive-items.tsx) need from the
 * view that holds them (drive-view.tsx): the selection, and what clicks,
 * drags and menus do.
 */
import { createContext, useContext } from 'react'
import type { DriveItem } from './drive-model'
import type { DraggedItems } from './drag-items'

export type DriveLayout = 'list' | 'grid'

/** "+ New › New folder" in the sidebar asks the view for its dialog */
export const NEW_FOLDER_EVENT = 'sumitex:new-folder'

export type DriveUi = {
  layout: DriveLayout
  selected: Set<string>
  tabbableKey: string | null
  showLocation: boolean
  openFolderId?: string
  onClick: (event: React.MouseEvent, item: DriveItem) => void
  onCheck: (item: DriveItem) => void
  onOpen: (item: DriveItem, newTab?: boolean) => void
  onMenu: (event: React.MouseEvent, item: DriveItem) => void
  onDragStart: (event: React.DragEvent, item: DriveItem) => void
  onDragEnd: () => void
  onFocus: (item: DriveItem) => void
  moveTo: (target: string | null, items: DraggedItems) => void
}

export const DriveUiContext = createContext<DriveUi | null>(null)

export function useDriveUi() {
  const ui = useContext(DriveUiContext)
  if (!ui) throw new Error('useDriveUi outside the Drive view')
  return ui
}
