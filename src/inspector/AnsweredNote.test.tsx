import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { openBoardNotes } from '../test/boardNotes'
import { AppStoreContext, createAppStore } from '../app/store'
import { previewFeedback } from '../feedback/build'
import type { Target } from '../layer/model'
import { clone, refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { NotesSection } from './notes'
import { PanelContext } from './panelContext'
import { NotesButton } from './NotesButton'

const now = new Date('2026-11-28T10:00:00.000Z')

/** The refund board with a note on each kind of target, a second revision that adopts every one of them. */
function adopted() {
  const board = refundBoard()
  const targets: Record<string, Target> = {
    part: { type: 'component', id: board.components[0]!.id },
    line: { type: 'relationship', id: board.relationships[0]!.id },
    board: { type: 'board' },
  }
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  const ids = Object.keys(targets).map((key) => `note-${key}0000`)
  Object.entries(targets).forEach(([key, target], i) => {
    store.dispatch({ type: 'noteAdded', kind: 'question', text: `Why ${key}?`, target, id: ids[i]!, now })
  })
  store.dispatch({
    type: 'noteAdded',
    kind: 'note',
    text: 'Still on the map',
    target: targets.part!,
    id: 'note-live0000',
    now,
  })
  const sent = previewFeedback(board, store.store.getState().layer!).sent
  // The live note is not sent.
  store.dispatch({ type: 'feedbackSent', sent: { ...sent, feedbackId: 'feedback-aaaaaa', items: sent.items.filter((s) => ids.includes(s.id)) } })
  const next = clone(board)
  next.revision += 1
  next.responses = {
    respondsTo: 'feedback-aaaaaa',
    items: ids.map((feedbackId) => ({ feedbackId, status: 'adopted' as const, text: 'Done, as asked.', changed: [board.components[1]!.id] })),
  }
  store.dispatch({ type: 'boardOpened', board: next, warnings: [], previous: board, now })
  return { store, targets }
}

function show(store: ReturnType<typeof createAppStore>, target: Target) {
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <PanelContext.Provider value={{ choose: () => {}, headingRef: { current: null } }}>
          <NotesSection target={target} />
        </PanelContext.Provider>
      </Shellless>
    </AppStoreContext.Provider>,
  )
}

describe('an answered note stays with its target', () => {
  beforeEach(() => {
    window.localStorage.clear()
    openBoardNotes()
  })

  it.each(['part', 'line', 'board'])('lists the adopted note on a %s, read only, as You and Agent', (key) => {
    const { store, targets } = adopted()
    expect(store.store.getState().layer?.archive.length).toBeGreaterThanOrEqual(3)
    show(store, targets[key]!)
    const section = within(screen.getByRole('region', { name: 'Notes' }))
    expect(section.getByText(`Why ${key}?`)).toBeInTheDocument()
    expect(section.getByText('Done, as asked.')).toBeInTheDocument()
    expect(section.getAllByText(/^You/).length).toBeGreaterThan(0)
    expect(section.getAllByText(/^Agent/).length).toBeGreaterThan(0)
    const kept = within(section.getByText(`Why ${key}?`).closest('li')!)
    expect(kept.queryByRole('button', { name: /^(Edit|Delete|Dismiss)/ })).toBeNull()
  })

  it('counts the answered note with the live ones, after the live ones', () => {
    const { store, targets } = adopted()
    show(store, targets.part!)
    const section = screen.getByRole('region', { name: 'Notes' })
    expect(within(section).getByRole('button', { name: /^Notes\s*2/ })).toBeInTheDocument()
    const words = Array.from(section.querySelectorAll('p')).map((p) => p.textContent)
    expect(words.indexOf('Still on the map')).toBeLessThan(words.indexOf('Why part?'))
  })
})

describe('the way to the notes', () => {
  it('does not count what the agent took over once the round is approved', () => {
    const { store } = adopted()
    store.dispatch({ type: 'roundApproved' })
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <NotesButton />
        </Shellless>
      </AppStoreContext.Provider>,
    )
    expect(screen.getByRole('button', { name: 'Notes 1 (1 not sent)' })).toBeInTheDocument()
  })
})
