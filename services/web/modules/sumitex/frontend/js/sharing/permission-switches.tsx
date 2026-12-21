/**
 * One switch for each thing someone may do (permissions.ts), in groups, on
 * their page of the Share popup.
 */
import { LABELS, cleanPermissions, type Permission } from './permissions'

const GROUPS: { title: string; items: Permission[] }[] = [
  { title: 'Text', items: ['edit', 'review'] },
  { title: 'Files', items: ['upload', 'organize', 'delete'] },
  { title: 'Copies and sharing', items: ['download', 'add', 'share'] },
]

export default function PermissionSwitches({
  id,
  value,
  shown,
  mine,
  notes = {},
  onChange,
}: {
  id: string
  value: Permission[]
  shown: Permission[]
  /** what you may give: your own */
  mine: Permission[]
  /** a reason one can't be switched, in place of its hint */
  notes?: Partial<Record<Permission, string>>
  onChange: (next: Permission[]) => void
}) {
  const row = (item: Permission) => {
    const included = item === 'review' && value.includes('edit')
    const on = value.includes(item) && !notes[item]
    const hint =
      notes[item] ??
      (!mine.includes(item)
        ? 'You don’t have this yourself'
        : included
          ? 'Part of editing'
          : LABELS[item].hint)
    const itemId = `${id}-${item}`
    return (
      <li key={item} className="sx-perm">
        <label className="sx-perm-text" htmlFor={itemId}>
          <span>{LABELS[item].label}</span>
          {hint && <span className="sx-perm-hint">{hint}</span>}
        </label>
        <button
          type="button"
          role="switch"
          id={itemId}
          className={`sx-switch${on ? ' sx-switch-on' : ''}`}
          aria-checked={on}
          disabled={included || Boolean(notes[item]) || !mine.includes(item)}
          onClick={() =>
            onChange(
              cleanPermissions(
                value.includes(item)
                  ? value.filter(other => other !== item)
                  : [...value, item]
              )
            )
          }
        />
      </li>
    )
  }

  return (
    <>
      {GROUPS.map(({ title, items }) => {
        const here = items.filter(item => shown.includes(item))
        if (!here.length) return null
        return (
          <section key={title} aria-label={title}>
            <h3 className="sx-share-heading">{title}</h3>
            <ul className="sx-share-people list-unstyled">{here.map(row)}</ul>
          </section>
        )
      })}
    </>
  )
}
