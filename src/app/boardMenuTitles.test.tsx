import { render, screen } from '@testing-library/react'
import { useContext } from 'react'
import { describe, expect, it } from 'vitest'
import { ExampleList } from './ExamplesMenu'
import { EXAMPLES } from './examples'
import { MapCard } from './MapCard'
import { SavedBoardList } from './SavedBoards'
import { WorkspaceContext, type WorkspaceApi } from './workspaceContext'
import { cutLongNames } from '../test/cutNames'

const SHORT = 'Refunds'
const LONG = 'A very long name for a board that cannot fit on one line of the menu'

cutLongNames()

function board(id: string, title: string) {
  return { id, title, revision: 1, savedAt: '2026-12-01T10:00:00.000Z' }
}

/** Provides the default workspace with only the saved boards replaced. */
function WithSaved({ saved, children }: { saved: WorkspaceApi['saved']; children: React.ReactNode }) {
  const base = useContext(WorkspaceContext)
  return <WorkspaceContext.Provider value={{ ...base, saved }}>{children}</WorkspaceContext.Provider>
}

function renderWith(saved: WorkspaceApi['saved'], ui: React.ReactNode) {
  return render(<WithSaved saved={saved}>{ui}</WithSaved>)
}

describe('the board menu rows have a native title only while the name is cut short (D233)', () => {
  it('saved boards in the menu: a short name has none, a long one has its full text', () => {
    renderWith([board('a', SHORT), board('b', LONG)], <SavedBoardList />)
    expect(screen.getByText(SHORT)).not.toHaveAttribute('title')
    expect(screen.getByText(LONG)).toHaveAttribute('title', LONG)
  })

  it('map cards on the home page: a name that fits has none, a cut one has its full text', () => {
    render(
      <ul>
        {[SHORT, LONG].map((name) => (
          <MapCard key={name} name={name} preview={undefined} Drawing={undefined} last="" onOpen={() => {}} />
        ))}
      </ul>,
    )
    expect(screen.getByText(SHORT)).not.toHaveAttribute('title')
    expect(screen.getByText(LONG)).toHaveAttribute('title', LONG)
  })

  it('examples: a name that fits has none, a cut one has its full text', () => {
    renderWith([], <ExampleList />)
    for (const example of EXAMPLES) {
      const name = screen.getByText(example.title)
      if (example.title.length > 20) expect(name).toHaveAttribute('title', example.title)
      else expect(name).not.toHaveAttribute('title')
    }
  })
})
