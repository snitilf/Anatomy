import { clsx } from 'clsx'
import { CaretRight, Play } from '../icons/icons'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { focusByHand } from '../app/drawerFocus'
import { Kbd } from '../app/Kbd'
import { isThing } from '../app/state'
import { useAppStore } from '../app/store'
import { Tip } from '../app/Tip'
import { useUi } from '../app/ui'
import { useCommand, useCommands, type CommandView } from '../commands/context'
import { ariaShortcut } from '../commands/keys'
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
        aria-keyshortcuts={ariaShortcut(view.command.keys?.[0])}
        data-command={view.command.id}
        onClick={() => !disabled && view.run()}
      >
        <Icon size={14} />
      </button>
    </Tip>
  )
}

/** Which step of how many. */
function Count({ at, of }: { at: number; of: number }) {
  return (
    <p className={styles.count} aria-live="polite">
      <span className="sr-only">
        Step {at} of {of}
      </span>
      <span aria-hidden="true">
        {at} / {of}
      </span>
    </p>
  )
}

/**
 * The walkthrough, one step at a time, as a compact bar over the map: at the bottom, until it would
 * hide something of a step there and the camera puts it in another place (`walkPlace.ts`).
 * The controls are its bottom row and its bottom edge stays, so Next stays under the pointer when the caption changes length.
 * On the last step, the place of the title offers the board's next walkthrough, so the bar keeps its height.
 * A thing chosen on the map puts the walkthrough aside: the bar is then one line in the same place, which says where the
 * user was, and a click on it goes back to the step. Its button is the main button, still under the pointer.
 * The bar says it covers the map (`data-covers-map`), so the camera keeps the parts of a step above it.
 * Playing moves the highlight on the map. It runs nothing.
 */
