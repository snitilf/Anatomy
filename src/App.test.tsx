import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import App from './App'
import { SOURCE_LABEL } from './app/labels'
import type { SourceKind } from './board/schema'
import shortenerRaw from '../e2e/fixtures/url-shortener.board.json?raw'
import refundRaw from '../e2e/fixtures/refund-approval.board.json?raw'
import { openConnection, openPart } from './test/openOnMap'
import { openBoardFile } from './test/openFile'
import { press } from './test/press'
import { mapLoaded } from './test/mapLoaded'
import { boardMenu } from './test/boardMenu'

async function loadRefund() {
  openBoardFile(refundRaw, 'refund-approval.board.json')
  await screen.findByTestId('inspector')
  await mapLoaded()
}

const refund = JSON.parse(refundRaw) as {
  title: string
  components: { id: string; label: string; explanation?: string; source: { kind: SourceKind } }[]
  relationships: { id: string; from: string; to: string; kind: string; label: string; source: { kind: SourceKind } }[]
}

const key = (k: string, mods: { meta?: boolean; shift?: boolean } = {}, target: Element = document.body) =>
  act(() => {
    fireEvent.keyDown(target, { key: k, metaKey: mods.meta ?? false, shiftKey: mods.shift ?? false })
  })

describe('App', () => {
  it('shows the open actions and the examples when no board is open', () => {
    render(<App />)
    const banner = within(document.querySelector('header')!)
    expect(banner.getByText('Anatomy')).toBeInTheDocument()
    expect(banner.queryByRole('heading')).not.toBeInTheDocument()
    // A small mark sits beside the word. It is a picture, so it has no name of its own.
    const mark = screen.getByTestId('brand-mark')
    expect(mark).toHaveAttribute('aria-hidden', 'true')
    expect(mark.nextElementSibling).toBe(banner.getByText('Anatomy'))
    const main = within(screen.getByRole('main'))
    expect(main.getByRole('heading', { level: 1, name: 'Open a project folder to see its anatomy.' })).toBeInTheDocument()
    // jsdom has no folder picker and no bridge, so the start screen says so and leads with a file.
    expect(main.getByText('To open a folder here, run Anatomy on your computer.')).toBeInTheDocument()
    expect(main.getByRole('button', { name: 'Open file' })).toBeInTheDocument()
    expect(main.queryByRole('button', { name: 'Open folder' })).not.toBeInTheDocument()
    // Examples are plain rows, each one action.
    expect(main.getByRole('button', { name: /^How the Claude Code harness works$/ })).toBeInTheDocument()
    expect(main.getByRole('button', { name: /^Anatomy itself$/ })).toBeInTheDocument()
    expect(main.getByRole('button', { name: /^How a large language model like Opus 5.5 works$/ })).toBeInTheDocument()
  })

  it('opens an example and shows the overview', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: /^How the Claude Code harness works$/ }))
    await screen.findByTestId('inspector')
    const panel = within(screen.getByTestId('inspector'))
    expect(panel.getByRole('heading', { name: 'How the Claude Code harness works' })).toBeInTheDocument()
    // The facts are label and value rows, and the board is a navigator: its parts by group, then its scope.
    expect(panel.getByText('Revision')).toBeInTheDocument()
    expect(panel.getByText('Not sent yet')).toBeInTheDocument()
    expect(panel.getByRole('region', { name: 'Parts' })).toBeInTheDocument()
    expect(panel.getByText('Covers')).toBeInTheDocument()
    expect(panel.queryByText('Open items')).not.toBeInTheDocument()
    expect(panel.getByRole('region', { name: 'Start here' })).toBeInTheDocument()
    // The name of the board says where it came from.
    expect(boardMenu()).toHaveAttribute('aria-description', 'From Example')
  })

  it('opens the Overview page as one document: the title and goal, then its sections, with a left list that counts them', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: /^How the Claude Code harness works$/ }))
    await screen.findByTestId('inspector')
    press(within(screen.getByRole('navigation', { name: 'Places' })).getByRole('button', { name: 'Overview' }))
    const page = within(await screen.findByTestId('overview'))
    const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    const title = page.getByRole('heading', { level: 1 })
    expect(page.queryByRole('tablist')).not.toBeInTheDocument()
    const sections = page.getAllByRole('heading', { level: 2 })
    expect(sections.map((h) => h.textContent)).toEqual(expect.arrayContaining(['Parts12', 'Connections13', 'Open questions3']))
    expect(sections.every((h) => before(title, h))).toBe(true)
    const names = sections.map((h) => h.textContent ?? '')
    expect(names.findIndex((n) => n.startsWith('Parts'))).toBeLessThan(names.findIndex((n) => n.startsWith('Connections')))
    expect(names.findIndex((n) => n.startsWith('Connections'))).toBeLessThan(names.findIndex((n) => n.startsWith('Open questions')))
    const list = within(page.getByRole('navigation', { name: 'Overview' }))
    expect(list.getByRole('button', { name: /^Parts/ })).toHaveTextContent('12')
    expect(list.getByRole('button', { name: /^Connections/ })).toHaveTextContent('13')
    expect(list.getByRole('button', { name: /^Open questions/ })).toHaveTextContent('3')
    expect(page.getByText(/^Revision 2, not sent yet/)).toBeInTheDocument()
  })

  it('draws the line key button as a key, not a question mark', async () => {
    render(<App />)
    await loadRefund()
    const button = screen.getByRole('button', { name: 'Line key' })
    expect(button.querySelector('.lucide-key-round')).not.toBeNull()
    expect(button.querySelector('.lucide-circle-help, .lucide-circle-question-mark')).toBeNull()
  })

  it('shows a part with its explanation and source label', async () => {
    render(<App />)
    await loadRefund()
    const part = refund.components.find((c) => c.explanation && c.source.kind !== 'agent-explanation')!
    await openPart(part.label)
    // The sidebar is shut on the Overview, so this panel is the one that opens with the part.
    const panel = screen.getByTestId('inspector')
    expect(within(panel).getByRole('heading', { name: part.label })).toBeInTheDocument()
    expect(within(panel).getByText(SOURCE_LABEL[part.source.kind])).toBeInTheDocument()
    expect(within(panel).getByText('Explanation')).toBeInTheDocument()
    expect(within(panel).getByRole('region', { name: 'Connections' })).toBeInTheDocument()
  })

  it('shows the source of a part even when it is the agent explanation', async () => {
    render(<App />)
    await loadRefund()
    const part = refund.components.find((c) => c.source.kind === 'agent-explanation')!
    await openPart(part.label)
    // The sidebar is shut on the Overview, so this panel is the one that opens with the part.
    const panel = screen.getByTestId('inspector')
    expect(within(panel).getByRole('heading', { name: part.label })).toBeInTheDocument()
    const source = panel.querySelector('[data-source="agent-explanation"]')!
    expect(source).toHaveTextContent(SOURCE_LABEL['agent-explanation'])
    expect(source.querySelector('svg')).not.toBeNull()
  })

  it.each(['agent-explanation', 'agent-proposal'] as const)('shows the Source row of a connection whose source is %s', async (kind) => {
    render(<App />)
    await loadRefund()
    const rel = refund.relationships.find((r) => r.source.kind === kind)!
    const panel = screen.getByTestId('inspector')
    await openConnection(rel.label)
    expect(within(panel).getByRole('heading', { name: rel.label })).toBeInTheDocument()
    expect(within(panel).getByText('Source').closest('div')).toHaveTextContent(SOURCE_LABEL[kind])
  })

  it('shows a connection in plain words', async () => {
    render(<App />)
    await loadRefund()
    const rel = refund.relationships.find((r) => r.kind === 'sends-data-to')!
    const panel = screen.getByTestId('inspector')
    await openConnection(rel.label)
    expect(within(panel).getByRole('heading', { name: rel.label })).toBeInTheDocument()
    expect(within(panel).getByText('Kind').closest('div')).toHaveTextContent('Sends data to')
  })

  it('returns to the overview when Escape is pressed', async () => {
    render(<App />)
    await loadRefund()
    const first = refund.components[0]!
    await openPart(first.label)
    // The sidebar is shut on the Overview, so this panel is the one that opens with the part.
    const panel = screen.getByTestId('inspector')
    expect(within(panel).getByRole('heading', { name: first.label })).toBeInTheDocument()
    key('Escape', {}, panel)
    expect(within(panel).getByRole('heading', { name: refund.title })).toBeInTheDocument()
  })

  it('shows the problems for a bad file and keeps the open board', async () => {
    const { container } = render(<App />)
    await loadRefund()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const bad = new File(['{ "format": "anatomy-board" '], 'broken.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [bad] } })
    await waitFor(() => expect(screen.getByText('was not opened')).toBeInTheDocument())
    expect(screen.getByText('broken.json')).toBeInTheDocument()
    expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: refund.title })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('was not opened')).not.toBeInTheDocument()
  })

  it('opens a board written outside the app by another agent', async () => {
    const { container } = render(<App />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File([shortenerRaw], 'url-shortener.board.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [file] } })
    const title = (JSON.parse(shortenerRaw) as { title: string }).title
    await waitFor(() => expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: title })).toBeInTheDocument())
    expect(screen.queryByText('was not opened')).not.toBeInTheDocument()
    expect(boardMenu()).toHaveAttribute('aria-description', 'From Local file')
  })

  it('opens every way to open a board from the folder crumb, and Escape closes it', async () => {
    render(<App />)
    await loadRefund()
    const header = within(screen.getByRole('banner'))
    // Export, Open, and the help icon left the top bar.
    expect(header.queryByRole('button', { name: /Export/ })).not.toBeInTheDocument()
    expect(header.queryByRole('button', { name: 'How to make a board' })).not.toBeInTheDocument()
    const trigger = boardMenu()
    press(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const panel = within(await screen.findByRole('dialog', { name: 'Open' }))
    expect(panel.getByRole('button', { name: 'Open file' })).toBeInTheDocument()
    expect(panel.getByRole('button', { name: /^Anatomy itself$/ })).toBeInTheDocument()
    fireEvent.keyDown(panel.getByRole('button', { name: 'Open file' }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Open' })).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
    // Escape in the popover must not clear what the sidebar shows.
    expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: refund.title })).toBeInTheDocument()
  })

  it('opens another example from the Open popover', async () => {
    render(<App />)
    await loadRefund()
    press(boardMenu())
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Open' })).getByRole('button', { name: /^Anatomy itself$/ }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Open' })).not.toBeInTheDocument())
    // The example loads on demand, so the board changes a moment after the popover closes.
    expect(await within(screen.getByTestId('inspector')).findByRole('heading', { name: 'Anatomy: how a board becomes a map' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: refund.title })).not.toBeInTheDocument()
  })

  it('opens the how-to dialog from the settings menu', async () => {
    render(<App />)
    press(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'How to make a board' }))
    expect(await screen.findByRole('dialog', { name: 'How to make a board', hidden: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download JSON Schema', hidden: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy prompt', hidden: true })).toBeInTheDocument()
  })

  it('opens the shortcut sheet from the top bar, the settings menu, and the ? key', async () => {
    render(<App />)
    const sheet = () => screen.queryByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })
    fireEvent.click(within(document.querySelector('header')!).getByRole('button', { name: 'Keyboard shortcuts' }))
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close', hidden: true }))
    await waitFor(() => expect(sheet()).not.toBeInTheDocument())
    fireEvent.click(await screen.findByRole('button', { name: 'Keyboard shortcuts' }))
    // Close ended at the button, so the next opening starts from the settings menu.
    fireEvent.click(screen.getByRole('button', { name: 'Close', hidden: true }))
    press(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Keyboard shortcuts/ }))
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })).toBeInTheDocument()
  })

  it('opens the shortcut sheet with ? and Cmd+/, but not while a text field has the focus', async () => {
    render(<App />)
    await loadRefund()
    const field = document.createElement('input')
    field.type = 'text'
    document.body.append(field)
    field.focus()
    key('?', { shift: true }, field)
    key('/', { meta: true }, field)
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })).not.toBeInTheDocument()
    field.remove()
    key('?', { shift: true })
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })).toBeInTheDocument()
  })

  it('says Copied in a toast after the prompt is copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<App />)
    press(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'How to make a board' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy prompt', hidden: true }))
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(writeText).toHaveBeenCalled()
  })
})

