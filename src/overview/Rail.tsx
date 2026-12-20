import { Menu } from '@base-ui/react/menu'
import { clsx } from 'clsx'
import { ChevronDown } from 'lucide-react'
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { GroupDot } from '../app/GroupDot'
import menu from '../app/menu.module.css'
import rowStyles from '../app/rows.module.css'
import { sectionEntries, type GroupBlock, type SectionId } from './brief'
import { ListIcon, type ListIconName } from './cells'
import { SECTION_LABEL } from './classes'
import { FilterField } from './fields'
import styles from './Overview.module.css'
import type { Brief } from './useBrief'
import type { Sections } from './useSections'

const ICON: Record<SectionId, ListIconName> = { start: 'start', parts: 'parts', connections: 'connections', open: 'questions', yours: 'yours', scope: 'scope' }

const groupsOf = ({ base, view }: Brief): GroupBlock[] => (base.hasGroups ? view.groups.filter((g) => g.head) : [])

interface ItemProps {
  icon: ReactNode
  label: string
  count?: number | undefined
  current?: boolean
  disabled?: boolean | undefined
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  title?: string
  'data-rail'?: string
  'data-rail-group'?: string
}

function Item({ icon, label, count, current, disabled, onClick, title, ...rest }: ItemProps) {
  return (
    <button
      type="button"
      className={clsx(rowStyles.row, rowStyles.nav, styles.navItem)}
      aria-current={current ? 'true' : undefined}
      title={title}
      disabled={disabled}
      onClick={onClick}
      {...rest}
    >
      {icon}
      <span className={styles.navText} data-text={label} dir="auto">
        <span>{label}</span>
      </span>
      {count !== undefined && <span className={styles.navCount}>{count}</span>}
    </button>
  )
}

/**
 * The left list: the filter on top, the sections with their counts, and the groups. It stays still while the page scrolls, and the
 * section in view is lit, with the group at the top of the page while the parts are in view. It scrolls inside itself when it is long.
 */
export function Rail({ brief, nav, onGroup }: { brief: Brief; nav: Sections; onGroup: (key: string) => void }) {
  const entries = sectionEntries(brief.base, brief.view)
  const groups = groupsOf(brief)
  const scroll = useRef<HTMLDivElement>(null)
  // The lit item stays in view in a long list. Only the list moves, never the page.
  useEffect(() => {
    const box = scroll.current
    const item = [...(box?.querySelectorAll<HTMLElement>('[aria-current="true"]') ?? [])].at(-1)
    if (!box || !item) return
    const b = box.getBoundingClientRect()
    const i = item.getBoundingClientRect()
    if (i.top < b.top) box.scrollTop -= b.top - i.top + 8
    else if (i.bottom > b.bottom) box.scrollTop += i.bottom - b.bottom + 8
  }, [nav.active, nav.group])
  return (
    <nav className={styles.rail} aria-label="Overview">
      <FilterField className={styles.railFilter} />
      <div ref={scroll} className={styles.railScroll}>
        <ul className={styles.railList}>
          {entries.map((e) => (
            <li key={e.id}>
              <Item
                icon={<ListIcon name={ICON[e.id]} />}
                label={e.label}
                count={e.count}
                disabled={e.absent}
                current={nav.active === e.id}
                data-rail={e.id}
                onClick={(event) => nav.jump(e.id, 'heading', event.detail === 0)}
              />
            </li>
          ))}
        </ul>
        {groups.length > 0 && (
          <div className={styles.railBlock}>
            <p className={clsx(SECTION_LABEL, styles.railLabel)}>Groups</p>
            <ul className={styles.railList} data-groups="">
              {groups.map((g) => (
                <li key={g.key}>
                  <Item
                    icon={
                      <span className={styles.navMarker}>
                        <GroupDot target={g.marker} />
                      </span>
                    }
                    label={g.label}
                    count={g.rows.length}
                    title={g.label}
                    current={nav.group === g.key}
                    data-rail-group={g.key}
                    onClick={() => onGroup(g.key)}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </nav>
  )
}

/** Under 900px: one sticky row over the page with the sections, the groups in a menu, and the filter. */
export function SectionRow({ brief, nav, onGroup }: { brief: Brief; nav: Sections; onGroup: (key: string) => void }) {
  const entries = sectionEntries(brief.base, brief.view)
  const groups = groupsOf(brief)
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const box = list.current
    const item = box?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!box || !item) return
    if (item.offsetLeft < box.scrollLeft) box.scrollLeft = item.offsetLeft
    else if (item.offsetLeft + item.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = item.offsetLeft + item.offsetWidth - box.clientWidth
  }, [nav.active])
  return (
    <nav className={styles.sectionRow} aria-label="Overview">
      <ul ref={list} className={styles.pills}>
        {entries.map((e) => (
          <li key={e.id} data-pill-item={e.id}>
            <button
              type="button"
              className={clsx(rowStyles.row, rowStyles.nav, styles.pill)}
              disabled={e.absent}
              data-rail={e.id}
              aria-current={nav.active === e.id ? 'true' : undefined}
              onClick={(event) => nav.jump(e.id, 'heading', event.detail === 0)}
            >
              <span>{e.id === 'open' ? 'Questions' : e.label}</span>
              {e.count !== undefined && <span className={styles.navCount}>{e.count}</span>}
            </button>
          </li>
        ))}
      </ul>
      {groups.length > 0 && (
        <Menu.Root>
          <Menu.Trigger className={clsx(rowStyles.row, rowStyles.nav, styles.pill, styles.groupsPill)}>
            Groups
            <ChevronDown size={12} strokeWidth={1.5} aria-hidden="true" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className={menu.positioner} side="bottom" align="end" sideOffset={4} collisionPadding={8}>
              <Menu.Popup className={clsx(menu.popup, styles.groupsMenu)} data-dismissible>
                {groups.map((g) => (
                  <Menu.Item key={g.key} className={clsx(rowStyles.row, rowStyles.nav)} onClick={() => onGroup(g.key)}>
                    <span className={styles.navMarker}>
                      <GroupDot target={g.marker} />
                    </span>
                    <span className={styles.menuName} dir="auto">
                      {g.label}
                    </span>
                    <span className={styles.navCount}>{g.rows.length}</span>
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}
      <FilterField className={styles.barFilter} />
    </nav>
  )
}
