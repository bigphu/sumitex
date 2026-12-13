/**
 * One short message at a time at the bottom of the dashboard ("Moved 2
 * items to Teaching"), gone after a few seconds (drive-view.tsx shows it).
 */
import { useSyncExternalStore } from 'react'

let notice: { text: string; id: number } | null = null
let timer: number | undefined
let count = 0
const listeners = new Set<() => void>()

const changed = () => listeners.forEach(listener => listener())

export function notify(text: string) {
  notice = { text, id: ++count }
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    notice = null
    changed()
  }, 5000)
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
