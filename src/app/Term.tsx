import type { ReactNode } from 'react'
import styles from './Term.module.css'
import { Tip } from './Tip'

/** A word that has a meaning: a dotted underline, and the meaning in a tip on hover and on keyboard focus. */
export function Term({ meaning, children }: { meaning: string; children: ReactNode }) {
  return (
    <Tip label={meaning} side="top">
      <span className={styles.term} tabIndex={0} data-term="">
        {children}
      </span>
    </Tip>
  )
}
