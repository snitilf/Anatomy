import { Command as Cmdk } from 'cmdk'
import rows from '../app/rows.module.css'
import { clsx } from 'clsx'
import styles from './Picker.module.css'
import type { PickerItem } from './pickerItems'

export interface PickerListProps {
  label: string
  items: readonly PickerItem[]
  placeholder: string
  onPick: (value: string) => void
}

/** The searchable list inside a picker. It is its own script, so the search library loads when a picker first opens. */
export function PickerList({ label, items, placeholder, onPick }: PickerListProps) {
  const groups = [...new Set(items.map((i) => i.group ?? ''))]
  return (
    <Cmdk label={label} loop className={styles.root}>
      <Cmdk.Input className={styles.input} name="picker-search" placeholder={placeholder} autoFocus />
      <Cmdk.List className={styles.list}>
        <Cmdk.Empty className={styles.empty}>No match.</Cmdk.Empty>
        {groups.map((group) => (
          <Cmdk.Group key={group} heading={group || undefined} className={styles.group}>
            {items
              .filter((i) => (i.group ?? '') === group)
              .map((item) => (
                <Cmdk.Item key={item.value} value={item.value} keywords={[item.label]} className={clsx(rows.row, rows.nav)} onSelect={() => onPick(item.value)}>
                  {item.label}
                </Cmdk.Item>
              ))}
          </Cmdk.Group>
        ))}
      </Cmdk.List>
    </Cmdk>
  )
}