describe('the command menu', () => {
  it('opens with Cmd+K, finds commands and parts, and runs one', async () => {
    render(<App />)
    await loadRefund()
    key('k', { meta: true })
    const menu = within(await screen.findByRole('dialog', { name: 'Command menu' }))
    // Parts show only once something is typed.
    expect(menu.queryByRole('option', { name: new RegExp(`^${refund.components[1]!.label}`) })).not.toBeInTheDocument()
    fireEvent.change(menu.getByRole('combobox'), { target: { value: refund.components[1]!.label } })
    fireEvent.click(await menu.findByRole('option', { name: new RegExp(`^${refund.components[1]!.label}`) }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())
    await waitFor(() => expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: refund.components[1]!.label })).toBeInTheDocument())
  })

  it('says when nothing matches', async () => {
    render(<App />)
    key('k', { meta: true })
    const menu = within(await screen.findByRole('dialog', { name: 'Command menu' }))
    fireEvent.change(menu.getByRole('combobox'), { target: { value: 'zzzz' } })
    expect(await menu.findByText('Nothing matches "zzzz".')).toBeInTheDocument()
  })

  it('switches the theme and marks the one in use', async () => {
    render(<App />)
    key('k', { meta: true })
    const menu = within(await screen.findByRole('dialog', { name: 'Command menu' }))
    fireEvent.click(menu.getByRole('option', { name: /Theme: Dark/ }))
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'))
    key('k', { meta: true })
    const again = within(await screen.findByRole('dialog', { name: 'Command menu' }))
    expect(again.getByRole('option', { name: /Theme: Dark/ })).toHaveTextContent('in use')
    fireEvent.click(again.getByRole('option', { name: /Theme: System/ }))
  })
})

describe('the sidebar', () => {
  it('hides and shows with ] and the top bar button', async () => {
    render(<App />)
    await loadRefund()
    key(']')
    expect(screen.queryByTestId('inspector')).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Show sidebar' }))
    expect(screen.getByTestId('inspector')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('anatomy:sidebar') ?? '{}')).toMatchObject({ open: true })
  })

  it('resizes from its edge with the keyboard and keeps the width', async () => {
    render(<App />)
    await loadRefund()
    const edge = screen.getByRole('separator', { name: 'Sidebar width' })
    expect(edge).toHaveAttribute('aria-valuenow', '320')
    fireEvent.keyDown(edge, { key: 'ArrowLeft' })
    expect(edge).toHaveAttribute('aria-valuenow', '336')
    fireEvent.keyDown(edge, { key: 'Home' })
    expect(edge).toHaveAttribute('aria-valuenow', '520')
    fireEvent.doubleClick(edge)
    expect(edge).toHaveAttribute('aria-valuenow', '320')
  })
})
