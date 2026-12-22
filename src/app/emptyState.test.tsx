import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { press } from '../test/press'
import { AGENT_PROMPT } from './agentPrompts'
import { parseBoard } from '../board/validate'
import { bundleGroups } from '../canvas/bundles'
import { EXAMPLE_OUTLINES } from './exampleOutlines.generated'
import { EXAMPLES } from './examples'
import { unpackOutline } from './outline'
import { mapLoaded } from '../test/mapLoaded'

interface OutlineRect {
  x: number
  y: number
  w: number
  h: number
}

interface ExpectedOutline {
  width: number
  height: number
  groups: readonly OutlineRect[]
  cards: readonly OutlineRect[]
  lines: readonly string[]
  parts: number
  connections: number
  walkthroughs: number
}

const root = process.cwd()
const outlineOf = (example: { fileName: string }) => unpackOutline(EXAMPLE_OUTLINES[example.fileName]) as ExpectedOutline | undefined
const boards = import.meta.glob('../examples/*.board.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const parsed = (text: string) => {
  const result = parseBoard(text)
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
  return result.board
}
const byFile = new Map(Object.entries(boards).map(([path, text]) => [path.split('/').pop()!, parsed(text)]))

describe('example outlines', () => {
  it('ships a generator script and a generated outline module that stays in sync with the example boards', () => {
    const script = join(root, 'scripts/generate-outlines.ts')
    const generated = join(root, 'src/app/exampleOutlines.generated.ts')
    expect(existsSync(script), 'scripts/generate-outlines.ts exists').toBe(true)
    expect(existsSync(generated), 'src/app/exampleOutlines.generated.ts exists').toBe(true)

    const fresh = execFileSync(process.execPath, [script, '--stdout'], { cwd: root, encoding: 'utf8' })
    const onDisk = readFileSync(generated, 'utf8')
    expect(onDisk).toBe(fresh)
  })

  it.each(EXAMPLES.map((e) => [e.id, e] as const))('%s has a precomputed outline matching its real board', (_id, example) => {
    const board = byFile.get(example.fileName)
    expect(board).toBeDefined()
    const outline = outlineOf(example)
    expect(outline, `${example.id} has an outline`).toBeDefined()
    expect(outline!.width).toBeGreaterThan(0)
    expect(outline!.height).toBeGreaterThan(0)
    expect(outline!.parts).toBe(board!.components.length)
    expect(outline!.connections).toBe(board!.relationships.length)
    expect(outline!.walkthroughs).toBe(board!.scenarios.length)
    expect(outline!.cards).toHaveLength(board!.components.length)
    // One line for each two groups that are joined, as in the far view of the map.
    expect(outline!.lines).toHaveLength(bundleGroups(board!).length)
    expect(outline!.groups).toHaveLength(board!.groups.length)
    for (const card of outline!.cards) {
      expect(card.x).toBeGreaterThanOrEqual(0)
      expect(card.y).toBeGreaterThanOrEqual(0)
      expect(card.x + card.w).toBeLessThanOrEqual(outline!.width)
      expect(card.y + card.h).toBeLessThanOrEqual(outline!.height)
    }
    for (const line of outline!.lines) {
      expect(line.startsWith('M')).toBe(true)
    }
  })
})

const HEADLINE = 'See your project as a map.'

/** The app on its start page with no map, which draws once the saved boards and recent folders have been read. */
async function startPage() {
  render(<App />)
  await screen.findByRole('heading', { level: 1, name: HEADLINE })
  return within(screen.getByRole('main'))
}

describe('the empty screen', () => {
  it('draws a live SVG map preview for every example matching its outline', async () => {
    const main = await startPage()
    for (const example of EXAMPLES) {
      const outline = outlineOf(example)
      expect(outline, `${example.id} has an outline`).toBeDefined()
      const preview = main.getByTestId(`example-preview-${example.id}`)
      // The outlines load on a script of their own, right after the screen first paints.
      await waitFor(() => expect(preview.querySelector('svg'), `${example.id} renders an SVG preview`).not.toBeNull())
      const svg = preview.querySelector('svg')
      // A map is a few nodes: a rect for each group, one path for the lines between the groups, one for all cards, and one for the bars of the names.
      const subpaths = (selector: string) => (svg!.querySelector(selector)?.getAttribute('d') ?? '').split('M').length - 1
      expect(subpaths('[data-outline-cards]')).toBe(outline!.cards.length)
      expect(subpaths('[data-outline-lines]')).toBe(outline!.lines.length)
      expect(svg!.querySelectorAll('[data-outline-group]')).toHaveLength(outline!.groups.length)
      expect(svg!.querySelectorAll('path')).toHaveLength(2 + (svg!.querySelector('[data-outline-bars]') ? 1 : 0))
      expect(svg!.children.length).toBeLessThanOrEqual(outline!.groups.length + 3)
    }
  })

  it('shows three short steps explaining how it works with your own agent', async () => {
    const main = await startPage()
    // The steps load on a script of their own, with the pictures of the examples.
    const steps = await main.findByTestId('start-steps')
    const items = within(steps).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    for (const item of items) {
      expect(item.textContent?.trim().length ?? 0).toBeGreaterThan(10)
    }
  })
})

