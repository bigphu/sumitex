/**
 * Drag a box over the empty space of the Drive-style dashboard to select
 * every item it touches; with Ctrl, Cmd or Shift held, those are added to
 * what was selected. Items are the elements with a data-drive-key.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export type Box = { left: number; top: number; width: number; height: number }

const START_AFTER = 4 // pixels, so a click on the background is only a click

export function useBoxSelect(
  containerRef: React.RefObject<HTMLElement>,
  onSelect: (keys: string[], additive: boolean) => void,
  onStart: () => void
) {
  const [box, setBox] = useState<Box | null>(null)
  const drag = useRef<{ x: number; y: number; additive: boolean; moved: boolean } | null>(null)
  // A box just ended: the click that follows doesn't clear the selection
  const justBoxed = useRef(false)

  const onMouseDown = useCallback(
    (event: React.MouseEvent) => {
      if (event.button !== 0) return
      const target = event.target as HTMLElement
      if (
        target.closest(
          '[data-drive-key], button, a, input, label, select, textarea, [role=menu], .dropdown-menu'
        )
      ) {
        return
      }
      drag.current = {
        x: event.clientX,
        y: event.clientY,
        additive: event.ctrlKey || event.metaKey || event.shiftKey,
        moved: false,
      }
    },
    []
  )

  useEffect(() => {
    const move = (event: MouseEvent) => {
      const start = drag.current
      const container = containerRef.current
      if (!start || !container) return
      const dx = event.clientX - start.x
      const dy = event.clientY - start.y
      if (!start.moved) {
        if (Math.hypot(dx, dy) < START_AFTER) return
        start.moved = true
        onStart()
      }
      event.preventDefault()
      const left = Math.min(start.x, event.clientX)
      const top = Math.min(start.y, event.clientY)
      const right = Math.max(start.x, event.clientX)
      const bottom = Math.max(start.y, event.clientY)
      const frame = container.getBoundingClientRect()
      setBox({
        left: left - frame.left,
        top: top - frame.top,
        width: right - left,
        height: bottom - top,
      })
      const keys: string[] = []
      container.querySelectorAll<HTMLElement>('[data-drive-key]').forEach(el => {
        const r = el.getBoundingClientRect()
        if (r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom) {
          keys.push(el.dataset.driveKey!)
        }
      })
      onSelect(keys, start.additive)
    }
    const up = () => {
      if (drag.current?.moved) {
        justBoxed.current = true
        window.setTimeout(() => {
          justBoxed.current = false
        }, 0)
      }
      drag.current = null
      setBox(null)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [containerRef, onSelect, onStart])

  return { box, onMouseDown, justBoxed }
}
