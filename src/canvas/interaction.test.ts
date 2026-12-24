import { describe, expect, it } from 'vitest'
import { IDLE, heldIds, isBusy, isHolding, next, reusesLines, type Event, type Interaction } from './interaction'

const run = (events: readonly Event[], from: Interaction = IDLE): Interaction => events.reduce(next, from)
const pick = (id = 'a', kind: 'drag' | 'resize' = 'drag'): Event => ({ type: 'pickUp', ids: [id], kind })
/** Cards moved from outside the map, such as an undo: their lines are hidden and the build follows. */
const moved: Event = { type: 'external', change: 'moved' }

const phaseOf = (s: Interaction): 'idle' | 'holding' | 'settling' | 'solving' => (isHolding(s) ? 'holding' : s.work.mode)

describe('the interaction machine', () => {
  it('starts idle', () => {
    expect(phaseOf(IDLE)).toBe('idle')
    expect(isBusy(IDLE)).toBe(false)
  })

  it('holds a card from pickUp to release, for a drag and a resize', () => {
    for (const kind of ['drag', 'resize'] as const) {
      const held = run([pick('a', kind)])
      expect(phaseOf(held)).toBe('holding')
      expect(heldIds(held)).toEqual(['a'])
      const dragged = next(held, { type: 'move' })
      expect(phaseOf(dragged)).toBe('holding')
      const dropped = next(dragged, { type: 'release' })
      expect(phaseOf(dropped)).toBe('settling')
      expect(dropped.work).toEqual({ mode: 'settling' })
      expect(heldIds(dropped)).toBeUndefined()
    }
  })

  it('holds every card of a group as one hand, and Escape lets all of them go', () => {
    const held = run([{ type: 'pickUp', ids: ['a', 'b', 'c'], kind: 'drag' }])
    expect(heldIds(held)).toEqual(['a', 'b', 'c'])
    expect(heldIds(next(held, { type: 'escape' }))).toBeUndefined()
    expect(heldIds(next(held, { type: 'release' }))).toBeUndefined()
  })

  it('goes back to idle on release when the card never moved', () => {
    expect(run([pick(), { type: 'release' }])).toEqual(IDLE)
  })

  it('settles after the next paint, then solves, then is idle', () => {
    const waiting = run([moved])
    expect(waiting.work).toEqual({ mode: 'settling' })
    const solving = next(waiting, { type: 'settleDue' })
    expect(phaseOf(solving)).toBe('solving')
    expect(run([{ type: 'solved' }], solving)).toEqual(IDLE)
  })

  it('leaves the state untouched when a solve finishes after a card was picked up', () => {
    const picked = run([moved, { type: 'settleDue' }, pick('b')])
    expect(next(picked, { type: 'solved' })).toBe(picked)
  })

  it('ignores a settle timer and a finished solve that do not match the phase', () => {
    expect(next(IDLE, { type: 'settleDue' })).toBe(IDLE)
    expect(next(IDLE, { type: 'solved' })).toBe(IDLE)
    const waiting = run([moved])
    expect(next(waiting, { type: 'solved' })).toBe(waiting)
  })

  it('does not settle or finish a solve while a card is in hand', () => {
    const waiting = run([moved, pick('b')])
    expect(next(waiting, { type: 'settleDue' })).toBe(waiting)
    const solving = run([moved, { type: 'settleDue' }, pick('b')])
    expect(phaseOf(solving)).toBe('holding')
    expect(next(solving, { type: 'solved' })).toBe(solving)
  })

  it('cancels a solve in slices when a new drag starts, and solves again after the release', () => {
    const solving = run([moved, { type: 'settleDue' }])
    const held = next(solving, pick('b'))
    expect(held.work.mode).toBe('settling')
    const dropped = run([{ type: 'move' }, { type: 'release' }], held)
    expect(dropped.work).toEqual({ mode: 'settling' })
    const again = run([{ type: 'settleDue' }, { type: 'solved' }], dropped)
    expect(again).toEqual(IDLE)
  })

  describe('Escape', () => {
    it('puts the work back as it was at pickup, and ignores the pointer until release', () => {
      const cancelled = run([pick(), { type: 'move' }, { type: 'escape' }])
      expect(phaseOf(cancelled)).toBe('idle')
      expect(heldIds(cancelled)).toBeUndefined()
      expect(next(cancelled, { type: 'move' })).toBe(cancelled)
      expect(run([{ type: 'release' }], cancelled)).toEqual(IDLE)
    })

    it('during slicing puts the solve back in the queue, not lost', () => {
      const solving = run([moved, { type: 'settleDue' }])
      const cancelled = run([pick('b'), { type: 'move' }, { type: 'escape' }], solving)
      expect(cancelled.work).toEqual({ mode: 'settling' })
      expect(phaseOf(cancelled)).toBe('settling')
    })

    it('does nothing without a card in hand, or twice', () => {
      expect(next(IDLE, { type: 'escape' })).toBe(IDLE)
      const cancelled = run([pick(), { type: 'escape' }])
      expect(next(cancelled, { type: 'escape' })).toBe(cancelled)
    })
  })

  describe('a font load', () => {
    it('leaves an idle state alone, for the caller to build at once', () => {
      expect(next(IDLE, { type: 'fontsLoaded' })).toBe(IDLE)
      expect(isBusy(IDLE)).toBe(false)
    })

    it('during a drag only marks, and the next full build refreshes once', () => {
      const marked = run([pick(), { type: 'fontsLoaded' }])
      expect(marked.stale).toBe(true)
      expect(reusesLines(marked)).toBe(false)
      expect(phaseOf(marked)).toBe('holding')
      const dropped = run([{ type: 'release' }], marked)
      expect(dropped.stale).toBe(true)
      expect(dropped.work).toEqual({ mode: 'idle' })
      const refreshed = next(dropped, { type: 'rebuilt' })
      expect(refreshed).toEqual(IDLE)
      expect(reusesLines(refreshed)).toBe(true)
    })

    it('during slicing marks the state so the solve starts again without reuse', () => {
      const solving = run([moved, { type: 'settleDue' }])
      const marked = next(solving, { type: 'fontsLoaded' })
      expect(marked).not.toBe(solving)
      expect(marked.work).toEqual({ mode: 'solving' })
      expect(marked.stale).toBe(true)
    })

    it('after Escape the idle state is owed a refresh, and a cancelled card stays ignored', () => {
      const cancelled = run([pick(), { type: 'move' }, { type: 'fontsLoaded' }, { type: 'escape' }])
      expect(isBusy(cancelled)).toBe(false)
      expect(cancelled.stale).toBe(true)
      const refreshed = next(cancelled, { type: 'rebuilt' })
      expect(refreshed.stale).toBe(false)
      expect(next(refreshed, { type: 'move' })).toBe(refreshed)
    })
  })

  describe('a change from outside the map', () => {
    it('leaves an idle map alone when the cards already show it', () => {
      expect(next(IDLE, { type: 'external', change: 'same' })).toBe(IDLE)
    })

    it('restarts a solve in slices', () => {
      const solving = run([moved, { type: 'settleDue' }])
      expect(next(solving, { type: 'external', change: 'same' }).work).toEqual({ mode: 'settling' })
    })

    it('moved cards, such as a push or an undo, hide their lines and build after the next paint', () => {
      expect(next(IDLE, { type: 'external', change: 'moved' }).work).toEqual({ mode: 'settling' })
    })

    it('does not release a card in hand', () => {
      const held = run([pick(), { type: 'external', change: 'moved' }])
      expect(phaseOf(held)).toBe('holding')
      expect(next(held, { type: 'release' }).work).toEqual({ mode: 'settling' })
    })

    it('a full build resets the work and the owed refresh but keeps the card in hand', () => {
      const rebuilt = run([moved, pick('b'), { type: 'fontsLoaded' }, { type: 'rebuilt' }])
      expect(rebuilt.work).toEqual({ mode: 'idle' })
      expect(rebuilt.stale).toBe(false)
      expect(heldIds(rebuilt)).toEqual(['b'])
    })
  })

  it('release without a card in hand does nothing', () => {
    expect(next(IDLE, { type: 'release' })).toBe(IDLE)
  })
})
