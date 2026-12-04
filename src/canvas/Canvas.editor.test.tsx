import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import { useUiApi, type UiApi } from '../app/ui'
import { mergeLayers } from '../layer/merge'
import type { Layer, Mark } from '../layer/model'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { Canvas } from './Canvas'

const at = '2026-01-01T00:00:00.000Z'
const now = new Date(at)

let ui: UiApi
function Spy() {
  const api = useUiApi()
  useEffect(() => {
    ui = api
  })
  return null
}

/** The map with an open editor, and another window that writes the same folder. */
function open(kind: 'sticky' | 'part') {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
  const box = { x: 1, y: 2, width: 200, height: 100, createdAt: at }
  store.dispatch({ type: 'markAdded', mark: { ...box, id: 'mark-aaaaaa', kind: 'sticky', text: 'v1' } })
  store.dispatch({ type: 'proposalAdded', proposal: { ...box, id: 'part-aaaaaa', label: 'v1', summary: 's1' } })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Spy />
        <div style={{ width: 800, height: 600 }}>
          <Canvas />
        </div>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  act(() => ui.setEditing({ kind, id: kind === 'part' ? 'part-aaaaaa' : 'mark-aaaaaa', x: 1, y: 2 }))
  const layer = () => store.store.getState().layer!
  const comesIn = (change: (layer: Layer) => Partial<Layer>) =>
    act(() => store.dispatch({ type: 'layerMerged', base: layer(), theirs: { ...layer(), ...change(layer()) }, merge: mergeLayers }))
  const texts = () => layer().marks.map((m) => ('text' in m ? m.text : undefined))
  const parts = () => layer().proposals.map((p) => [p.label, p.summary])
  return { ...store, comesIn, texts, parts, kept: () => store.store.getState().toKeep ?? [] }
}

const field = (name: string) => screen.getByRole('textbox', { name })
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const leave = (name: string) => fireEvent.blur(field(name))
const theirs = (text: string) => (l: Layer) => ({ marks: l.marks.map((m) => ({ ...m, text }) as Mark) })

describe('an editor on the map while another window writes the item', () => {
  it('writes nothing when the user typed nothing', () => {
    const t = open('sticky')
    t.comesIn(theirs('THEIRS'))
    leave('Sticky note')
    expect(t.texts()).toEqual(['THEIRS'])
    expect(t.kept()).toEqual([])
  })

  it('keeps their words in a copy before the words of the user replace them', () => {
    const t = open('sticky')
    t.comesIn(theirs('THEIRS'))
    type('Sticky note', 'mine')
    leave('Sticky note')
    expect(t.texts()).toEqual(['mine'])
    expect(t.kept().map((l) => l.marks)).toMatchObject([[{ text: 'THEIRS' }]])
  })

  it('keeps no copy when their words are the same, or when the other window wrote something else', () => {
    const t = open('sticky')
    t.comesIn((l) => ({ ...theirs('mine')(l), proposals: l.proposals.map((p) => ({ ...p, label: 'THEIRS' })) }))
    type('Sticky note', 'mine')
    leave('Sticky note')
    expect(t.kept()).toEqual([])
  })

  it('writes only the field of a part that the user typed in', () => {
    const t = open('part')
    t.comesIn((l) => ({ proposals: l.proposals.map((p) => ({ ...p, summary: 'THEIRS' })) }))
    type('Part name', 'mine')
    leave('Part name')
    expect(t.parts()).toEqual([['mine', 'THEIRS']])
    expect(t.kept()).toEqual([])
  })

  it('keeps their words in a copy for a part too', () => {
    const t = open('part')
    t.comesIn((l) => ({ proposals: l.proposals.map((p) => ({ ...p, label: 'THEIRS', summary: 'THEIRS TOO' })) }))
    type('What it does', 'mine')
    leave('What it does')
    expect(t.parts()).toEqual([['THEIRS', 'mine']])
    expect(t.kept().map((l) => l.proposals)).toMatchObject([[{ summary: 'THEIRS TOO' }]])
  })

  it('keeps the item with what the user typed when the other window deleted it', () => {
    const t = open('sticky')
    type('Sticky note', 'mine')
    t.comesIn(() => ({ marks: [] }))
    expect(t.texts()).toEqual(['mine'])
    act(() => ui.setEditing({ kind: 'part', id: 'part-aaaaaa', x: 1, y: 2 }))
    type('Part name', 'my name')
    t.comesIn(() => ({ proposals: [] }))
    expect(t.parts()).toEqual([['my name', 's1']])
  })

  it('lets the item go when the user typed nothing', () => {
    const t = open('sticky')
    t.comesIn(() => ({ marks: [] }))
    expect(screen.queryByRole('textbox', { name: 'Sticky note' })).toBeNull()
    expect(t.texts()).toEqual([])
  })

  it('writes nothing into another board', () => {
    const t = open('sticky')
    t.comesIn(theirs('THEIRS'))
    type('Sticky note', 'mine')
    act(() => t.dispatch({ type: 'boardOpened', board: { ...refundBoard(), id: 'another' }, warnings: [], now }))
    expect(screen.queryByRole('textbox', { name: 'Sticky note' })).toBeNull()
    expect(t.texts()).toEqual([])
  })
})

// Firefox and Safari on a Mac scroll on Home and End and leave the selection where it is, as a test page does.
describe('Home and End in an editor on the map', () => {
  const caret = (name: string) => {
    const el = field(name) as HTMLTextAreaElement | HTMLInputElement
    return [el.selectionStart, el.selectionEnd]
  }

  it.each([
    ['sticky', 'Sticky note'],
    ['part', 'Part name'],
  ] as const)('end the selection of the words the %s editor opens with, so the next key adds to them', (kind, name) => {
    open(kind)
    expect(caret(name)).toEqual([0, 2])
    fireEvent.keyDown(field(name), { key: 'End' })
    expect(caret(name)).toEqual([2, 2])
    fireEvent.keyDown(field(name), { key: 'Home', shiftKey: true })
    expect(caret(name)).toEqual([2, 2])
    ;(field(name) as HTMLInputElement).select()
    fireEvent.keyDown(field(name), { key: 'Home' })
    expect(caret(name)).toEqual([0, 0])
  })

  it('leaves a selection that Shift and End make longer', () => {
    open('sticky')
    fireEvent.keyDown(field('Sticky note'), { key: 'End', shiftKey: true })
    expect(caret('Sticky note')).toEqual([0, 2])
  })
})
