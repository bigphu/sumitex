/**
 * One short message at a time at the bottom of the dashboard ("Moved 2
 * items to Teaching"), gone after a few seconds (drive-view.tsx shows it).
 * One with an action ("Undo") stays longer.
 */
import { useSyncExternalStore } from 'react'

export type NoticeAction = { label: string; run: () => void }
type Notice = { text: string; id: number; action?: NoticeAction }

let notice: Notice | null = null
let timer: number | undefined
let count = 0
const listeners = new Set<() => void>()

const changed = () => listeners.forEach(listener => listener())

export function dismissNotice() {
  window.clearTimeout(timer)
  notice = null
  changed()
}

/** @param ms how long it stays, for work that takes longer */
export function notify(text: string, action?: NoticeAction, ms?: number) {
  notice = { text, id: ++count, action }
  window.clearTimeout(timer)
  timer = window.setTimeout(dismissNotice, ms ?? (action ? 12000 : 5000))
  changed()
}

export function useNotice() {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => notice
  )
}
