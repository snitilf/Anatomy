import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { openBoardNotes } from '../test/boardNotes'
import { AppStoreContext, createAppStore } from '../app/store'
import { mergeLayers } from '../layer/merge'
import { LAYER_LIMITS, type Layer } from '../layer/model'
import { refundBoard } from '../test/testBoards'
import { draftScope, readDrafts } from '../workspace/drafts'
import { Shellless } from '../test/Shellless'
import { NotesButton } from './NotesButton'
import { Sidebar } from './Sidebar'
import { previewFeedback } from '../feedback/build'

const now = new Date('2026-01-01T00:00:00.000Z')
const part = refundBoard().components[0]!.id
const scope = draftScope(undefined, refundBoard().id)
const words = () => readDrafts(scope).map((d) => d.text)

beforeEach(() => {
  window.localStorage.clear()
  openBoardNotes()
})

function sidebar() {
  const store = createAppStore()
  store.dispatch({
    type: 'boardOpened',
    board: refundBoard(),
    warnings: [],
    now,
  })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <NotesButton />
        <Sidebar />
      </Shellless>
    </AppStoreContext.Provider>,
  )
  const state = () => store.store.getState()
  return {
    ...store,
    state,
    notes: () => state().layer!.notes.map((n) => n.text),
  }
}