describe('the start steps', () => {
  it('teaches running anatomy, then Copy prompt, then the agent', async () => {
    const main = await startPage()
    const steps = within(await main.findByTestId('start-steps'))
      .getAllByRole('listitem')
      .map((item) => item.textContent?.replace(/^\d+/, '').trim() ?? '')
    expect(steps).toHaveLength(3)
    expect(steps[0]).toMatch(/run anatomy/i)
    expect(steps[0]).toMatch(/in the project folder/i)
    expect(steps[1]).toMatch(/copy the prompt/i)
    expect(steps[1]).toMatch(/click copy prompt/i)
    expect(steps[1]).toContain('.anatomy/')
    expect(steps[2]).toMatch(/give it to your agent/i)
    expect(steps[2]).toContain('.anatomy/board.json')
  })

  it('names each example card by its title and describes it separately', async () => {
    const main = await startPage()
    for (const example of EXAMPLES) {
      const card = main.getByRole('button', { name: example.title })
      expect(card).toHaveAccessibleName(example.title)
      expect(card).toHaveAccessibleDescription(new RegExp(example.description.slice(0, 20)))
      expect(card.querySelector('div')).toBeNull()
    }
  })
})

const walksOf = (example: { fileName: string }) => byFile.get(example.fileName)!.scenarios
const playName = (example: { title: string }) => `Play the first walkthrough of ${example.title}`

describe('the start screen words', () => {
  it('says project folder in its steps, and its lead and steps never say repository', async () => {
    const main = await startPage()
    const steps = await main.findByTestId('start-steps')
    // The examples describe their own subjects, so their text is left out: the lead and the steps never say it.
    expect(main.getByRole('heading', { level: 1 }).parentElement?.textContent).not.toMatch(/repositor/i)
    expect(steps.textContent).toMatch(/project folder/i)
    expect(steps.textContent).not.toMatch(/repositor/i)
  })
})

describe('the examples', () => {
  const first = EXAMPLES[0]!
  const firstWalk = walksOf(first)[0]!

  it('offers to play the first walkthrough of every example that has one, each under its own name', async () => {
    const main = await startPage()
    const offers = main.getAllByRole('button', { name: /^Play the first walkthrough of / })
    expect(offers).toHaveLength(3)
    expect(EXAMPLES.every((example) => walksOf(example).length > 0)).toBe(true)
    expect(offers.map((offer) => offer.getAttribute('aria-label'))).toEqual(EXAMPLES.map(playName))
    for (const example of EXAMPLES) {
      // It sits in its own example's card, beside the button that opens it.
      const card = main.getByRole('button', { name: example.title })
      const offer = main.getByRole('button', { name: playName(example) })
      expect(offer.closest('li')).toBe(card.closest('li'))
      // Never a button inside a button.
      expect(card.contains(offer)).toBe(false)
    }
  })

  it('says Play on screen, beside the counts it plays, and names the example for a screen reader', async () => {
    const main = await startPage()
    for (const example of EXAMPLES) {
      expect(main.getByRole('button', { name: playName(example) })).toHaveTextContent(/^Play$/)
    }
  })

  it('plays nothing when the example could not load, so opening it later opens it still', async () => {
    const load = vi.spyOn(first, 'load').mockRejectedValueOnce(new Error('gone'))
    try {
      const main = await startPage()
      fireEvent.click(main.getByRole('button', { name: playName(first) }))
      expect(await screen.findByText('Could not load that example.')).toBeInTheDocument()
      fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: first.title }))
      await screen.findByTestId('inspector')
      await mapLoaded()
      expect(screen.queryByRole('region', { name: /^Walkthrough:/ })).not.toBeInTheDocument()
    } finally {
      load.mockRestore()
    }
  })

  it('plays nothing when the card is opened after Play, before the example has loaded', async () => {
    const main = await startPage()
    fireEvent.click(main.getByRole('button', { name: playName(first) }))
    fireEvent.click(main.getByRole('button', { name: first.title }))
    await screen.findByTestId('inspector')
    await mapLoaded()
    expect(screen.queryByRole('region', { name: /^Walkthrough:/ })).not.toBeInTheDocument()
  })

  it('opens the example and plays its first walkthrough from step 1, with focus on Next', async () => {
    const main = await startPage()
    fireEvent.click(main.getByRole('button', { name: playName(first) }))
    const bar = await screen.findByRole('region', { name: `Walkthrough: ${firstWalk.title}` })
    expect(within(bar).getByText(`Step 1 of ${firstWalk.steps.length}`)).toBeInTheDocument()
    await waitFor(() => expect(within(bar).getByRole('button', { name: 'Next' })).toHaveFocus())
  })

  it.each(EXAMPLES.map((example) => [example.title, example] as const))('opens %s and plays its own first walkthrough', async (_, example) => {
    const main = await startPage()
    fireEvent.click(main.getByRole('button', { name: playName(example) }))
    const walk = walksOf(example)[0]!
    const bar = await screen.findByRole('region', { name: `Walkthrough: ${walk.title}` })
    expect(within(bar).getByText(`Step 1 of ${walk.steps.length}`)).toBeInTheDocument()
  })
})

