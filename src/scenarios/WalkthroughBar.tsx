import { clsx } from 'clsx'
import { ChevronRight, Play } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { lastInputWasKeyboard } from '../app/inputMode'
import { Kbd } from '../app/Kbd'
import { useAppStore } from '../app/store'
import { Tip } from '../app/Tip'
import { useCommand, useCommands, type CommandView } from '../commands/context'
import { currentStep } from './step'
import styles from './WalkthroughBar.module.css'

/** Previous: a quiet icon button. A button that is off keeps its place and its focus. */
function IconStep({ view, label, disabled }: { view: CommandView; label: string; disabled?: boolean }) {
  const Icon = view.command.icon
  return (
    <Tip label={label} keys={view.shortcut} side="top">
      <button
        type="button"
        className={clsx(buttons.button, buttons.quiet, buttons.small, buttons.icon)}
        aria-label={label}
        aria-disabled={disabled || undefined}
        onClick={() => !disabled && view.run()}
      >
        <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </Tip>
  )
}

/**
 * The walkthrough, one step at a time, as a compact bar over the bottom of the map.
 * The controls are its bottom row, so Next stays under the pointer when the caption changes length.
 * On the last step, the place of the title offers the board's next walkthrough, so the bar keeps its height.
 * The bar says it covers the map (`data-covers-map`), so the camera keeps the parts of a step above it.
 * Playing moves the highlight on the map. It runs nothing.
 */
export function WalkthroughBar() {
  const { board, walkthrough } = useAppStore(useShallow((s) => ({ board: s.board, walkthrough: s.walkthrough })))
  const next = useCommand('walkthrough.next')
  const previous = useCommand('walkthrough.previous')
  const close = useCommand('walkthrough.close')
  const { context } = useCommands()
  const nextButton = useRef<HTMLButtonElement>(null)
  const [instant] = useState(lastInputWasKeyboard)
  const startedFocus = useRef(false)
  const step = currentStep({ board, walkthrough })
  const running = step !== undefined

  // Focus moves to Next, so the arrow keys and Enter work at once.
  useEffect(() => {
    if (!running) return
    // The focus that starts the walkthrough is not a request for the tooltip, which would cover the caption.
    startedFocus.current = true
    nextButton.current?.focus({ preventScroll: true })
    // If Next already had focus nothing opened, so the flag must not wait for a later, real keyboard focus.
    const settled = requestAnimationFrame(() => {
      startedFocus.current = false
    })
    return () => cancelAnimationFrame(settled)
    // A new walkthrough played from the last step of another starts with focus on Next too.
  }, [running, step?.scenario.id])
  // A step taken with focus on the map or on nothing moves focus to the card it is about. Anything else, the bar's buttons included, keeps its focus.
  const stepped = useRef<{ scenario: string; index: number }>(undefined)
  const walkedTo = step?.focusParts[0]
  useEffect(() => {
    const was = stepped.current
    stepped.current = step ? { scenario: step.scenario.id, index: step.index } : undefined
    if (!step || !walkedTo || !was || was.scenario !== step.scenario.id || was.index === step.index) return
    const at = document.activeElement
    if (at && at !== document.body && !at.closest('.react-flow')) return
    document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(walkedTo)}"]`)?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the step is the only trigger
  }, [step?.scenario.id, step?.index])
  const quietFocus = useCallback(() => {
    const was = startedFocus.current
    startedFocus.current = false
    return was
  }, [])

  // Toasts sit above the bar while it plays: it tells the toaster how much of the bottom it holds.
  const bar = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = bar.current
    if (!running || !el) return
    const root = document.documentElement
    const place = () => {
      const edge = el.parentElement?.getBoundingClientRect().bottom ?? window.innerHeight
      const gap = window.innerHeight - edge + (parseFloat(getComputedStyle(el).bottom) || 0)
      root.style.setProperty('--toast-floor', `${Math.ceil(gap + el.offsetHeight + 8)}px`)
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(el)
    window.addEventListener('resize', place)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', place)
      root.style.removeProperty('--toast-floor')
    }
  }, [running, step?.index])

  if (!step || !board) return null
  const total = step.scenario.steps.length
  const last = step.index === total - 1
  const scenarios = board.scenarios
  const following = last ? scenarios[scenarios.findIndex((s) => s.id === step.scenario.id) + 1] : undefined
  return (
    <section ref={bar} className={styles.bar} aria-label={`Walkthrough: ${step.scenario.title}`} data-instant={instant || undefined} data-covers-map="">
      <p className={styles.caption} aria-live="polite" aria-atomic="true">
        {step.caption}
      </p>
      <div className={styles.controls}>
        {following ? (
          <button
            type="button"
            className={clsx(buttons.button, buttons.quiet, buttons.small, styles.following)}
            onClick={() => context().shell.playWalkthrough(following.id, { next: true })}
          >
            <Play size={12} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
            <span className={styles.followingText}>Play next: {following.title}</span>
          </button>
        ) : (
          <p className={styles.title}>{step.scenario.title}</p>
        )}
        <p className={styles.count} aria-live="polite">
          <span className="sr-only">
            Step {step.index + 1} of {total}
          </span>
          <span aria-hidden="true">
            {step.index + 1} / {total}
          </span>
        </p>
        {/* The key cap is the button: it shows the key that does the same. */}
        <Tip label="Close walkthrough" side="top">
          <button
            type="button"
            className={clsx(buttons.button, buttons.quiet, buttons.small, styles.esc)}
            aria-label="Close walkthrough"
            onClick={() => close.run()}
          >
            <Kbd hidden>Esc</Kbd>
          </button>
        </Tip>
        <IconStep view={previous} label="Previous" disabled={step.index === 0} />
        {/* One button for the main action, so it keeps its place and its focus from the first step to the last. */}
        <Tip label={last ? 'Done' : 'Next'} keys={(last ? close : next).shortcut} side="top" consumeReturnFocus={quietFocus}>
          <button
            ref={nextButton}
            type="button"
            className={clsx(buttons.button, buttons.primary, buttons.small, styles.main)}
            onClick={() => (last ? close : next).run()}
          >
            {last ? (
              'Done'
            ) : (
              <>
                Next
                <ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" />
              </>
            )}
          </button>
        </Tip>
      </div>
    </section>
  )
}