/** The sidebar of a board with one note, whose field is open with words that are not saved. */
function editing() {
  const t = sidebar()
  act(() =>
    t.dispatch({
      type: 'noteAdded',
      kind: 'note',
      text: 'first words',
      target: { type: 'board' },
      id: 'note-aaaaaa',
      now,
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Edit note' }))
  type('Edit note', 'typed words')
  return t
}

/** The next revision, without the first part and what hangs on it. */
function withoutPart() {
  const board = refundBoard()
  const relationships = board.relationships.filter((r) => r.from !== part && r.to !== part)
  return {
    ...board,
    revision: board.revision + 1,
    components: board.components.slice(1),
    relationships,
    scenarios: [],
    items: [],
  }
}

const type = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), {
    target: { value },
  })

/** Another window's work comes in. */
function comesIn(t: ReturnType<typeof sidebar>, change: (layer: Layer) => Partial<Layer>) {
  act(() => {
    const layer = t.state().layer!
    t.dispatch({ type: 'layerMerged', base: layer, theirs: { ...layer, ...change(layer) }, merge: mergeLayers })
  })
}

/** As many notes or drawings as a layer takes, none of them one the user has. */
const full = <T extends { id: string }>(like: T, limit: number, prefix: string): T[] =>
  Array.from({ length: limit }, (_, i) => ({ ...like, id: `${prefix}-${String(i).padStart(6, '0')}` }))

describe('a new note that is not added', () => {
  it('waits for its part, and is not a note', () => {
    const t = sidebar()
    act(() =>
      t.dispatch({
        type: 'select',
        selection: { type: 'component', id: part },
      }),
    )
    type('Add a note', 'half a thought')
    act(() => t.dispatch({ type: 'select', selection: { type: 'board' } }))
    expect(screen.getByRole('textbox', { name: 'Add a note' })).toHaveValue('')
    act(() =>
      t.dispatch({
        type: 'select',
        selection: { type: 'component', id: part },
      }),
    )
    expect(screen.getByRole('textbox', { name: 'Add a note' })).toHaveValue('half a thought')
    expect(t.notes()).toEqual([])
  })

  it('leaves no draft when the field is emptied, or once it is added', () => {
    const t = sidebar()
    type('Add a note', 'half a thought')
    expect(words()).toEqual(['half a thought'])
    type('Add a note', '   ')
    expect(words()).toEqual([])
    expect(screen.getByRole('textbox', { name: 'Add a note' })).toHaveValue('   ')
    type('Add a note', 'a whole one')
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    expect(words()).toEqual([])
    expect(t.notes()).toEqual(['a whole one'])
  })

  it('keeps its kind', () => {
    const t = sidebar()
    act(() =>
      t.dispatch({
        type: 'select',
        selection: { type: 'component', id: part },
      }),
    )
    fireEvent.focus(screen.getByRole('textbox', { name: 'Add a note' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Question' }))
    type('Add a question', 'why')
    act(() => t.dispatch({ type: 'select', selection: { type: 'board' } }))
    act(() =>
      t.dispatch({
        type: 'select',
        selection: { type: 'component', id: part },
      }),
    )
    expect(screen.getByRole('textbox', { name: 'Add a question' })).toHaveValue('why')
  })

  it('shows in the notes, under Not finished, and can be deleted and brought back', async () => {
    sidebar()
    type('Add a note', 'half a thought')
    fireEvent.click(screen.getByRole('button', { name: /^Notes/, pressed: false }))
    const drafts = await screen.findByRole('region', { name: 'Not finished' })
    expect(within(drafts).getByText('half a thought')).toBeVisible()
    expect(within(drafts).getByText('The whole board')).toBeVisible()
    fireEvent.click(within(drafts).getByRole('button', { name: 'Delete' }))
    expect(words()).toEqual([])
    expect(screen.queryByRole('region', { name: 'Not finished' })).toBeNull()
  })

  it('is a message of the user like every other, and says which one is a question', async () => {
    sidebar()
    type('Add a note', 'half a thought')
    fireEvent.click(screen.getByRole('radio', { name: 'Question' }))
    fireEvent.click(screen.getByRole('button', { name: /^Notes/, pressed: false }))
    const item = within(await screen.findByRole('region', { name: 'Not finished' })).getByRole('listitem')
    expect(item).toHaveTextContent(/^You, question: half a thought\s*The whole board\s*·\s*Question\s*Delete$/)
    expect(item.querySelector('[data-from="you"]')).toHaveTextContent('You')
    expect(item).toHaveAttribute('data-yours')
  })

  it('stays when its part is gone, and can be attached to another', async () => {
    const t = sidebar()
    act(() =>
      t.dispatch({
        type: 'select',
        selection: { type: 'component', id: part },
      }),
    )
    type('Add a note', 'half a thought')
    const board = refundBoard()
    act(() =>
      t.dispatch({
        type: 'boardOpened',
        board: withoutPart(),
        warnings: [],
        previous: board,
        now,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: /^Notes/, pressed: false }))
    const drafts = await screen.findByRole('region', { name: 'Not finished' })
    expect(within(drafts).getByText(`${board.components[0]!.label} was removed.`)).toBeVisible()
    expect(within(drafts).getByRole('button', { name: 'Attach to' })).toBeVisible()
    expect(words()).toEqual(['half a thought'])
  })

  it('on a step stays when the step is gone', async () => {
    const t = sidebar()
    const board = refundBoard()
    const walkthrough = board.scenarios[0]!
    act(() => t.dispatch({ type: 'walkthroughStarted', id: walkthrough.id }))
    type('Add a note on step 1', 'about this step')
    const next = structuredClone(board)
    next.revision += 1
    next.scenarios[0]!.steps.shift()
    act(() =>
      t.dispatch({
        type: 'boardOpened',
        board: next,
        warnings: [],
        previous: board,
        now,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: /^Notes/, pressed: false }))
    const drafts = await screen.findByRole('region', { name: 'Not finished' })
    expect(within(drafts).getByText(/step 1.* was removed\.$/)).toBeVisible()
    expect(within(drafts).getByRole('button', { name: 'Attach to' })).toBeVisible()
    expect(words()).toEqual(['about this step'])
  })

  it('stays in the field when another window changes or takes what is stored', () => {
    sidebar()
    type('Add a note', 'half a thought')
    const key = Object.keys(window.localStorage).find((k) => k.startsWith(scope))!
    const theirs = window.localStorage.getItem(key)!.replace('half a thought', 'their words')
    for (const value of [theirs, null]) {
      const at = Object.keys(window.localStorage).find((k) => window.localStorage.getItem(k)?.includes('half a thought'))!
      act(() => {
        if (value === null) window.localStorage.removeItem(at)
        else window.localStorage.setItem(at, value)
        window.dispatchEvent(new StorageEvent('storage', { key: at }))
      })
      expect(screen.getByRole('textbox', { name: 'Add a note' })).toHaveValue('half a thought')
      expect(words()).toContain('half a thought')
    }
    expect(words()).toContain('their words')
  })

  it('is kept apart for each folder', () => {
    const t = sidebar()
    type('Add a note', 'for the browser')
    act(() => t.dispatch({ type: 'placeChanged', place: '/one' }))
    expect(screen.getByRole('textbox', { name: 'Add a note' })).toHaveValue('')
    act(() => t.dispatch({ type: 'placeChanged', place: undefined }))
    expect(screen.getByRole('textbox', { name: 'Add a note' })).toHaveValue('for the browser')
  })
})

describe('a change to a note that is not saved', () => {
  it('is in view after a reload, also where the notes of the board are closed', () => {
    const t = editing()
    const { board, layer } = t.state()
    cleanup()
    window.localStorage.removeItem('anatomy:sidebar')
    const again = sidebar()
    act(() => again.dispatch({ type: 'boardOpened', board: board!, layer: layer!, warnings: [], now }))
    expect(screen.getByRole('textbox', { name: 'Edit note' })).toHaveValue('typed words')
    // It stays open once the words are saved.
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('typed words')).toBeVisible()
  })

  it('is in the field again with the note on redo, and is not saved unseen', () => {
    const t = editing()
    act(() => t.dispatch({ type: 'undo' }))
    expect(t.notes()).toEqual([])
    expect(words()).toEqual(['typed words'])
    act(() => t.dispatch({ type: 'redo' }))
    expect(t.notes()).toEqual(['first words'])
    expect(screen.getByRole('textbox', { name: 'Edit note' })).toHaveValue('typed words')
  })

  it('stays as a draft when a new revision adopts the note', () => {
    const t = editing()
    const board = refundBoard()
    act(() => t.dispatch({ type: 'feedbackSent', sent: { ...previewFeedback(board, t.state().layer!).sent, feedbackId: 'feedback-1' } }))
    act(() =>
      t.dispatch({
        type: 'boardOpened',
        board: {
          ...board,
          revision: board.revision + 1,
          responses: {
            respondsTo: 'feedback-1',
            items: [
              {
                feedbackId: 'note-aaaaaa',
                status: 'adopted',
                text: 'Done.',
                changed: [part],
              },
            ],
          },
        },
        warnings: [],
        now,
      }),
    )
    expect(t.notes()).toEqual([])
    expect(t.state().layer!.archive.map((entry) => entry.type === 'note' && entry.item.text)).toEqual(['first words'])
    expect(screen.getByRole('textbox', { name: 'Add a note' })).toHaveValue('typed words')
  })

  it('stays in the field on an undo and a redo that leave the note', () => {
    const t = editing()
    act(() =>
      t.dispatch({
        type: 'noteAdded',
        kind: 'note',
        text: 'second',
        target: { type: 'board' },
        id: 'note-bbbbbb',
        now,
      }),
    )
    act(() => t.dispatch({ type: 'undo' }))
    act(() => t.dispatch({ type: 'redo' }))
    expect(t.notes()).toEqual(['first words', 'second'])
    expect(screen.getByRole('textbox', { name: 'Edit note' })).toHaveValue('typed words')
  })

  it('stays in the field when a new revision comes in', () => {
    const t = editing()
    const board = refundBoard()
    act(() =>
      t.dispatch({
        type: 'boardOpened',
        board: { ...board, revision: board.revision + 1 },
        warnings: [],
        previous: board,
        now,
      }),
    )
    expect(t.notes()).toEqual(['first words'])
    expect(screen.getByRole('textbox', { name: 'Edit note' })).toHaveValue('typed words')
  })

  it('is in the notes when a new revision takes away the part of its note', async () => {
    const t = sidebar()
    act(() =>
      t.dispatch({
        type: 'select',
        selection: { type: 'component', id: part },
      }),
    )
    act(() =>
      t.dispatch({
        type: 'noteAdded',
        kind: 'note',
        text: 'first words',
        target: { type: 'component', id: part },
        id: 'note-aaaaaa',
        now,
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note' }))
    type('Edit note', 'typed words')
    act(() =>
      t.dispatch({
        type: 'boardOpened',
        board: withoutPart(),
        warnings: [],
        previous: refundBoard(),
        now,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: /^Notes/, pressed: false }))
    const unsent = await screen.findByRole('region', { name: 'Not sent' })
    expect(within(unsent).getByRole('textbox', { name: 'Edit note' })).toHaveValue('typed words')
    expect(t.notes()).toEqual(['first words'])
  })

  it('stays with its own folder when the board opens with the notes of another', () => {
    const t = editing()
    const layer = t.state().layer!
    const theirs = {
      ...layer,
      notes: layer.notes.map((n) => ({ ...n, text: 'other folder' })),
    }
    act(() => t.dispatch({ type: 'placeChanged', place: '/other' }))
    act(() =>
      t.dispatch({
        type: 'boardOpened',
        board: refundBoard(),
        layer: theirs,
        warnings: [],
        now,
      }),
    )
    expect(t.notes()).toEqual(['other folder'])
    expect(words()).toEqual(['typed words'])
  })

  it('keeps a copy of what the note came to say while the draft waited', () => {
    const t = editing()
    act(() =>
      t.dispatch({
        type: 'select',
        selection: { type: 'component', id: part },
      }),
    )
    act(() =>
      t.dispatch({
        type: 'noteEdited',
        id: 'note-aaaaaa',
        text: 'changed meanwhile',
        now,
      }),
    )
    act(() => t.dispatch({ type: 'select', selection: { type: 'board' } }))
    expect(screen.getByRole('textbox', { name: 'Edit note' })).toHaveValue('typed words')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(t.notes()).toEqual(['typed words'])
    expect((t.state().toKeep ?? []).map((l) => l.notes.map((n) => n.text))).toEqual([['changed meanwhile']])
  })

  it('is gone after Cancel', () => {
    const t = editing()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(words()).toEqual([])
    expect(t.notes()).toEqual(['first words'])
  })

  it('leaves no draft when the words are back to what the note says', () => {
    editing()
    type('Edit note', 'first words')
    expect(words()).toEqual([])
    expect(screen.getByRole('textbox', { name: 'Edit note' })).toBeVisible()
  })

  it('keeps a copy of what another window wrote in the note meanwhile, when it is saved', () => {
    const t = editing()
    act(() => {
      const layer = t.state().layer!
      t.dispatch({
        type: 'layerMerged',
        base: layer,
        theirs: {
          ...layer,
          notes: layer.notes.map((n) => ({ ...n, text: 'THEIRS' })),
        },
        merge: mergeLayers,
      })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(t.notes()).toEqual(['typed words'])
    expect(words()).toEqual([])
    expect((t.state().toKeep ?? []).map((l) => l.notes.map((n) => n.text))).toEqual([['THEIRS']])
  })
})

describe('a change that is not saved, when another window deletes what it changes', () => {
  it('is a draft to attach elsewhere when the part of the note is gone', async () => {
    const t = sidebar()
    act(() => t.dispatch({ type: 'select', selection: { type: 'component', id: part } }))
    act(() => t.dispatch({ type: 'noteAdded', kind: 'note', text: 'first words', target: { type: 'component', id: part }, id: 'note-aaaaaa', now }))
    act(() => t.dispatch({ type: 'boardOpened', board: withoutPart(), warnings: [], previous: refundBoard(), now }))
    fireEvent.click(screen.getByRole('button', { name: /^Notes/, pressed: false }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note' }))
    type('Edit note', 'typed words')
    comesIn(t, () => ({ notes: [] }))
    expect(t.notes()).toEqual([])
    expect(words()).toEqual(['typed words'])
    expect(within(screen.getByRole('region', { name: 'Not finished' })).getByRole('button', { name: 'Attach to' })).toBeVisible()
  })

  it('stays as a draft when the note cannot be put back because the list is full', () => {
    const t = editing()
    comesIn(t, (layer) => ({ notes: full(layer.notes[0]!, LAYER_LIMITS.notes, 'note') }))
    expect(t.state().layer!.notes).toHaveLength(LAYER_LIMITS.notes)
    expect(words()).toEqual(['typed words'])
  })

  it('stays as a draft when the drawing cannot be put back because there are too many', () => {
    const t = sidebar()
    const mark = { id: 'mark-aaaaaa', kind: 'ellipse', x: 1, y: 2, width: 200, height: 100, createdAt: now.toISOString() } as const
    act(() => t.dispatch({ type: 'markAdded', mark }))
    act(() => t.dispatch({ type: 'select', selection: { type: 'mark', id: mark.id } }))
    type('Note', 'typed words')
    comesIn(t, (layer) => ({ marks: full(layer.marks[0]!, LAYER_LIMITS.marks, 'mark') }))
    expect(t.state().layer!.marks).toHaveLength(LAYER_LIMITS.marks)
    expect(words()).toEqual(['typed words'])
  })
})
