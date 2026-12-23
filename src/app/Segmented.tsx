import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import styles from './Segmented.module.css'

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
}

interface SegmentedProps<T extends string> {
  /** The name of the group, for a screen reader. */
  label: string
  value: T
  options: readonly SegmentedOption<T>[]
  onChange: (value: T) => void
}

/**
 * The segmented control of the app, which picks one value for a field: a filled ground under the selected segment.
 * It is a radiogroup with one stop in the tab order. The arrow keys move focus and the selection together and wrap;
 * Home and End jump to the ends.
 */
export function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  const segments = useRef<(HTMLButtonElement | null)[]>([])

  function move(event: KeyboardEvent<HTMLButtonElement>, from: number) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    let to: number | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') to = (from + 1) % options.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') to = (from - 1 + options.length) % options.length
    else if (event.key === 'Home') to = 0
    else if (event.key === 'End') to = options.length - 1
    if (to === undefined) return
    event.preventDefault()
    const next = options[to]
    if (!next) return
    segments.current[to]?.focus()
    if (next.value !== value) onChange(next.value)
  }

  return (
    <div role="radiogroup" aria-label={label} className={styles.track}>
      {options.map((option, index) => {
        const on = option.value === value
        return (
          <button
            key={option.value}
            ref={(el) => {
              segments.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={on}
            className={styles.segment}
            tabIndex={on ? 0 : -1}
            onClick={() => {
              if (!on) onChange(option.value)
            }}
            onKeyDown={(event) => move(event, index)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
