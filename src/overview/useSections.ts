import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { SECTION_IDS, sectionOfTab, type SectionId } from './brief'
import { liveAll, liveFirst } from './fold'
import { onOverviewTab, overviewMemory, takeAsked } from './memory'
import { setScrollTop } from './scroll'
import { isNarrow } from './useNarrow'

/** The height of the row of sections under 900px. */
export const BAR = 44

/** How far under the top of the page a jump puts a section: 24px, or under the row. */
export const topOffset = () => (isNarrow() ? BAR + 8 : 24)

const reduced = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export interface Sections {
  /** The section in view. */
  active: SectionId
  /** The group at the top of the page while the parts are in view. */
  group: string | undefined
  /** Scrolls to a section and moves focus to its heading, or to its first row. */
  jump(id: SectionId, focus?: 'heading' | 'row', instant?: boolean): void
  /** Scrolls to any element of the page, such as a group head. */
  scrollTo(el: HTMLElement): void
  /** Scrolls to the head of a group and marks it. */
  toGroup(head: HTMLElement): void
}

/**
 * Which section is in view, and the jumps to a section. The section in view is the last one whose top has passed a line a little
 * under the top of the page, so it changes at one place only and never flickers. What a jump asked for stays
 * marked until the reader scrolls, because near the end of the page a short section cannot reach the top.
 */
