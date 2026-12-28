import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { SOURCE_LABEL } from './app/labels'
import type { SourceKind } from './board/schema'
import refundRaw from '../e2e/fixtures/refund-approval.board.json?raw'
import { openOnMap } from './test/openOnMap'
import { keepAsLast } from './test/keptBoard'
import { press } from './test/press'
import { mapLoaded } from './test/mapLoaded'
import { boardMenu } from './test/boardMenu'

/** The app, on the refund board that this browser kept from before. */
async function renderRefund() {
  await keepAsLast(refundRaw)
  render(<App />)
  await screen.findByTestId('inspector')
  await mapLoaded()
}

const refund = JSON.parse(refundRaw) as {
  title: string
  components: { id: string; label: string; explanation?: string; source: { kind: SourceKind } }[]
  relationships: { id: string; from: string; to: string; kind: string; label: string; source: { kind: SourceKind } }[]
  items: { kind: string }[]
}

const key = (k: string, mods: { meta?: boolean; shift?: boolean } = {}, target: Element = document.body) =>
  act(() => {
    fireEvent.keyDown(target, { key: k, metaKey: mods.meta ?? false, shiftKey: mods.shift ?? false })
  })

// Each test starts with a browser that keeps nothing.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  window.history.replaceState(null, '', '/')
  window.localStorage.clear()
})