export function WalkthroughBar() {
  const { board, walkthrough, aside } = useAppStore(useShallow((s) => ({ board: s.board, walkthrough: s.walkthrough, aside: isThing(s.selection) })))
  const next = useCommand('walkthrough.next')
  const previous = useCommand('walkthrough.previous')
  const close = useCommand('walkthrough.close')
  const resume = useCommand('goto.board')
  const { context } = useCommands()
  const offScreen = useUi((u) => u.offScreen)
  const nextButton = useRef<HTMLButtonElement>(null)
  const step = currentStep({ board, walkthrough })
  const running = step !== undefined

  // Focus moves to Next, so the arrow keys and Enter work at once.
  useEffect(() => {
    if (!running) return
    focusByHand(nextButton.current)
    // A new walkthrough played from the last step of another starts with focus on Next too.
  }, [running, step?.scenario.id])
  // The hint goes once every part shows. Focus that was on it goes back to Next.
  const keepFocus = useCallback((hint: HTMLButtonElement) => {
    return () => {
      if (document.activeElement !== hint) return
      focusByHand(nextButton.current)
    }
  }, [])

  const bar = useRef<HTMLElement>(null)
  // Along the top, the bar hangs as low as its tallest step reaches, so Next has one place there too. How tall that is
  // depends on the width of the bar, and the camera reads where the bar stands right after this.
  const words = useRef<HTMLParagraphElement>(null)
  const longest = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const [el, now, all] = [bar.current, words.current, longest.current]
    if (!running || !el || !now || !all) return
    // One line has no words to measure, and it hangs as low as the step did.
    const measure = () => now.hidden || el.style.setProperty('--tallest', `${el.offsetHeight - now.offsetHeight + all.offsetHeight}px`)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(all)
    return () => watch.disconnect()
  }, [running, step?.scenario.id])

  // Toasts sit above the bar while it plays: it tells the toaster how much of the bottom it holds.
  useEffect(() => {
    const el = bar.current
    if (!running || !el) return
    const root = document.documentElement
    const place = () => {
      // Along the top, the bar leaves the bottom of the window to the toasts.
      if (el.dataset.place?.startsWith('top')) return void root.style.removeProperty('--toast-floor')
      const edge = el.parentElement?.getBoundingClientRect().bottom ?? window.innerHeight
      const gap = window.innerHeight - edge + (parseFloat(getComputedStyle(el).bottom) || 0)
      root.style.setProperty('--toast-floor', `${Math.ceil(gap + el.offsetHeight + 8)}px`)
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(el)
    // The camera puts the bar in another of its places (`data-place`).
    const moves = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(place)
    moves?.observe(el, { attributeFilter: ['data-place'] })
    window.addEventListener('resize', place)
    return () => {
      watch.disconnect()
      moves?.disconnect()
      window.removeEventListener('resize', place)
      root.style.removeProperty('--toast-floor')
    }
  }, [running, step?.index])

  if (!step || !board) return null
  const total = step.scenario.steps.length
  const last = step.index === total - 1
  const following = last ? board.scenarios[board.scenarios.findIndex((s) => s.id === step.scenario.id) + 1] : undefined
  const main = aside ? resume : last ? close : next
  const word = aside ? 'Continue' : last ? 'Done' : 'Next'
  const goOn = () => {
    resume.run()
    // The line goes with what was chosen, and gives the focus to the map. A press on the line goes on with the walkthrough.
    queueMicrotask(() => focusByHand(nextButton.current))
  }
  return (
    <section
      ref={bar}
      className={clsx(styles.bar, aside && styles.aside)}
      aria-label={`Walkthrough: ${step.scenario.title}`}
      data-covers-map=""
      onClick={aside ? goOn : undefined}
    >
      <p ref={words} className={styles.caption} aria-live="polite" aria-atomic="true" hidden={aside}>
        {step.caption}
      </p>
      {/* Every caption of the walkthrough on top of each other, never seen: as tall as the longest. */}
      <div ref={longest} className={styles.longest} aria-hidden="true">
        {step.scenario.steps.map(({ caption }, i) => (
          <p key={i} className={styles.caption} data-words={caption} />
        ))}
      </div>
      <div className={styles.controls}>
        {following && !aside ? (
          <button
            type="button"
            className={clsx(buttons.button, buttons.quiet, buttons.small, styles.following)}
            onClick={() => context().shell.playWalkthrough(following.id, { next: true })}
          >
            <Play size={12} />
            <span className={styles.followingText}>Next: {following.title}</span>
          </button>
        ) : (
          <p className={styles.title}>{step.scenario.title}</p>
        )}
        <Count at={step.index + 1} of={total} />
        {/* The key cap is the button: it shows the key that does the same. */}
        {!aside && (
          <Tip label="Close" side="top">
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet, buttons.small, styles.esc)}
              aria-label="Close walkthrough"
              aria-keyshortcuts={ariaShortcut(close.command.keys?.[0])}
              data-command={close.command.id}
              onClick={() => close.run()}
            >
              <Kbd hidden>Esc</Kbd>
            </button>
          </Tip>
        )}
        {!aside && <IconStep view={previous} label="Previous" disabled={step.index === 0} />}
        {/* One button for the main action, so it keeps its place and its focus from the first step to the last. */}
        <Tip label={word} keys={main.shortcut} side="top">
          <button
            ref={nextButton}
            type="button"
            className={clsx(buttons.button, buttons.primary, buttons.small, styles.main)}
            // The whole line goes on, and its button is part of it.
            onClick={aside ? undefined : main.run}
            aria-keyshortcuts={ariaShortcut(main.command.keys?.[0])}
            data-command={main.command.id}
            data-walk-main=""
          >
            {word}
            {word === 'Next' && <CaretRight size={14} />}
          </button>
        </Tip>
        {offScreen && (
          <button ref={keepFocus} type="button" className={clsx(buttons.button, buttons.small, styles.more)} onClick={offScreen.show}>
            {offScreen.count === 1 ? '1 more part' : `${offScreen.count} more parts`}
          </button>
        )}
      </div>
    </section>
  )
}
