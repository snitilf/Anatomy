import { render, screen } from '@testing-library/react'
import { useContext } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CutTip from './CutTip'
import { ExampleList } from './ExamplesMenu'
import { EXAMPLES } from './examples'
import { MapCard } from './MapCard'
import { SavedBoardList } from './SavedBoards'
import { WorkspaceContext, type WorkspaceApi } from './workspaceContext'
import { cutLongNames, tipOf } from '../test/cutNames'

const SHORT = 'Refunds'
const LONG = 'A very long name for a board that cannot fit on one line of the menu'

cutLongNames()
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function board(id: string, title: string) {
  return { id, title, revision: 1, savedAt: '2026-12-01T10:00:00.000Z' }
}

/** Provides the default workspace with only the saved boards replaced. */
function WithSaved({ saved, children }: { saved: WorkspaceApi['saved']; children: React.ReactNode }) {
  const base = useContext(WorkspaceContext)
  return <WorkspaceContext.Provider value={{ ...base, saved }}>{children}</WorkspaceContext.Provider>
}

function renderWith(saved: WorkspaceApi['saved'], ui: React.ReactNode) {
  return render(
    <WithSaved saved={saved}>
      {ui}
      <CutTip />
    </WithSaved>,
  )
}

describe('the board menu rows have a tooltip only while the name is cut short (D233)', () => {
  it('saved boards in the menu: a short name has none, a long one has its full text', () => {
    renderWith([board('a', SHORT), board('b', LONG)], <SavedBoardList />)
    expect(tipOf(screen.getByText(SHORT))).toBeUndefined()
    expect(tipOf(screen.getByText(LONG))).toBe(LONG)
  })

  it('map cards on the home page: a name that fits has none, a cut one has its full text', () => {
    render(
      <ul>
        {[SHORT, LONG].map((name) => (
          <MapCard key={name} name={name} preview={undefined} Drawing={undefined} last="" onOpen={() => {}} />
        ))}
        <CutTip />
      </ul>,
    )
    expect(tipOf(screen.getByText(SHORT))).toBeUndefined()
    expect(tipOf(screen.getByText(LONG))).toBe(LONG)
  })

  it('examples: a name that fits has none, a cut one has its full text', () => {
    renderWith([], <ExampleList />)
    for (const example of EXAMPLES) {
      const name = screen.getByText(example.title)
      expect(tipOf(name)).toBe(example.title.length > 20 ? example.title : undefined)
    }
  })
})
