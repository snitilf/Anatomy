import { Component, type ReactNode, type RefObject } from 'react'
import { lastInputWasKeyboard } from '../app/inputMode'
import { prefersStillness } from '../canvas/cameraContext'
import styles from './Sidebar.module.css'

/** How a view of the panel is replaced (the motion table of the look): the old one leaves in 70ms, the new one arrives after 40. */
const OUT_MS = 70
const IN_DELAY_MS = 40
const TRAVEL_PX = 8

interface Props {
  /** A different key is a different view. */
  viewKey: string
  /** 0 for the first view, 1 for every view a step in: a deeper view arrives from the right, a shallower one from the left. */
  depth: number
  scrollRef: RefObject<HTMLDivElement | null>
  children: ReactNode
}

interface Left {
  ghost: HTMLElement
  from: { opacity: string; transform: string }
}

const token = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

/**
 * The scrolling content of the panel, with the change of view. The new view is in place at once, so the panel and its title
 * never move. The old view stays as a picture of itself over the panel, and fades out while the new one fades in and moves
 * 8px. A picture is removed when its fade ends, or at once when another change comes, so there is never more than one.
 */
export class ViewSwap extends Component<Props> {
  private layer: HTMLDivElement | null = null

  getSnapshotBeforeUpdate(prev: Props): Left | null {
    if (prev.viewKey === this.props.viewKey) return null
    this.clearGhost()
    const scroller = this.props.scrollRef.current
    const old = scroller?.firstElementChild
    if (!scroller || !this.layer || !(old instanceof HTMLElement) || typeof old.animate !== 'function') return null
    if (lastInputWasKeyboard() || prefersStillness()) return null
    // The old view may be half-way through its own arrival: the picture starts from what shows now.
    const now = getComputedStyle(old)
    const ghost = old.cloneNode(true) as HTMLElement
    for (const el of [ghost, ...Array.from(ghost.querySelectorAll<HTMLElement>('*'))]) {
      el.removeAttribute('id')
      el.removeAttribute('tabindex')
      for (const name of el.getAttributeNames()) if (name.startsWith('data-')) el.removeAttribute(name)
    }
    Object.assign(ghost.style, {
      position: 'absolute',
      left: '0',
      top: `${-scroller.scrollTop}px`,
      width: `${old.offsetWidth}px`,
      opacity: now.opacity,
      transform: now.transform,
    })
    Object.assign(this.layer.style, {
      top: `${scroller.offsetTop}px`,
      left: `${scroller.offsetLeft}px`,
      width: `${scroller.clientWidth}px`,
      height: `${scroller.clientHeight}px`,
    })
    this.layer.append(ghost)
    return { ghost, from: { opacity: now.opacity, transform: now.transform } }
  }

  componentDidUpdate(prev: Props, _state: unknown, left: Left | null) {
    if (prev.viewKey === this.props.viewKey) return
    const scroller = this.props.scrollRef.current
    const next = scroller?.firstElementChild
    // A new view starts at its top.
    if (scroller) scroller.scrollTop = 0
    if (!(next instanceof HTMLElement) || typeof next.animate !== 'function' || lastInputWasKeyboard()) {
      this.clearGhost()
      return
    }
    const easing = token('--ease-out', 'ease-out')
    if (prefersStillness()) {
      next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: parseFloat(token('--dur-still', '100ms')), easing, fill: 'backwards' })
      return
    }
    const dx = this.props.depth < prev.depth ? -TRAVEL_PX : TRAVEL_PX
    next.animate(
      [
        { opacity: 0, transform: `translateX(${dx}px)` },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: parseFloat(token('--dur-fade', '180ms')),
        delay: IN_DELAY_MS,
        easing,
        fill: 'backwards',
      },
    )
    if (left) {
      const fade = left.ghost.animate([{ opacity: left.from.opacity }, { opacity: 0 }], { duration: OUT_MS, easing: 'ease-out', fill: 'forwards' })
      fade.onfinish = () => left.ghost.remove()
      fade.oncancel = () => left.ghost.remove()
    }
  }

  componentWillUnmount() {
    this.clearGhost()
  }

  private clearGhost() {
    this.layer?.replaceChildren()
  }

  render() {
    const { viewKey, scrollRef, children } = this.props
    return (
      <>
        {/* Out of the flow, so a picture of the old view changes nothing under it. */}
        <div ref={(el) => void (this.layer = el)} className={styles.ghosts} aria-hidden="true" inert />
        <div ref={scrollRef} className={styles.scroll} data-scroll="">
          <div key={viewKey} className={styles.content}>
            {children}
          </div>
        </div>
      </>
    )
  }
}
