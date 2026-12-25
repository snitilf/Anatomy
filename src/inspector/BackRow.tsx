import { clsx } from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import { useAppStore } from '../app/store'
import { Tip } from '../app/Tip'
import { useUi, useUiApi } from '../app/ui'
import { useCutTitle } from '../app/useCutTitle'
import type { Board } from '../board/schema'
import { useCommands } from '../commands/context'
import { ArrowLeft, CaretRight, X } from '../icons/icons'
import { goBack, pageBefore } from './goBack'
import { usePanel } from './panelContext'
import styles from './Sidebar.module.css'
import { pageKey, placeName, trailStore, type Page } from './trail'

function usePage(): Page {
  const view = useUi((u) => u.view)
  const overview = useUi((u) => u.overviewView)
  const tab = useUi((u) => u.tab)
  const selection = useAppStore((s) => s.selection) ?? { type: 'board' }
  const walkthrough = useAppStore((s) => s.walkthrough)
  return { view, overview, tab, selection, walkthrough }
}

/**
 * Back to the page before this one, as an arrow and that page's name. A page of the panel that a link left for the Overview
 * is behind the Overview, so there the button stands on the page (`onPage`) and not in the panel. Escape does the same there, and
 * the tooltip says so, with the name when it is cut.
 */
export function Back({ onPage = false, className }: { onPage?: boolean; className?: string | undefined }) {
  const ui = useUiApi()
  const { context } = useCommands()
  const places = useStore(trailStore(ui), (s) => s.places)
  const here = usePage()
  const { board, layer } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer })))
  const before = pageBefore(places, here, board, layer)
  const name = board && before ? placeName(before.place, board, layer, here.view) : ''
  const says = `Back to ${name}`
  const ref = useCutTitle<HTMLButtonElement>(says)
  const text = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState(false)
  if (before?.onPage !== onPage) return null
  const measure = () => setCut(!!text.current && text.current.scrollWidth > text.current.clientWidth)
  const button = (
    <button
      ref={onPage ? undefined : ref}
      onPointerEnter={measure}
      onFocus={measure}
      type="button"
      className={clsx(buttons.button, buttons.quiet, buttons.small, styles.back, className)}
      aria-label={says}
      aria-keyshortcuts={onPage ? 'Escape' : undefined}
      onClick={() => goBack(context(), before.place)}
    >
      <ArrowLeft size={14} />
      <span ref={text} className={styles.clip} data-cut="">
        {name}
      </span>
    </button>
  )
  if (!onPage) return button
  return (
    <Tip label={cut ? says : name} keys="Esc">
      {button}
    </Tip>
  )
}

/**
 * The head of the panel, which stays while the page under it scrolls: the way back at the left and the way out at the right.
 * Once the title has scrolled away, the name of the page stands beside Back. The board is the first page and has neither.
 */
export function PanelHead({ board }: { board: Board }) {
  const { close, headingRef, scrollRef } = usePanel()
  const layer = useAppStore((s) => s.layer)
  const here = usePage()
  const head = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const scroller = scrollRef?.current
    if (!scroller) return
    // A new page starts at its top, which scrolls too, so the head never keeps what the page before had.
    const follow = () => {
      const title = headingRef.current
      head.current?.toggleAttribute('data-scrolled', scroller.scrollTop > 0)
      head.current?.toggleAttribute('data-titled', !!title && title.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().top)
    }
    scroller.addEventListener('scroll', follow, { passive: true })
    return () => scroller.removeEventListener('scroll', follow)
  }, [headingRef, scrollRef])
  return (
    <div ref={head} className={styles.headRow}>
      <Back />
      {close && (
        <>
          {/* New with each page, so it starts out of sight. */}
          <span key={pageKey(here)} className={styles.here} data-page-name="" aria-hidden="true">
            <CaretRight size={12} />
            <span className={styles.clip}>{placeName({ ...here, view: 'map' }, board, layer, 'map')}</span>
          </span>
          <Tip label={close.label} keys="Esc">
            <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.large, buttons.icon)} aria-label={close.label} onClick={close.go}>
              <X size={14} />
            </button>
          </Tip>
        </>
      )}
    </div>
  )
}
