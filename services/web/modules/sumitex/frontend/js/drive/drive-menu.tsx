/**
 * The right-click menu of the Drive-style dashboard (drive-view.tsx fills
 * it; folder-actions.tsx for a folder): at the pointer, or under the item
 * when opened from the keyboard (Shift+F10, the menu key) or the "⋮" button.
 * Arrow keys move, Enter picks, Escape or a click elsewhere closes it.
 *
 * An entry with `on` is a switch: picking it leaves the menu open, to see it
 * change. `beside` puts a small button at the end of an entry's row.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import classNames from 'classnames'

export type MenuEntry =
  | {
      label: string
      icon?: React.ReactNode
      keys?: string
      hint?: string // a second, smaller line
      on?: boolean
      onSelect: () => void
      beside?: { label: string; icon: React.ReactNode; onSelect: () => void }
      danger?: boolean
      disabled?: boolean
    }
  | 'divider'

const MARGIN = 8
const ITEMS =
  '[role=menuitem]:not([disabled]), [role=menuitemcheckbox]:not([disabled])'

/** No dividers at the ends or twice in a row */
export const tidy = (entries: MenuEntry[]) =>
  entries.filter(
    (entry, i, all) =>
      entry !== 'divider' ||
      (i > 0 && all[i - 1] !== 'divider' && all.slice(i).some(e => e !== 'divider'))
  )

export default function DriveMenu({
  x,
  y,
  entries,
  label,
  title,
  onClose,
}: {
  x: number
  y: number
  entries: MenuEntry[]
  label: string
  title?: { name: string; detail?: string; icon?: React.ReactNode }
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState({ left: x, top: y })
  const count = entries.length

  // Kept inside the window (a switch can add entries)
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    setPlace({
      left: Math.max(MARGIN, Math.min(x, window.innerWidth - box.width - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, window.innerHeight - box.height - MARGIN)),
    })
  }, [x, y, count])

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>(ITEMS)?.focus()
    const menu = ref.current
    return () => {
      // Back to where the keyboard was, unless something else has it now
      if (menu?.contains(document.activeElement) || document.activeElement === document.body) {
        before?.focus?.({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => {
    const away = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    const close = () => onClose()
    document.addEventListener('mousedown', away, true)
    document.addEventListener('contextmenu', away, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    document.addEventListener('scroll', away, true)
    return () => {
      document.removeEventListener('mousedown', away, true)
      document.removeEventListener('contextmenu', away, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      document.removeEventListener('scroll', away, true)
    }
  }, [onClose])

  const onKeyDown = (event: React.KeyboardEvent) => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])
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
      {title && (
        <div className="sx-drive-menu-title" role="presentation">
          {title.icon}
          <span className="sx-drive-menu-title-text">
            <span className="sx-drive-menu-title-name" translate="no">
              {title.name}
            </span>
            {title.detail && (
              <span className="sx-drive-menu-hint">{title.detail}</span>
            )}
          </span>
        </div>
      )}
      {entries.map((entry, index) => {
        if (entry === 'divider') {
          return <div key={`d${index}`} className="sx-drive-menu-divider" role="separator" />
        }
        const isSwitch = entry.on !== undefined
        const { beside } = entry
        return (
          <div key={entry.label} className="sx-drive-menu-row" role="none">
            <button
              type="button"
              role={isSwitch ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={isSwitch ? entry.on : undefined}
              aria-label={entry.label}
              aria-description={entry.hint}
              className={classNames('sx-drive-menu-item', {
                'sx-drive-menu-danger': entry.danger,
              })}
              disabled={entry.disabled}
              onClick={() => {
                if (!isSwitch) onClose()
                entry.onSelect()
              }}
            >
              <span className="sx-drive-menu-icon" aria-hidden="true">
                {entry.icon}
              </span>
              <span className="sx-drive-menu-label">
                {entry.label}
                {entry.hint && <span className="sx-drive-menu-hint">{entry.hint}</span>}
              </span>
              {entry.keys && (
                <kbd className="sx-drive-menu-keys" aria-hidden="true">
                  {entry.keys}
                </kbd>
              )}
              {isSwitch && (
                <span
                  className={classNames('sx-switch', { 'sx-switch-on': entry.on })}
                  aria-hidden="true"
                />
              )}
            </button>
            {beside && (
              <button
                type="button"
                role="menuitem"
                className="sx-drive-menu-beside"
                aria-label={beside.label}
                title={beside.label}
                onClick={() => {
                  onClose()
                  beside.onSelect()
                }}
              >
                {beside.icon}
              </button>
            )}
          </div>
        )
      })}
    </div>,
    document.body
  )
}