describe('How to make a board matches the start screen', () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    })
  })
  afterEach(() => {
    document.querySelector('meta[name="anatomy-bridge"]')?.remove()
  })

  /** `bridge`: the page came from the local server, which writes its token into the page. The hosted copy has none. */
  async function dialogSteps(bridge = false) {
    render(<App />)
    if (bridge) {
      const meta = document.createElement('meta')
      meta.name = 'anatomy-bridge'
      meta.content = 'a'.repeat(64)
      document.head.append(meta)
    }
    press(screen.getByRole('button', { name: 'Help' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'How to make a board' }))
    const dialog = await screen.findByRole('dialog', { name: 'How to make a board', hidden: true })
    return {
      dialog,
      steps: within(dialog)
        .getAllByRole('listitem', { hidden: true })
        .map((li) => li.textContent?.trim() ?? ''),
    }
  }

  it('on a page of the local server, ends with the command that opens the map', async () => {
    const { dialog, steps } = await dialogSteps(true)
    expect(steps).toHaveLength(3)
    expect(steps[2]).toContain('.anatomy/board.json')
    expect(steps[2]).toContain('Run anatomy there to open the map.')
    expect(steps.join(' ')).not.toMatch(/install/i)
    expect(within(dialog).getByRole('textbox', { name: 'Prompt for your agent', hidden: true })).toHaveValue(AGENT_PROMPT)
  })

  it('on the hosted copy, says to install Anatomy first, as the start screen does', async () => {
    const { steps } = await dialogSteps()
    expect(steps[2]).toContain('Install Anatomy on your computer, then run anatomy there to open the map.')
  })
})

describe('the start screen of a page of the local server', () => {
  const serve = () => {
    const meta = document.createElement('meta')
    meta.name = 'anatomy-bridge'
    meta.content = 'a'.repeat(64)
    document.head.append(meta)
  }
  afterEach(() => {
    document.querySelector('meta[name="anatomy-bridge"]')?.remove()
  })

  it('copies the command that opens a project here, in the first step', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    serve()
    const main = await startPage()
    const steps = await main.findByTestId('start-steps')
    const run = within(steps).getAllByRole('listitem')[0]!
    expect(run.textContent).not.toMatch(/install/i)
    expect(main.getAllByRole('button', { name: 'Copy command' })).toEqual([within(run).getByRole('button', { name: 'Copy command' })])
    fireEvent.click(within(run).getByRole('button', { name: 'Copy command' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('anatomy'))
  })

  it('offers no command to copy on the hosted copy, which says to install Anatomy', async () => {
    const main = await startPage()
    const steps = await main.findByTestId('start-steps')
    expect(within(steps).getAllByRole('listitem')[0]!.textContent).toContain('Install Anatomy on your computer, then run anatomy in the project folder.')
    expect(main.queryByRole('button', { name: 'Copy command' })).not.toBeInTheDocument()
  })
})
