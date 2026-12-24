import { clsx } from 'clsx'
import buttons from '../app/buttons.module.css'
import { CaretRight } from '../icons/icons'

export interface StartButtonProps {
  /** The title of the walkthrough, which the name of the button says: a list has one Start for each. */
  title: string
  onClick: () => void
  large?: boolean
  hidden?: boolean
}

/** The button that plays one walkthrough of a list, the same in the panel and on the Overview. */
export function StartButton({ title, onClick, large, hidden }: StartButtonProps) {
  return (
    <button
      type="button"
      hidden={hidden}
      className={clsx(buttons.button, buttons.outline, large && buttons.large)}
      aria-label={`Start ${title}`}
      onClick={onClick}
    >
      Start
      <CaretRight size={14} />
    </button>
  )
}