describe('App', () => {
  it('says how to open a project and shows the examples when no board is open', async () => {
    render(<App />)
    const banner = within(document.querySelector('header')!)
    // The mark stands alone: no word beside it, and its name is said.
    expect(banner.getByRole('img', { name: 'Anatomy' })).toContainElement(screen.getByTestId('brand-mark'))
    expect(banner.queryByText('Anatomy')).not.toBeInTheDocument()
    expect(banner.queryByRole('heading')).not.toBeInTheDocument()
    const main = within(screen.getByRole('main'))
    expect(await main.findByRole('heading', { level: 1, name: 'See your project as a map.' })).toBeInTheDocument()
    // jsdom has no bridge, as the public demo has none, so the start screen says to install the command.
    expect(await main.findByTestId('start-steps')).toHaveTextContent('Install Anatomy on your computer, then run anatomy in the project folder.')
    expect(main.queryByRole('button', { name: /^Open (file|folder)$/ })).not.toBeInTheDocument()
    // Each example is one action.
    expect(main.getByRole('button', { name: /^How Claude Code works$/ })).toBeInTheDocument()
    expect(main.getByRole('button', { name: /^How Anatomy works$/ })).toBeInTheDocument()
    expect(main.getByRole('button', { name: /^How a language model works$/ })).toBeInTheDocument()
  })

  it('opens an example and shows the overview', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /^How Claude Code works$/ }))
    await screen.findByTestId('inspector')
    const panel = within(screen.getByTestId('inspector'))
    expect(panel.getByRole('heading', { name: 'How Claude Code works' })).toBeInTheDocument()
    // The first view holds what waits for the user and the walkthroughs, and no outline of the parts or scope.
    expect(panel.queryByRole('region', { name: 'Parts' })).not.toBeInTheDocument()
    expect(panel.queryByText('Covers')).not.toBeInTheDocument()
    expect(panel.queryByText('Open items')).not.toBeInTheDocument()
    expect(panel.getByRole('region', { name: 'Walkthroughs' })).toBeInTheDocument()
    // The name of the board says where it came from.
    expect(boardMenu()).toHaveAttribute('aria-description', 'From Example')
  })

  it('opens the Overview page as one window: a list of views with counts and one view beside it', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /^How Claude Code works$/ }))
    await screen.findByTestId('inspector')
    press(within(screen.getByRole('navigation', { name: 'Places' })).getByRole('button', { name: 'Overview' }))
    const page = within(await screen.findByTestId('overview'))
    const list = within(page.getByRole('navigation', { name: 'Overview' }))
    expect(list.getAllByRole('button').map((b) => b.textContent)).toEqual(['Goal', 'Walkthroughs4', 'Open items', 'References9', 'Scope'])
    expect(list.getByRole('button', { name: 'Goal' })).toHaveAttribute('aria-current', 'page')
    expect(page.getByRole('heading', { level: 1, name: 'How Claude Code works' })).toBeInTheDocument()
    expect(page.queryByText(/waiting for you/i)).not.toBeInTheDocument()
    // Only one view shows at a time.
    expect(page.queryByText(/^Revision 2/)).not.toBeInTheDocument()
    fireEvent.click(list.getByRole('button', { name: 'Scope' }))
    expect(page.getByText(/^Revision 2, not sent yet/)).toBeInTheDocument()
    expect(page.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    expect(list.getByRole('button', { name: 'Scope' })).toHaveAttribute('aria-current', 'page')
  })

  it('lists the open items under what they are about, and a name shows that part on the map', async () => {
    await renderRefund()
    press(within(screen.getByRole('navigation', { name: 'Places' })).getByRole('button', { name: 'Overview' }))
    const page = within(await screen.findByTestId('overview'))
    fireEvent.click(within(page.getByRole('navigation', { name: 'Overview' })).getByRole('button', { name: /^Open items/ }))
    const group = page.getByRole('region', { name: 'Payout ledger' })
    // Each item stands beside its kind. What an assumption is stands once, over the list, on a word that a key can reach.
    const items = within(group).getAllByRole('listitem')
    expect(items.map((i) => i.dataset.itemKind)).toEqual(['question', 'unknown'])
    expect(items.map((i) => i.firstElementChild!.textContent)).toEqual(['Question', 'Unknown'])
    expect(group.querySelector('[data-term]')).toBeNull()
    for (const kind of ['unknown', 'assumption'] as const) {
      const n = refund.items.filter((i) => i.kind === kind).length
      expect(page.getByText((_, el) => el?.tagName === 'P' && el.textContent!.includes(`${n} ${kind}`))).toBeInTheDocument()
      // Only an assumption says more than its word does.
      expect(page.queryAllByText(n === 1 ? kind : `${kind}s`).filter((el) => el.hasAttribute('data-term'))).toHaveLength(kind === 'assumption' ? 1 : 0)
    }
    fireEvent.click(within(group).getByRole('button', { name: 'Payout ledger' }))
    await waitFor(() => expect(screen.queryByTestId('overview')).not.toBeInTheDocument())
    expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: 'Payout ledger' })).toBeInTheDocument()
  })

  it('says the counts of a part in the panel, and a count takes the reader to its place on the Overview', async () => {
    await renderRefund()
    await openOnMap('Payout ledger')
    const panel = within(screen.getByTestId('inspector'))
    expect(panel.getByRole('button', { name: '2 open items' })).toBeInTheDocument()
    fireEvent.click(panel.getByRole('button', { name: '1 reference' }))
    const page = within(await screen.findByTestId('overview'))
    expect(page.getByRole('heading', { level: 2, name: 'References' })).toBeInTheDocument()
    await waitFor(() => expect(page.getAllByRole('button', { name: 'Payout ledger' })[0]).toHaveFocus())
  })

  it('shows a part with its explanation and source label', async () => {
    await renderRefund()
    const part = refund.components.find((c) => c.explanation && c.source.kind !== 'agent-explanation')!
    await openOnMap(part.label)
    // The sidebar is shut on the Overview, so this panel is the one that opens with the part.
    const panel = screen.getByTestId('inspector')
    expect(within(panel).getByRole('heading', { name: part.label })).toBeInTheDocument()
    expect(within(panel).getByText(SOURCE_LABEL[part.source.kind])).toBeInTheDocument()
    expect(within(panel).getByText('Explanation')).toBeInTheDocument()
    expect(within(panel).getByRole('region', { name: 'Connections' })).toBeInTheDocument()
  })

  it('shows the source of a part even when it is the agent explanation', async () => {
    await renderRefund()
    const part = refund.components.find((c) => c.source.kind === 'agent-explanation')!
    await openOnMap(part.label)
    // The sidebar is shut on the Overview, so this panel is the one that opens with the part.
    const panel = screen.getByTestId('inspector')
    expect(within(panel).getByRole('heading', { name: part.label })).toBeInTheDocument()
    const source = panel.querySelector('[data-source="agent-explanation"]')!
    expect(source).toHaveTextContent(SOURCE_LABEL['agent-explanation'])
    expect(source.querySelector('svg')).not.toBeNull()
  })

  it.each(['agent-explanation', 'agent-proposal'] as const)('shows the Source row of a connection whose source is %s', async (kind) => {
    await renderRefund()
    const rel = refund.relationships.find((r) => r.source.kind === kind)!
    const panel = screen.getByTestId('inspector')
    await openOnMap(rel.label)
    expect(within(panel).getByRole('heading', { name: rel.label })).toBeInTheDocument()
    expect(within(panel).getByText('Source').closest('div')).toHaveTextContent(SOURCE_LABEL[kind])
  })

  it('shows a connection in plain words', async () => {
    await renderRefund()
    const rel = refund.relationships.find((r) => r.kind === 'sends-data-to')!
    const panel = screen.getByTestId('inspector')
    await openOnMap(rel.label)
    expect(within(panel).getByRole('heading', { name: rel.label })).toBeInTheDocument()
    expect(within(panel).getByText('Kind').closest('div')).toHaveTextContent('Sends data to')
  })

  it('returns to the overview when Escape is pressed', async () => {
    await renderRefund()
    const first = refund.components[0]!
    await openOnMap(first.label)
    // The sidebar is shut on the Overview, so this panel is the one that opens with the part.
    const panel = screen.getByTestId('inspector')
    expect(within(panel).getByRole('heading', { name: first.label })).toBeInTheDocument()
    key('Escape', {}, panel)
    expect(within(panel).getByRole('heading', { name: refund.title })).toBeInTheDocument()
  })

  it('opens what the page can open from the folder crumb, and Escape closes it', async () => {
    await renderRefund()
    const header = within(screen.getByRole('banner'))
    // Export, Open, and the help icon left the top bar.
    expect(header.queryByRole('button', { name: /Export/ })).not.toBeInTheDocument()
    expect(header.queryByRole('button', { name: 'How to make a board' })).not.toBeInTheDocument()
    const trigger = boardMenu()
    press(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const panel = within(await screen.findByRole('dialog', { name: 'Open' }))
    expect(panel.getByRole('button', { name: /^How Anatomy works$/ })).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: /^Open (file|folder)$/ })).not.toBeInTheDocument()
    fireEvent.keyDown(panel.getByRole('button', { name: /^How Anatomy works$/ }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Open' })).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
    // Escape in the popover must not clear what the sidebar shows.
    expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: refund.title })).toBeInTheDocument()
  })

  it('opens another example from the Open popover', async () => {
    await renderRefund()
    press(boardMenu())
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Open' })).getByRole('button', { name: /^How Anatomy works$/ }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Open' })).not.toBeInTheDocument())
    // The example loads on demand, so the board changes a moment after the popover closes.
    expect(await within(screen.getByTestId('inspector')).findByRole('heading', { name: 'How Anatomy works' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: refund.title })).not.toBeInTheDocument()
  })

  it('opens the how-to dialog from the Help menu', async () => {
    render(<App />)
    press(screen.getByRole('button', { name: 'Help' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'How to make a board' }))
    expect(await screen.findByRole('dialog', { name: 'How to make a board', hidden: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download the schema', hidden: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy prompt', hidden: true })).toBeInTheDocument()
  })

  it('opens the shortcut sheet from the Help menu, again after Close, and from the ? key', async () => {
    render(<App />)
    const sheet = () => screen.queryByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })
    expect(within(document.querySelector('header')!).queryByRole('button', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument()
    press(screen.getByRole('button', { name: 'Help' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Keyboard shortcuts/ }))
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close', hidden: true }))
    await waitFor(() => expect(sheet()).not.toBeInTheDocument())
    press(screen.getByRole('button', { name: 'Help' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Keyboard shortcuts/ }))
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })).toBeInTheDocument()
  })

  it('opens the shortcut sheet with ? and Cmd+/, but not while a text field has the focus', async () => {
    await renderRefund()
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

  it('says Copied beside the button after the prompt is copied, with no toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<App />)
    press(screen.getByRole('button', { name: 'Help' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'How to make a board' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy prompt', hidden: true }))
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(writeText).toHaveBeenCalled()
    expect(document.querySelector('[data-sonner-toast]')).toBeNull()
  })
})

describe('the command menu', () => {
  it('opens with Cmd+K, finds commands and parts, and runs one', async () => {
    await renderRefund()
    key('k', { meta: true })
    const menu = within(await screen.findByRole('dialog', { name: 'Command menu' }))
    // Parts show only once something is typed.
    expect(menu.queryByRole('option', { name: new RegExp(`^${refund.components[1]!.label}`) })).not.toBeInTheDocument()
    fireEvent.change(menu.getByRole('combobox'), { target: { value: refund.components[1]!.label } })
    fireEvent.click(await menu.findByRole('option', { name: new RegExp(`^${refund.components[1]!.label}`) }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())
    await waitFor(() => expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: refund.components[1]!.label })).toBeInTheDocument())
  })

  it('lists the examples only once they are typed for', async () => {
    await renderRefund()
    key('k', { meta: true })
    const menu = within(await screen.findByRole('dialog', { name: 'Command menu' }))
    expect(menu.queryByRole('option', { name: /^Example: / })).not.toBeInTheDocument()
    fireEvent.change(menu.getByRole('combobox'), { target: { value: 'example' } })
    expect((await menu.findAllByRole('option', { name: /^Example: / })).length).toBeGreaterThan(0)
  })

  it('says when nothing matches', async () => {
    render(<App />)
    key('k', { meta: true })
    const menu = within(await screen.findByRole('dialog', { name: 'Command menu' }))
    fireEvent.change(menu.getByRole('combobox'), { target: { value: 'zzzz' } })
    expect(await menu.findByText('No match.')).toBeInTheDocument()
  })
})

describe('the sidebar', () => {
  it('hides and shows with ] and the top bar button', async () => {
    await renderRefund()
    key(']')
    expect(screen.queryByTestId('inspector')).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Show sidebar' }))
    expect(screen.getByTestId('inspector')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('anatomy:sidebar') ?? '{}')).toMatchObject({ open: true })
  })

  it('resizes from its edge with the keyboard and keeps the width', async () => {
    await renderRefund()
    const edge = screen.getByRole('separator', { name: 'Sidebar width' })
    // The window of jsdom is 1024 wide, a drawer, which keeps 320 until the user sets a width.
    expect(edge).toHaveAttribute('aria-valuenow', '320')
    fireEvent.keyDown(edge, { key: 'ArrowLeft' })
    expect(edge).toHaveAttribute('aria-valuenow', '336')
    fireEvent.keyDown(edge, { key: 'Home' })
    // The most that leaves the map 440px.
    expect(edge).toHaveAttribute('aria-valuenow', '584')
    fireEvent.doubleClick(edge)
    expect(edge).toHaveAttribute('aria-valuenow', '320')
    expect(JSON.parse(localStorage.getItem('anatomy:sidebar') ?? '{}').width).toBeUndefined()
  })
})
