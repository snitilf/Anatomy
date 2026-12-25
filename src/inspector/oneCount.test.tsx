import { render } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { previewOf } from '../app/mapPreviews'
import { RevisionBanner } from '../app/RevisionBanner'
import { AppStoreContext, createAppStore } from '../app/store'
import { useTabTitle } from '../app/tabTitle'
import type { Board } from '../board/schema'
import type { Layer } from '../layer/model'
import { GoalView } from '../overview/Views'
import { everything } from '../test/everything'
import { everyBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { BoardView } from './BoardView'
import { NotesButton } from './NotesButton'
import { NotesPage } from './NotesPage'
import { loadRevisionFields } from './loadRevisionFields'
import { PanelContext } from './panelContext'

const now = new Date('2026-11-28T10:00:00.000Z')

/** What a place says waits, read by the one set of words. Another word for one of these is not read, and so it is missing. */
function said(text: string) {
  const number = (words: RegExp) => Number(words.exec(text)?.[1] ?? 0)
  return {
    answers: number(/(\d+) new answers?\b/),
    changes: number(/(\d+) changes?\b/),
    check: number(/(\d+) notes? to check\b/),
    unsent: number(/(\d+) not sent\b/),
  }
}

function Title() {
  useTabTitle()
  return null
}

const nothing = () => {}

/** Every place that counts, for one board with these notes of the user. */
async function places(before: Board, board: Board, layer: Layer) {
  document.title = 'Anatomy'
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, layer, warnings: [], previous: before, now })
  const { unmount } = render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Title />
        <NotesButton />
        <RevisionBanner />
        <main>
          <GoalView board={board} />
        </main>
        <PanelContext.Provider value={{ choose: nothing, headingRef: { current: null } }}>
          <div data-place="board">
            <BoardView board={board} />
          </div>
          <div data-place="notes">
            <NotesPage />
          </div>
        </PanelContext.Provider>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  const count = (name: string) =>
    Number(document.querySelector(`[data-place="notes"] section[aria-label="${name}"] h3 button`)?.textContent.replace(/\D/g, '') ?? 0)
  const text = (selector: string) => document.querySelector(selector)?.textContent ?? ''
  const bar = text('[data-notes-button]')
  const preview = await previewOf(JSON.stringify(board), layer, { pause: async () => {}, now })
  const found = {
    page: { answers: count('New answers'), changes: count('Changes'), check: count('To check'), unsent: count('Not sent') },
    bar: said(bar),
    barNumber: Number(/^Notes (\d+)/.exec(bar)?.[1] ?? 0),
    goal: said([...document.querySelectorAll('main [data-waiting-for]')].map((e) => e.textContent).join(', ')),
    board: said(text('[data-place="board"] section[aria-label="Waiting for you"]')),
    boardNotes: said(text('[data-place="board"] section[aria-label="Notes"]')),
    notice: said(text('[data-notice="revision"] p')),
    home: said(preview.kind === 'map' ? (preview.waiting ?? '') : 'broken'),
    title: Number(/^\((\d+)\)/.exec(document.title)?.[1] ?? 0),
  }
  unmount()
  return found
}

// The notice asks for this script as it shows, and the test must not end before it is there.
beforeAll(async () => {
  await loadRevisionFields()
})
beforeEach(() => window.localStorage.clear())

describe('one item, one name, one count', () => {
  it.each(everyBoard())('every place agrees with the page of the notes, on %s', async (_name, before) => {
    const made = everything(before)
    const found = await places(before, made.board, { ...made.layer, reviewed: before })
    const { page } = found
    // One note to check: the others whose part changed are counted where they stand, as an answer or as not sent.
    expect(page).toEqual({ answers: 3, changes: 1, check: 1, unsent: 3 })
    // The number in the bar is of the notes to act on, and the other places say what the agent sent. None says another number for one thing.
    expect(found.bar).toEqual({ ...page, changes: 0, check: 0 })
    expect(found.barNumber).toBe(page.answers + page.unsent)
    expect(found.goal).toEqual(page)
    for (const place of ['board', 'notice', 'home'] as const) expect(found[place], place).toEqual({ ...page, unsent: 0 })
    // The closed list of the notes on the board says the same of the notes it holds.
    expect(found.boardNotes).toEqual({ answers: 1, changes: 0, check: 0, unsent: 1 })
    expect(found.title).toBe(page.answers + page.changes + page.check)
  })
})