export function useSections(root: RefObject<HTMLElement | null>, boardId: string): Sections {
  const [active, setActive] = useState<SectionId>('start')
  const [group, setGroup] = useState<string | undefined>(undefined)
  const activeRef = useRef<SectionId>('start')
  const wanted = useRef<SectionId | null>(null)
  const wantedGroup = useRef<string | undefined>(undefined)
  const locked = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  // The row, group head or section at the top of the page and its distance from the top, so a resize keeps the reader there.
  const anchor = useRef<{ el: HTMLElement; offset: number } | null>(null)
  const width = useRef(0)

  const mark = useCallback((id: SectionId) => {
    if (activeRef.current === id) return
    activeRef.current = id
    setActive(id)
  }, [])

  const compute = useCallback(() => {
    const r = root.current
    if (!r || locked.current) return
    const base = r.getBoundingClientRect().top
    // Over the last screen the line moves down to the foot of the window, so the short sections at the end get their turn too.
    const most = r.scrollHeight - r.clientHeight
    const span = Math.min(r.clientHeight, most)
    const late = span > 0 ? Math.min(1, Math.max(0, 1 - (most - r.scrollTop) / span)) : 0
    const start = topOffset() + 96
    const line = start + late * (r.clientHeight - start - 24)
    const tops = new Map<SectionId, number>()
    let current: SectionId | undefined
    for (const id of SECTION_IDS) {
      const el = r.querySelector<HTMLElement>(`[data-section="${id}"]`)
      if (!el) continue
      const top = el.getBoundingClientRect().top - base
      tops.set(id, top)
      if (top <= line || current === undefined) current = id
    }
    // What a jump asked for stays marked until the reader scrolls.
    const want = wanted.current
    if (want) {
      const top = tops.get(want)
      if (top !== undefined && top < r.clientHeight - 24) current = want
      else wanted.current = null
    }
    if (current) mark(current)
    let inGroup: string | undefined
    if (current === 'parts') {
      for (const head of r.querySelectorAll<HTMLElement>('[data-section="parts"] [data-head]')) {
        if (inGroup !== undefined && head.getBoundingClientRect().top - base > line) break
        inGroup = head.dataset['head']
      }
    }
    const asked = wantedGroup.current
    if (asked !== undefined && current === 'parts') inGroup = asked
    setGroup(inGroup)
  }, [root, mark])

  const record = useCallback(() => {
    const r = root.current
    if (!r || r.clientWidth !== width.current) return
    const base = r.getBoundingClientRect().top + topOffset()
    for (const el of liveAll(r, '[data-row], [data-head], [data-section]')) {
      const box = el.getBoundingClientRect()
      if (box.bottom > base) {
        anchor.current = { el, offset: box.top - base }
        return
      }
    }
  }, [root])

  /** After the page changed its width, scrolls so the anchor is where it was. */
  const restore = useCallback(() => {
    const r = root.current
    if (!r) return
    const a = anchor.current
    if (a?.el.isConnected && r.clientWidth !== width.current) {
      const base = r.getBoundingClientRect().top + topOffset()
      setScrollTop(r, r.scrollTop + a.el.getBoundingClientRect().top - base - a.offset)
    }
    width.current = r.clientWidth
    record()
  }, [root, record])

  useEffect(() => {
    const r = root.current
    if (!r) return
    width.current = r.clientWidth
    let raf = 0
    const unlock = () => {
      locked.current = false
      compute()
    }
    const onScroll = () => {
      if (locked.current) {
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(unlock, 140)
      } else {
        wanted.current = null
        wantedGroup.current = undefined
      }
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        compute()
        record()
      })
    }
    r.addEventListener('scroll', onScroll, { passive: true })
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            restore()
            compute()
          })
    observer?.observe(r)
    const grid = r.querySelector('[data-brief-grid]')
    if (grid) observer?.observe(grid)
    compute()
    record()
    return () => {
      r.removeEventListener('scroll', onScroll)
      observer?.disconnect()
      cancelAnimationFrame(raf)
      window.clearTimeout(timer.current)
    }
  }, [root, compute, record, restore, boardId])

  // A filter or a change of the board can take the lit section off the page without moving anything. The mark follows the sections.
  const drawn = useRef('')
  useEffect(() => {
    const r = root.current
    if (!r) return
    const now = [...r.querySelectorAll<HTMLElement>('[data-section]')].map((el) => el.dataset['section']).join(' ')
    if (now === drawn.current) return
    drawn.current = now
    compute()
  })

  const scrollTo = useCallback(
    (el: HTMLElement, atTop = false, instant = false) => {
      const r = root.current
      if (!r) return
      const y = atTop ? 0 : r.scrollTop + el.getBoundingClientRect().top - r.getBoundingClientRect().top - topOffset()
      locked.current = true
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        locked.current = false
        compute()
      }, 260)
      // jsdom has no scrollTo on elements.
      if (typeof r.scrollTo === 'function') r.scrollTo({ top: Math.max(0, y), behavior: instant || reduced() ? 'auto' : 'smooth' })
      else setScrollTop(r, Math.max(0, y))
    },
    [root, compute],
  )

  const jump = useCallback(
    (id: SectionId, focus: 'heading' | 'row' = 'heading', instant = false) => {
      const r = root.current
      const el = r?.querySelector<HTMLElement>(`[data-section="${id}"]`)
      if (!r || !el) return
      wanted.current = id
      mark(id)
      // A key press never animates: the keys 1 to 4 and a rail item pressed with Enter or Space jump at once.
      scrollTo(el, id === 'start', instant || focus === 'row')
      const target = (focus === 'row' ? liveFirst(el, '[data-row]') : null) ?? el.querySelector<HTMLElement>('[data-heading]')
      // After the page's own keys have settled focus on the page.
      requestAnimationFrame(() => target?.focus({ preventScroll: true }))
    },
    [root, mark, scrollTo],
  )

  // The keys 1 to 4 bring a list to the front: the page jumps to its section.
  useEffect(
    () =>
      onOverviewTab(() => {
        jump(sectionOfTab(overviewMemory(boardId).tab), 'row')
      }),
    [boardId, jump],
  )

  // A place of the bar that was pressed on the map: the page opens at its section.
  useEffect(() => {
    const id = takeAsked(boardId)
    if (id === undefined) return
    // After the page has put its own scroll and focus back.
    const t = window.setTimeout(() => jump(sectionOfTab(id), 'row'), 60)
    return () => window.clearTimeout(t)
  }, [boardId, jump])

  const toGroup = useCallback(
    (head: HTMLElement) => {
      const key = head.dataset['head']
      wanted.current = null
      mark('parts')
      setGroup(key)
      wantedGroup.current = key
      scrollTo(head)
    },
    [mark, scrollTo],
  )

  return { active, group, jump, toGroup, scrollTo: (el) => scrollTo(el) }
}
