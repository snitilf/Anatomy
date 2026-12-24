import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import { openBoardNotes } from '../test/boardNotes'
import { mergeLayers } from '../layer/merge'
import type { Layer, Note } from '../layer/model'
import { refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { Sidebar } from './Sidebar'

const at = '2026-01-01T00:00:00.000Z'

beforeEach(openBoardNotes)
const now = new Date(at)

/** The sidebar of a board with one of each thing that has a field of its own. */
function mount() {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
  store.dispatch({ type: 'noteAdded', kind: 'note', text: 'v1', target: { type: 'board' }, id: 'note-aaaaaa', now })
  store.dispatch({ type: 'markAdded', mark: { id: 'mark-aaaaaa', kind: 'ellipse', x: 1, y: 2, width: 200, height: 100, note: 'v1', createdAt: at } })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Sidebar />
      </Shellless>
    </AppStoreContext.Provider>,
  )
  const state = () => store.store.getState()
  /** A save that brings in what another window wrote. */
  const comesIn = (change: (layer: Layer) => Partial<Layer>) =>
    act(() => {
      const layer = state().layer!
      store.dispatch({ type: 'layerMerged', base: layer, theirs: { ...layer, ...change(layer) }, merge: mergeLayers })
    })
  return { ...store, state, comesIn }
}

const noteSays = (text: string) => (layer: Layer) => ({ notes: layer.notes.map((n): Note => ({ ...n, text })) })
const markSays = (note: string) => (layer: Layer) => ({ marks: layer.marks.map((m) => ({ ...m, note })) })

const box = (name: string) => screen.getByRole<HTMLTextAreaElement>('textbox', { name })
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('the field of a note while another window writes the note', () => {
  const open = () => {
    const t = mount()
    press('Edit note')
    return { ...t, text: () => t.state().layer!.notes.map((n) => n.text), kept: () => (t.state().toKeep ?? []).map((l) => l.notes.map((n) => n.text)) }
  }

  it.each(['Save', 'Cancel'])('writes nothing on %s when the user typed nothing', (button) => {
    const t = open()
    t.comesIn(noteSays('THEIRS'))
    press(button)
    expect(t.text()).toEqual(['THEIRS'])
    expect(t.kept()).toEqual([])
  })

  it('keeps their words in a copy before the words of the user replace them', () => {
    const t = open()
    t.comesIn(noteSays('THEIRS'))
    type('Edit note', 'mine')
    press('Save')
    expect(t.text()).toEqual(['mine'])
    expect(t.kept()).toEqual([['THEIRS']])
  })

  it('keeps no copy when their words are the same, or when they wrote something else', () => {
    const t = open()
    t.comesIn(noteSays('mine'))
    type('Edit note', 'mine')
    press('Save')
    expect(t.kept()).toEqual([])
    press('Edit note')
    t.comesIn(markSays('THEIRS'))
    type('Edit note', 'mine again')
    press('Save')
    expect(t.text()).toEqual(['mine again'])
    expect(t.kept()).toEqual([])
  })

  it('keeps no copy when only the user changed the note meanwhile', () => {
    const t = open()
    act(() => t.dispatch({ type: 'noteEdited', id: 'note-aaaaaa', text: 'elsewhere', now }))
    type('Edit note', 'mine')
    press('Save')
    expect(t.text()).toEqual(['mine'])
    expect(t.kept()).toEqual([])
  })

  it('keeps the note with what the user typed when the other window deleted it', () => {
    const t = open()
    type('Edit note', 'mine')
    t.comesIn(() => ({ notes: [] }))
    expect(t.state().layer!.notes).toMatchObject([{ id: 'note-aaaaaa', text: 'mine', target: { type: 'board' } }])
  })

  it('lets the note go when the user typed nothing, or deletes it here', () => {
    const t = open()
    t.comesIn(() => ({ notes: [] }))
    expect(t.text()).toEqual([])
    act(() => t.dispatch({ type: 'noteAdded', kind: 'note', text: 'v2', target: { type: 'board' }, id: 'note-bbbbbb', now }))
    press('Edit note')
    type('Edit note', 'mine')
    act(() => t.dispatch({ type: 'noteDeleted', id: 'note-bbbbbb' }))
    expect(t.text()).toEqual([])
  })
})

describe("a drawing's note, which saves by itself, while another window writes it", () => {
  const open = () => {
    const t = mount()
    act(() => t.dispatch({ type: 'select', selection: { type: 'mark', id: 'mark-aaaaaa' } }))
    const said = () => t.state().layer!.marks[0]?.note
    return { ...t, said, kept: () => t.state().toKeep ?? [] }
  }

  it('shows their words when the user typed nothing, and writes nothing', () => {
    const t = open()
    t.comesIn(markSays('THEIRS'))
    expect(box('Note').value).toBe('THEIRS')
    fireEvent.blur(box('Note'))
    expect(t.said()).toBe('THEIRS')
    expect(t.kept()).toEqual([])
  })

  it('leaves what the user is typing, and keeps their words in a copy when it is saved', () => {
    const t = open()
    type('Note', 'half of mi')
    t.comesIn(markSays('THEIRS'))
    expect(box('Note').value).toBe('half of mi')
    type('Note', 'half of mine')
    fireEvent.blur(box('Note'))
    expect(t.said()).toBe('half of mine')
    expect(t.kept().map((l) => l.marks)).toMatchObject([[{ note: 'THEIRS' }]])
    // The next change starts from there.
    type('Note', 'and more')
    fireEvent.blur(box('Note'))
    expect(t.said()).toBe('and more')
    expect(t.kept()).toHaveLength(1)
  })

  it('shows their words when the user takes back what they typed', () => {
    const t = open()
    type('Note', 'v1 and')
    t.comesIn(markSays('THEIRS'))
    type('Note', 'v1')
    fireEvent.blur(box('Note'))
    expect(t.said()).toBe('THEIRS')
    expect(box('Note').value).toBe('THEIRS')
    expect(t.kept()).toEqual([])
  })

  it('keeps no copy when both wrote the same words', () => {
    const t = open()
    type('Note', 'same ')
    t.comesIn(markSays('same'))
    expect(box('Note').value).toBe('same')
    fireEvent.blur(box('Note'))
    expect(t.kept()).toEqual([])
  })

  it('still follows an undo', () => {
    const t = open()
    type('Note', 'mine ')
    fireEvent.blur(box('Note'))
    expect(box('Note').value).toBe('mine')
    act(() => t.dispatch({ type: 'undo' }))
    expect(box('Note').value).toBe('v1')
    expect(t.kept()).toEqual([])
  })

  it('keeps the drawing with what the user typed when the other window deleted it', () => {
    const t = open()
    type('Note', 'half of mi')
    t.comesIn(() => ({ marks: [] }))
    expect(t.said()).toBe('half of mi')
  })

  it('lets the drawing go when the user typed nothing', () => {
    const t = open()
    t.comesIn(() => ({ marks: [] }))
    expect(t.state().layer!.marks).toEqual([])
  })

  it('writes nothing into another board', () => {
    const t = open()
    t.comesIn(noteSays('THEIRS'))
    type('Note', 'half of mi')
    act(() => t.dispatch({ type: 'boardOpened', board: { ...refundBoard(), id: 'another' }, warnings: [], now }))
    expect(t.state().layer!.marks).toEqual([])
  })
})
