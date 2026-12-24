import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Shellless } from '../test/Shellless'
import { AppStoreProvider } from './AppStoreProvider'
import { COMMANDS } from '../commands/list'
import { GESTURES } from './gestures'
import { ShortcutsDialog } from './ShortcutsDialog'

function renderSheet() {
  render(
    <AppStoreProvider>
      <Shellless>
        <ShortcutsDialog open onClose={() => undefined} />
      </Shellless>
    </AppStoreProvider>,
  )
  return within(screen.getByRole('dialog', { name: 'Keyboard shortcuts', hidden: true }))
}

/** The names of the rows on the sheet, one per row. */
const labels = (sheet: ReturnType<typeof renderSheet>) => sheet.queryAllByRole('listitem', { hidden: true }).map((row) => row.firstElementChild?.textContent)

describe('the shortcut sheet', () => {
  it('lists every command that has a key once, and leaves out the ones marked sheet: false', () => {
    const sheet = renderSheet()
    const shown = labels(sheet)
    for (const command of COMMANDS) {
      if (!command.keys?.length) continue
      const rows = shown.filter((label) => label === command.label)
      expect(rows, command.id).toHaveLength(command.sheet === false ? 0 : 1)
    }
  })

  it('lists Escape as one row, whatever the four commands that share it are called', () => {
    const sheet = renderSheet()
    const row = sheet.getAllByText('Close or go back')
    expect(row).toHaveLength(1)
    expect(row[0]?.parentElement?.textContent).toBe('Close or go backEsc')
    for (const label of ['Back to Select', 'Hide sidebar', 'Clear selection', 'Close walkthrough']) expect(labels(sheet)).not.toContain(label)
  })

  it('names the sections in order and ends with the mouse', () => {
    const sheet = renderSheet()
    const headings = sheet.getAllByRole('heading', { level: 3, hidden: true }).map((h) => h.textContent)
    expect(headings).toEqual(['General', 'Go to', 'Map', 'Selection', 'Tools', 'Walkthrough', 'Review', 'Overview', 'Mouse and trackpad'])
  })

  it('puts J and K for the answers in Review, and the keys 1 to 5 for the views in Overview', () => {
    const sheet = renderSheet()
    const section = (name: string) => sheet.getByRole('heading', { level: 3, name, hidden: true }).parentElement!
    const rows = (name: string) =>
      within(section(name))
        .getAllByRole('listitem', { hidden: true })
        .map((row) => row.textContent)
    expect(rows('Review')).toEqual(['Next answerJ', 'Previous answerK'])
    expect(within(section('Go to')).queryByText('Next answer')).not.toBeInTheDocument()
    expect(rows('Overview')).toEqual(['Goal1', 'Scope2', 'Walkthroughs3', 'Open items4', 'References5'])
  })

  it('says what the pointer does: a drag moves the map, a scroll zooms it, and with Shift it moves it sideways', () => {
    const hint = (label: string) => GESTURES.find((g) => g.label === label)!.hint
    expect(hint('Move the map')).toBe('Drag the background, or anywhere with Space held')
    expect(hint('Move the map sideways')).toBe('Shift and scroll')
    expect(hint('Zoom')).toBe('Scroll or pinch')
  })

  it('says what a short press of Space does: the next step, or the whole board', () => {
    const sheet = renderSheet()
    expect(sheet.getByText('Fit board').parentElement!.textContent).toBe('Fit boardShift1orSpace')
    expect(sheet.getByText('Next step').parentElement!.textContent).toBe('Next step→orSpace')
  })

  it('shows one redo key for this platform, never both', () => {
    const sheet = renderSheet()
    const redo = sheet.getByText('Redo').parentElement!
    expect(redo.querySelectorAll('kbd kbd')).toHaveLength(2)
    expect(redo.textContent).toBe('RedoCtrlY')
  })

  it('shows two keys of one command as two groups with "or" between them', () => {
    const sheet = renderSheet()
    const row = sheet.getByText('Keyboard shortcuts', { selector: 'span' }).parentElement!
    expect(row.textContent).toBe('Keyboard shortcuts?orCtrl/')
  })

  it('finds rows by their label or their keys', () => {
    const sheet = renderSheet()
    fireEvent.change(sheet.getByRole('searchbox', { name: 'Find a shortcut', hidden: true }), { target: { value: 'zoom' } })
    const shown = labels(sheet)
    expect(shown.length).toBeGreaterThan(3)
    for (const label of shown) expect(label?.toLowerCase()).toContain('zoom')
    fireEvent.change(sheet.getByRole('searchbox', { name: 'Find a shortcut', hidden: true }), { target: { value: 'esc' } })
    expect(labels(sheet)).toEqual(['Close or go back'])
  })

  it('says so when nothing matches', () => {
    const sheet = renderSheet()
    fireEvent.change(sheet.getByRole('searchbox', { name: 'Find a shortcut', hidden: true }), { target: { value: 'zzz' } })
    expect(sheet.getByText('No match.')).toBeInTheDocument()
    expect(labels(sheet)).toEqual([])
  })

  it('lists what the mouse and trackpad do, and not a Shift click', () => {
    const sheet = renderSheet()
    for (const label of ['Move the map', 'Zoom', 'Move a part', 'Open a part']) expect(sheet.getByText(label)).toBeInTheDocument()
    expect(sheet.queryByText(/shift.?click|click.*shift/i, { selector: 'span' })).not.toBeInTheDocument()
  })
})
