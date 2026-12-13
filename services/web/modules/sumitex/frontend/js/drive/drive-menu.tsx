/**
 * The right-click menu of the Drive-style dashboard (drive-view.tsx fills
 * it): at the pointer, or under the item when opened from the keyboard
 * (Shift+F10, the menu key) or the "⋮" button. Arrow keys move, Enter picks,
 * Escape or a click elsewhere closes it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import classNames from 'classnames'

export type MenuEntry =
  | {
      label: string
      icon?: React.ReactNode
      keys?: string
      onSelect: () => void
      danger?: boolean
      disabled?: boolean
    }
  | 'divider'

const MARGIN = 8

export default function DriveMenu({
  x,
  y,
  entries,
  label,
  onClose,
}: {
  x: number
  y: number
  entries: MenuEntry[]
  label: string
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ left: x, top: y })

  // Kept inside the window
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    setPlace({
      left: Math.max(MARGIN, Math.min(x, window.innerWidth - box.width - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, window.innerHeight - box.height - MARGIN)),
    })
  }, [x, y])

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role=menuitem]:not([disabled])')?.focus()
    const away = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    const close = () => onClose()
    document.addEventListener('mousedown', away, true)
    document.addEventListener('contextmenu', away, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    document.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', away, true)
      document.removeEventListener('contextmenu', away, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      document.removeEventListener('scroll', close, true)
    }
  }, [onClose])

  const onKeyDown = (event: React.KeyboardEvent) => {
    const items = Array.from(
      ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? []
    )
    const at = items.indexOf(document.activeElement as HTMLElement)
    const go = (index: number) => {
      event.preventDefault()
      items[(index + items.length) % items.length]?.focus()
    }
    if (event.key === 'ArrowDown') go(at + 1)
    else if (event.key === 'ArrowUp') go(at - 1)
    else if (event.key === 'Home') go(0)
    else if (event.key === 'End') go(items.length - 1)
    else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      onClose()
    }
    event.stopPropagation()
  }

  return createPortal(
    <div
      ref={ref}
      className="sx-drive-menu"
      role="menu"
      aria-label={label}
      style={{ left: place.left, top: place.top }}
      onKeyDown={onKeyDown}
      onContextMenu={event => event.preventDefault()}
    >
      {entries.map((entry, index) =>
        entry === 'divider' ? (
          <div key={`d${index}`} className="sx-drive-menu-divider" role="separator" />
        ) : (
          <button
            key={entry.label}
            type="button"
            role="menuitem"
            className={classNames('sx-drive-menu-item', {
              'sx-drive-menu-danger': entry.danger,
            })}
            disabled={entry.disabled}
            onClick={() => {
              onClose()
              entry.onSelect()
            }}
          >
            <span className="sx-drive-menu-icon" aria-hidden="true">
              {entry.icon}
            </span>
            <span className="sx-drive-menu-label">{entry.label}</span>
            {entry.keys && (
              <kbd className="sx-drive-menu-keys" aria-hidden="true">
                {entry.keys}
              </kbd>
            )}
          </button>
        )
      )}
    </div>,
    document.body
  )
}
