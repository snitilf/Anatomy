import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CutTip from './CutTip'
import { ExampleList } from './ExamplesMenu'
import { EXAMPLES } from './examples'
import { MapCard } from './MapCard'
import { RecentFolderList } from './RecentFolderList'
import { cutLongNames, tipOf } from '../test/cutNames'

const SHORT = 'Refunds'
const LONG = 'A very long name for a board that cannot fit on one line of the menu'

cutLongNames()
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('the board menu rows have a tooltip only while the name is cut short (D233)', () => {
  it('folders opened before: a short name has none, a long one has its full text, and so has a long path', () => {
    const folder = (name: string) => ({ key: name, name, path: `/${name}`, gone: false, unreadable: false })
    render(
      <>
        <RecentFolderList folders={[folder(SHORT), folder(LONG)]} onChosen={() => {}} />
        <CutTip />
      </>,
    )
    expect(tipOf(screen.getByText(SHORT))).toBeUndefined()
    expect(tipOf(screen.getByText(LONG))).toBe(LONG)
    expect(tipOf(screen.getByText(`/${LONG}`))).toBe(`/${LONG}`)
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
    render(
      <>
        <ExampleList />
        <CutTip />
      </>,
    )
    for (const example of EXAMPLES) {
      const name = screen.getByText(example.title)
      expect(tipOf(name)).toBe(example.title.length > 20 ? example.title : undefined)
    }
  })
})
