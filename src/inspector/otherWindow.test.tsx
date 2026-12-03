import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import { mergeLayers } from '../layer/merge'
import type { Layer, Mark, Note, Proposal } from '../layer/model'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { Sidebar } from './Sidebar'

const at = '2026-01-01T00:00:00.000Z'
const now = new Date(at)
const part = refundBoard().components[0]!.id

/** The sidebar of a board with one of each thing that has a field of its own. */
function mount() {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
  store.dispatch({ type: 'noteAdded', kind: 'note', text: 'v1', target: { type: 'board' }, id: 'note-aaaaaa', now })
  store.dispatch({
    type: 'markAdded',
    mark: { id: 'mark-aaaaaa', kind: 'sticky', x: 1, y: 2, width: 200, height: 100, text: 'v1', createdAt: at },
  })
  store.dispatch({
    type: 'proposalAdded',
    proposal: { id: 'part-aaaaaa', label: 'v1', summary: 's1', x: 1, y: 2, width: 200, height: 100, createdAt: at },
  })
  store.dispatch({ type: 'linkAdded', from: part, to: refundBoard().components[1]!.id, label: 'v1', id: 'link-aaaaaa', now })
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
const markSays = (text: string) => (layer: Layer) => ({ marks: layer.marks.map((m) => ({ ...m, text }) as Mark) })
const partSays = (change: Partial<Proposal>) => (layer: Layer) => ({ proposals: layer.proposals.map((p) => ({ ...p, ...change })) })

const box = (name: string) => screen.getByRole<HTMLTextAreaElement>('textbox', { name })
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('the field of a note while another window writes the note', () => {
  const open = () => {
    const t = mount()
    press(/^Edit/)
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
    press(/^Edit/)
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
    press(/^Edit/)
    type('Edit note', 'mine')
    act(() => t.dispatch({ type: 'noteDeleted', id: 'note-bbbbbb' }))
    expect(t.text()).toEqual([])
  })
})

describe('a field that saves by itself while another window writes the item', () => {
  const open = (type: 'mark' | 'proposal' | 'link', id: string) => {
    const t = mount()
    act(() => t.dispatch({ type: 'select', selection: { type, id } }))
    const mark = () => t.state().layer!.marks.find((m): m is Mark & { kind: 'sticky' } => m.kind === 'sticky')?.text
    return { ...t, mark, kept: () => t.state().toKeep ?? [] }
  }

  it('shows their words when the user typed nothing, and writes nothing', () => {
    const t = open('mark', 'mark-aaaaaa')
    t.comesIn(markSays('THEIRS'))
    expect(box('Text').value).toBe('THEIRS')
    fireEvent.blur(box('Text'))
    expect(t.mark()).toBe('THEIRS')
    expect(t.kept()).toEqual([])
  })

  it('leaves what the user is typing, and keeps their words in a copy when it is saved', () => {
    const t = open('mark', 'mark-aaaaaa')
    type('Text', 'half of mi')
    t.comesIn(markSays('THEIRS'))
    expect(box('Text').value).toBe('half of mi')
    type('Text', 'half of mine')
    fireEvent.blur(box('Text'))
    expect(t.mark()).toBe('half of mine')
    expect(t.kept().map((l) => l.marks)).toMatchObject([[{ text: 'THEIRS' }]])
    // The next change starts from there.
    type('Text', 'and more')
    fireEvent.blur(box('Text'))
    expect(t.mark()).toBe('and more')
    expect(t.kept()).toHaveLength(1)
  })

  it('shows their words when the user takes back what they typed', () => {
    const t = open('mark', 'mark-aaaaaa')
    type('Text', 'v1 and')
    t.comesIn(markSays('THEIRS'))
    type('Text', 'v1')
    fireEvent.blur(box('Text'))
    expect(t.mark()).toBe('THEIRS')
    expect(box('Text').value).toBe('THEIRS')
    expect(t.kept()).toEqual([])
  })

  it('keeps no copy when both wrote the same words', () => {
    const t = open('mark', 'mark-aaaaaa')
    type('Text', 'same ')
    t.comesIn(markSays('same'))
    expect(box('Text').value).toBe('same')
    fireEvent.blur(box('Text'))
    expect(t.kept()).toEqual([])
  })

  it('still follows an undo', () => {
    const t = open('mark', 'mark-aaaaaa')
    type('Text', 'mine ')
    fireEvent.blur(box('Text'))
    expect(box('Text').value).toBe('mine')
    act(() => t.dispatch({ type: 'undo' }))
    expect(box('Text').value).toBe('v1')
    expect(t.kept()).toEqual([])
  })

  it('does so for each field of a part', () => {
    const t = open('proposal', 'part-aaaaaa')
    const name = screen.getAllByRole<HTMLInputElement>('textbox').find((f) => f.value === 'v1')!
    fireEvent.change(name, { target: { value: 'my name' } })
    t.comesIn(partSays({ summary: 'their summary' }))
    fireEvent.blur(name)
    expect(t.state().layer!.proposals).toMatchObject([{ label: 'my name', summary: 'their summary' }])
    expect(t.kept()).toEqual([])
  })

  it('keeps the item with what the user typed when the other window deleted it', () => {
    const t = open('mark', 'mark-aaaaaa')
    type('Text', 'half of mi')
    t.comesIn(() => ({ marks: [] }))
    expect(t.mark()).toBe('half of mi')
  })

  it('keeps a part and a link that way too', () => {
    const t = open('proposal', 'part-aaaaaa')
    fireEvent.change(
      screen.getAllByRole<HTMLInputElement>('textbox').find((f) => f.value === 's1')!,
      { target: { value: 'my summary' } },
    )
    t.comesIn(() => ({ proposals: [] }))
    expect(t.state().layer!.proposals).toMatchObject([{ id: 'part-aaaaaa', label: 'v1', summary: 'my summary' }])
    act(() => t.dispatch({ type: 'select', selection: { type: 'link', id: 'link-aaaaaa' } }))
    type('Label', 'my label')
    t.comesIn(() => ({ links: [] }))
    expect(t.state().layer!.links).toMatchObject([{ id: 'link-aaaaaa', label: 'my label' }])
  })

  it('lets the item go when the user typed nothing, and writes nothing when another item is selected', () => {
    const t = open('mark', 'mark-aaaaaa')
    t.comesIn(() => ({ marks: [] }))
    expect(t.mark()).toBeUndefined()
    act(() => t.dispatch({ type: 'select', selection: { type: 'link', id: 'link-aaaaaa' } }))
    t.comesIn(noteSays('THEIRS'))
    type('Label', 'my label')
    act(() => t.dispatch({ type: 'select', selection: { type: 'board' } }))
    expect(t.state().layer!.links).toMatchObject([{ label: 'v1' }])
  })

  it('writes nothing into another board', () => {
    const t = open('mark', 'mark-aaaaaa')
    t.comesIn(noteSays('THEIRS'))
    type('Text', 'half of mi')
    act(() => t.dispatch({ type: 'boardOpened', board: { ...refundBoard(), id: 'another' }, warnings: [], now }))
    expect(t.mark()).toBeUndefined()
  })
})
