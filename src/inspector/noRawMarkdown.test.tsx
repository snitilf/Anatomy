import { act, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { useUiApi, type UiApi } from '../app/ui'
import { parseBoard } from '../board/validate'
import type { Board } from '../board/schema'
import type { Response } from '../layer/model'
import { boardSources, fileName } from '../test/boards'
import { Shellless } from '../test/Shellless'
import { PanelContext } from './panelContext'
import { AgentAnswer } from './notes'
import { Sidebar } from './Sidebar'

const now = new Date('2026-11-28T10:00:00.000Z')
const RICH = 'It **denies** the `refund` when:\n\n- the total is over _the limit_\n- the *order* is old\n\n1. first\n2. second'

const loaded = Object.entries(boardSources)
  .filter(([path]) => !path.includes('/canvas/fixtures/'))
  // worst-text holds headings, tables and HTML on purpose: outside the subset, so it is shown as typed.
  .filter(([path]) => !path.includes('worst-text'))
  .flatMap(([path, text]) => {
    // A fixture that is broken on purpose has no board to show.
    const parsed = parseBoard(text)
    return parsed.ok ? [{ name: fileName(path), board: parsed.board }] : []
  })

/** Up to `max` characters, cut between lines, so a cut never leaves a marker open. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text
  let out = ''
  for (const line of text.split('\n')) {
    const next = out === '' ? line : `${out}\n${line}`
    if (next.length > max) break
    out = next
  }
  return out === '' ? RICH : out
}

const marks = (s: string | undefined) => (s?.match(/\*\*|`|^[-*] |^\d+\. /gm) ?? []).length

/** What a reader must never see as source: markers of strong, emphasis and code, and a list dash that did not become a list. */
function expectNoMarkdown(root: ParentNode, where: string) {
  const text = root.textContent ?? ''
  expect(text, where).not.toMatch(/\*\*|__|`/)
  expect(text, where).not.toContain('*')
  expect(text, where).not.toMatch(/(^|[\s(])_[^\s_][^_]*_(?=$|[\s.,;:!?)])/)
  for (const block of Array.from(root.querySelectorAll('p, li, ins, del'))) {
    expect((block.textContent ?? '').trim(), `${where}: ${block.tagName}`).not.toMatch(/^([-*]|\d+\.) \S/)
    expect(block.textContent ?? '', where).not.toMatch(/\n\s*[-*] \S/)
  }
}

let ui: UiApi
function Spy() {
  const api = useUiApi()
  useEffect(() => {
    ui = api
  })
  return null
}

function mount(store: AppStoreApi) {
  return render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Spy />
        <Sidebar />
      </Shellless>
    </AppStoreContext.Provider>,
  )
}

/** A round on the board: three notes on three parts, sent, then one revision on whose answers carry the board's own Markdown. */
function round(base: Board) {
  const rich = [...base.components].sort((a, b) => marks(b.explanation) - marks(a.explanation)).slice(0, 3)
  const parts = rich.map((c) => c.id)
  const pool = rich.map((c) => cut(c.explanation && marks(c.explanation) > 0 ? c.explanation : RICH, 560))
  const board: Board = {
    ...base,
    components: base.components.map((c) => (parts.includes(c.id) ? { ...c, explanation: c.explanation ?? RICH } : c)),
  }
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  const ids = ['note-aaaaaa', 'note-bbbbbb', 'note-cccccc']
  ids.forEach((id, i) =>
    store.dispatch({
      type: 'noteAdded',
      kind: i === 1 ? 'question' : 'note',
      text: `Why part ${i}?`,
      target: { type: 'component', id: parts[i]! },
      id,
      now,
    }),
  )
  store.dispatch({
    type: 'feedbackSent',
    sent: {
      feedbackId: 'feedback-aaaaaa',
      baseRevision: board.revision,
      at: now.toISOString(),
      items: ids.map((id) => ({ id, fingerprint: 'x' })),
    },
  })
  const changedText = `${board.components.find((c) => c.id === parts[0])!.explanation}\n\n- **Added** a limit of \`100\`\n- and a rule`
  const revised: Board = {
    ...board,
    revision: board.revision + 1,
    components: board.components.map((c) => (c.id === parts[0] ? { ...c, explanation: changedText } : c)),
    responses: {
      respondsTo: 'feedback-aaaaaa',
      items: [
        {
          feedbackId: ids[0]!,
          status: 'adopted',
          text: pool[0]!,
          changed: [parts[0]!],
        },
        {
          feedbackId: ids[1]!,
          status: 'answered',
          text: pool[1]!,
          changed: [],
        },
        {
          feedbackId: ids[2]!,
          status: 'declined',
          text: pool[2]!,
          changed: [],
        },
      ],
    },
  }
  store.dispatch({
    type: 'boardOpened',
    board: revised,
    warnings: [],
    previous: board,
    now,
  })
  return { store, parts }
}

describe('the sidebar shows no Markdown source', () => {
  beforeEach(() => window.localStorage.clear())

  it.each(loaded)('$name: the Review, each part with an answer, and the Before and Now fields', async ({ board }) => {
    const { store, parts } = round(board)
    mount(store)
    act(() => ui.setTab('review'))
    expectNoMarkdown(document.body, 'review')
    act(() => ui.setTab('details'))
    for (const [i, id] of parts.entries()) {
      act(() =>
        store.dispatch({
          type: 'select',
          selection: { type: 'component', id },
        }),
      )
      // The part that changed shows its Before and Now once the comparison script has loaded.
      if (i === 0) await screen.findByRole('region', { name: /before and after/ })
      expectNoMarkdown(document.body, `part ${id}`)
    }
    act(() =>
      store.dispatch({
        type: 'select',
        selection: { type: 'component', id: parts[0]! },
      }),
    )
    const region = await screen.findByRole('region', {
      name: /before and after/,
    })
    await waitFor(() => expect(within(region).getAllByText('Now').length).toBeGreaterThan(0))
    expectNoMarkdown(region, 'before and now')
  })

  it('renders the answer text of every revision in every board file as formatted text', () => {
    const answers: { where: string; board: Board; answer: Response }[] = loaded.flatMap(({ name, board }) =>
      (board.responses?.items ?? []).map((item) => ({
        where: `${name} ${item.feedbackId}`,
        board,
        answer: {
          respondsTo: board.responses!.respondsTo,
          status: item.status,
          text: item.text,
          changed: item.changed,
        },
      })),
    )
    // The example boards carry no answers of their own, so the rich sample stands in.
    answers.push({
      where: 'sample',
      board: loaded[0]!.board,
      answer: {
        respondsTo: 'feedback-aaaaaa',
        status: 'answered',
        text: RICH,
        changed: [],
      },
    })
    for (const { where, board, answer } of answers) {
      const view = render(
        <AppStoreContext.Provider value={createAppStore()}>
          <Shellless>
            <PanelContext.Provider value={{ choose: () => {}, headingRef: { current: null } }}>
              <AgentAnswer board={board} answer={answer} />
            </PanelContext.Provider>
          </Shellless>
        </AppStoreContext.Provider>,
      )
      expectNoMarkdown(view.container, where)
      if (where === 'sample') expect(view.container.querySelectorAll('strong, code, em, ul > li, ol > li')).toHaveLength(8)
      view.unmount()
    }
  })
})
