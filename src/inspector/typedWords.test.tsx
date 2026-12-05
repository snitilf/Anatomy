import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import { mergeLayers } from '../layer/merge'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { Sidebar } from './Sidebar'

const now = new Date('2026-01-01T00:00:00.000Z')
const part = refundBoard().components[0]!.id

/** The sidebar of a board with one note, whose field is open with words that are not saved. */
function typing() {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
  store.dispatch({ type: 'noteAdded', kind: 'note', text: 'first words', target: { type: 'board' }, id: 'note-aaaaaa', now })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Sidebar />
      </Shellless>
    </AppStoreContext.Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /^Edit/ }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Edit note' }), { target: { value: 'typed words' } })
  const state = () => store.store.getState()
  return { ...store, state, notes: () => state().layer!.notes.map((n) => n.text) }
}

describe('words typed in a note and not saved', () => {
  it('come back with the note on redo when an undo takes the note away', () => {
    const t = typing()
    act(() => t.dispatch({ type: 'undo' }))
    expect(t.notes()).toEqual([])
    act(() => t.dispatch({ type: 'redo' }))
    expect(t.notes()).toEqual(['typed words'])
  })

  it('go into the archive with the note when a new revision adopts it', () => {
    const t = typing()
    const board = refundBoard()
    act(() =>
      t.dispatch({
        type: 'boardOpened',
        board: {
          ...board,
          revision: board.revision + 1,
          responses: { respondsTo: 'feedback-1', items: [{ feedbackId: 'note-aaaaaa', status: 'adopted', text: 'Done.', changed: [part] }] },
        },
        warnings: [],
        now,
      }),
    )
    expect(t.notes()).toEqual([])
    expect(t.state().layer!.archive.map((entry) => entry.type === 'note' && entry.item.text)).toEqual(['typed words'])
  })

  it('stay in the field on an undo and a redo that leave the note', () => {
    const t = typing()
    act(() => t.dispatch({ type: 'noteAdded', kind: 'note', text: 'second', target: { type: 'board' }, id: 'note-bbbbbb', now }))
    act(() => t.dispatch({ type: 'undo' }))
    act(() => t.dispatch({ type: 'redo' }))
    expect(t.notes()).toEqual(['first words', 'second'])
    expect(screen.getByRole('textbox', { name: 'Edit note' })).toHaveValue('typed words')
  })

  it('are gone after Cancel', () => {
    const t = typing()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(t.notes()).toEqual(['first words'])
    act(() => t.dispatch({ type: 'undo' }))
    act(() => t.dispatch({ type: 'redo' }))
    expect(t.notes()).toEqual(['first words'])
  })

  it('are saved into the note before another board opens, and words of another window that they replace go to a copy', () => {
    const t = typing()
    act(() => {
      const layer = t.state().layer!
      t.dispatch({ type: 'layerMerged', base: layer, theirs: { ...layer, notes: layer.notes.map((n) => ({ ...n, text: 'THEIRS' })) }, merge: mergeLayers })
    })
    act(() => t.dispatch({ type: 'typedSaved' }))
    expect(t.notes()).toEqual(['typed words'])
    expect((t.state().toKeep ?? []).map((l) => l.notes.map((n) => n.text))).toEqual([['THEIRS']])
  })
})
