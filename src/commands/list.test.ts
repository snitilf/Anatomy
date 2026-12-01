import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { bundleSelection, initialState } from '../app/state'
import { createUi } from '../app/ui'
import type { WorkspaceApi } from '../app/workspaceContext'
import { parseBoard } from '../board/validate'
import { addNote } from '../layer/edits'
import { emptyLayer, type Layer } from '../layer/model'
import { refundBoard } from '../layer/testBoards'
import { StorageError } from '../workspace/db'
import { overviewMemory, showPair } from '../overview/memory'
import { editsText, matches } from './keys'
import { commandById, COMMANDS, isEnabled, isListed } from './list'
import type { CommandContext } from './types'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }) }))

const realMatchMedia = window.matchMedia
const parsed = parseBoard(refundRaw)
if (!parsed.ok) throw new Error('refund fixture failed to parse')
const board = parsed.board

function setPhone(phone: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: query === '(max-width: 760px)' && phone,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent() {
        return false
      },
    }) as MediaQueryList
}

function setMid(on: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: on && query === '(760px < width < 1100px)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
}

function makeContext(
  overrides: {
    hasBoard?: boolean
    view?: 'map' | 'overview'
    selectedPart?: string
    layer?: Layer
    tab?: 'details' | 'review'
    workspace?: Partial<WorkspaceApi>
  } = {},
): {
  ctx: CommandContext
  dispatch: ReturnType<typeof vi.fn>
} {
  const uiApi = createUi()
  if (overrides.view) uiApi.setViewState(overrides.view)
  if (overrides.tab) uiApi.setTab(overrides.tab)
  const dispatch = vi.fn()
  const state = overrides.hasBoard
    ? {
        ...initialState,
        board,
        ...(overrides.layer ? { layer: overrides.layer } : {}),
        ...(overrides.selectedPart ? { selection: { type: 'component' as const, id: overrides.selectedPart } } : {}),
      }
    : initialState
  const ctx: CommandContext = {
    state,
    ui: uiApi.store.getState(),
    dispatch,
    uiApi,
    workspace: { canOpenFolder: true, save: { kind: 'none' }, unavailable: undefined, ...overrides.workspace } as WorkspaceApi,
    shell: {
      openFile: vi.fn(),
      toBoard: vi.fn(),
      closeWalkthrough: vi.fn(),
      playWalkthrough: vi.fn(),
      playFirstWalkthroughOf: vi.fn(),
      copyPrompt: vi.fn(),
      keepFocus: vi.fn(),
    },
    camera: undefined,
  }
  return { ctx, dispatch }
}

afterEach(() => {
  window.matchMedia = realMatchMedia
})

describe('Start screen command', () => {
  it('is listed only while a board is open and dispatches closed', () => {
    const start = COMMANDS.find((c) => c.label === 'Start screen')
    expect(start).toBeDefined()

    const empty = makeContext({ hasBoard: false })
    expect(isListed(start!, empty.ctx)).toBe(false)

    const open = makeContext({ hasBoard: true })
    expect(isListed(start!, open.ctx)).toBe(true)

    start!.run(open.ctx)
    expect(open.dispatch).toHaveBeenCalledWith({ type: 'closed' })
  })
})

describe('Save as SVG command', () => {
  it('sits in the Board group next to Download a copy and is listed only while a board is open', () => {
    const save = COMMANDS.find((c) => c.label === 'Save as SVG')
    expect(save).toBeDefined()
    expect(save!.group).toBe('Board')
    expect(isListed(save!, makeContext({ hasBoard: false }).ctx)).toBe(false)
    expect(isListed(save!, makeContext({ hasBoard: true }).ctx)).toBe(true)
  })
})

describe('phone View commands', () => {
  it('omits View commands that do nothing on a phone while keeping the ones that work', () => {
    setPhone(true)
    const map = makeContext({ hasBoard: true, view: 'map', selectedPart: board.components[0]!.id }).ctx

    for (const id of ['sidebar.toggle', 'zoom.in', 'zoom.out', 'zoom.reset', 'linekey']) {
      expect(isListed(commandById(id), map), `${id} should be hidden on phone`).toBe(false)
    }
    expect(isListed(commandById('zoom.fit'), map)).toBe(true)
    expect(isListed(commandById('zoom.selection'), map)).toBe(true)

    const overview = makeContext({ hasBoard: true, view: 'overview' }).ctx
    expect(isListed(commandById('overview.filter'), overview)).toBe(true)
  })

  it('lists all View commands on a desktop screen', () => {
    setPhone(false)
    const map = makeContext({ hasBoard: true, view: 'map' }).ctx

    for (const id of ['sidebar.toggle', 'zoom.in', 'zoom.out', 'zoom.reset', 'zoom.fit', 'linekey']) {
      expect(isListed(commandById(id), map), `${id} should be listed on desktop`).toBe(true)
    }
  })
})

describe('unified command naming', () => {
  it('unifies navigation command naming across Board and Overview in the Go to group', () => {
    expect(commandById('goto.board').label).toBe('Clear selection')
    expect(commandById('goto.board').group).toBe('Selection')
    expect(commandById('view.overview').label).toBe('Go to Overview')
    expect(commandById('view.map').label).toBe('Go to Map')
    expect(commandById('goto.review').label).toBe('Go to Review')
  })
})

describe('review step commands', () => {
  /** A layer with one answered question and one kept answer. */
  function layer(): Layer {
    const source = refundBoard()
    const answered = addNote(
      emptyLayer(source.id),
      source,
      { kind: 'question', text: 'Why?', target: { type: 'board' } },
      new Date('2026-01-01T00:00:00.000Z'),
      'note-aaaaaa',
    )
    const kept = addNote(answered, source, { kind: 'question', text: 'Again?', target: { type: 'board' } }, new Date('2026-01-01T00:00:00.000Z'), 'note-bbbbbb')
    const response = { respondsTo: 'feedback-aaaaaa', status: 'answered' as const, text: 'Because.', changed: [] }
    return {
      ...kept,
      answers: [
        { id: 'note-aaaaaa', response },
        { id: 'note-bbbbbb', response },
      ],
      kept: ['note-bbbbbb'],
    }
  }

  it('step with J and K only while the Review tab is in front and an answer waits', () => {
    const on = makeContext({ hasBoard: true, layer: layer(), tab: 'review' })
    expect(isListed(commandById('review.next'), on.ctx)).toBe(true)
    expect(isListed(commandById('review.previous'), on.ctx)).toBe(true)
    expect(commandById('review.next').keys).toEqual(['J'])
    expect(commandById('review.previous').keys).toEqual(['K'])

    const details = makeContext({ hasBoard: true, layer: layer(), tab: 'details' })
    expect(isListed(commandById('review.next'), details.ctx)).toBe(false)

    const nothingLeft = makeContext({ hasBoard: true, tab: 'review' })
    expect(isListed(commandById('review.next'), nothingLeft.ctx)).toBe(false)
  })

  it('does nothing when the Review tab holds no card for the step', () => {
    const off = makeContext({ hasBoard: true, layer: layer(), tab: 'review' })
    // No card is mounted in this test, so the step finds no row and changes nothing.
    commandById('review.next').run(off.ctx)
    expect(off.dispatch).not.toHaveBeenCalled()
  })

  it('opens the Answers group when the user had closed it, so the step has a card to land on', () => {
    const closed = makeContext({ hasBoard: true, layer: layer(), tab: 'review' })
    closed.ctx.uiApi.setGroup('answers', false)
    closed.ctx.ui = closed.ctx.uiApi.store.getState()
    commandById('review.previous').run(closed.ctx)
    expect(closed.ctx.uiApi.store.getState().groups.answers).toBe(true)
  })
})

describe('Escape', () => {
  /** The command that Escape runs now: the first enabled one in list order. */
  const escapeRuns = (ctx: CommandContext) => COMMANDS.find((c) => c.keys?.includes('Escape') && isEnabled(c, ctx))?.id

  it('closes the drawer at mid width, before it clears the selection', () => {
    setMid(true)
    const { ctx, dispatch } = makeContext({ hasBoard: true, view: 'map', selectedPart: board.components[0]!.id })
    expect(escapeRuns(ctx)).toBe('goto.board')
    ctx.uiApi.setSidebarOpen(true)
    const open = { ...ctx, ui: ctx.uiApi.store.getState() }
    expect(escapeRuns(open)).toBe('sidebar.close')
    commandById('sidebar.close').run(open)
    expect(ctx.uiApi.store.getState().drawer).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
    expect(escapeRuns({ ...ctx, ui: ctx.uiApi.store.getState() })).toBe('goto.board')
  })

  it('closes the drawer over the Overview too', () => {
    setMid(true)
    const { ctx } = makeContext({ hasBoard: true, view: 'overview' })
    ctx.uiApi.setSidebarOpen(true)
    const open = { ...ctx, ui: ctx.uiApi.store.getState() }
    expect(escapeRuns(open)).toBe('sidebar.close')
    commandById('sidebar.close').run(open)
    expect(ctx.uiApi.store.getState().drawer).toBe(false)
  })

  it('leaves a drawing tool first', () => {
    setMid(true)
    const { ctx } = makeContext({ hasBoard: true, view: 'map', selectedPart: board.components[0]!.id })
    ctx.uiApi.setSidebarOpen(true)
    ctx.uiApi.setTool('pen')
    expect(escapeRuns({ ...ctx, ui: ctx.uiApi.store.getState() })).toBe('tool.cancel')
  })

  it('clears the selection at wide width, as before', () => {
    setMid(false)
    const { ctx } = makeContext({ hasBoard: true, view: 'map', selectedPart: board.components[0]!.id })
    expect(commandById('sidebar.close').enabled?.(ctx)).toBe(false)
    expect(escapeRuns(ctx)).toBe('goto.board')
  })
})

describe('Keyboard shortcuts command', () => {
  const event = (key: string, mods: { meta?: boolean; shift?: boolean } = {}) => ({
    key,
    code: '',
    metaKey: mods.meta ?? false,
    ctrlKey: false,
    shiftKey: mods.shift ?? false,
    altKey: false,
  })

  it('answers ? and Cmd+/, with or without a board, and opens the sheet', () => {
    const command = commandById('shortcuts')
    expect(command.keys).toEqual(['?', 'Mod+/'])
    expect(command.keys?.some((k) => matches(k, event('?', { shift: true })))).toBe(true)
    expect(command.keys?.some((k) => matches(k, event('/', { meta: true })))).toBe(true)
    // The slash alone is the Overview filter, and Cmd+? is nothing.
    expect(command.keys?.some((k) => matches(k, event('/')))).toBe(false)
    for (const hasBoard of [false, true]) {
      const { ctx } = makeContext({ hasBoard })
      expect(isEnabled(command, ctx)).toBe(true)
      command.run(ctx)
      expect(ctx.uiApi.store.getState().shortcutsOpen).toBe(true)
    }
  })

  it('is in the Help group, listed in the command menu, and does not ask to work in a text field', () => {
    const command = commandById('shortcuts')
    expect(command.group).toBe('Help')
    expect(command.label).toBe('Keyboard shortcuts')
    expect(command.unlisted).toBeUndefined()
    expect(command.inFields).toBeUndefined()
    // A text field keeps its keys, so ? types a question mark there.
    const field = document.createElement('input')
    field.type = 'text'
    expect(editsText(field)).toBe(true)
  })
})

describe('Cmd+X and the Delete that explains itself', () => {
  const at = { x: 0, y: 0, w: 10, h: 10 }
  const marks = [
    { id: 'm1', kind: 'rect', createdAt: '2026-01-01T00:00:00.000Z', ...at },
    { id: 'm2', kind: 'ellipse', createdAt: '2026-01-01T00:00:00.000Z', ...at },
    { id: 'm3', kind: 'stroke', createdAt: '2026-01-01T00:00:00.000Z', points: [{ x: 0, y: 0 }] },
    { id: 'm4', kind: 'text', createdAt: '2026-01-01T00:00:00.000Z', text: 'a', ...at },
    { id: 'm5', kind: 'sticky', createdAt: '2026-01-01T00:00:00.000Z', text: 'a', ...at },
    {
      id: 'm6',
      kind: 'arrow',
      createdAt: '2026-01-01T00:00:00.000Z',
      from: { type: 'point', x: 0, y: 0 },
      to: { type: 'point', x: 5, y: 5 },
    },
  ] as unknown as Layer['marks']
  const withSelection = (selection: NonNullable<CommandContext['state']['selection']>) => {
    const { ctx, dispatch } = makeContext({ hasBoard: true, view: 'map', layer: { ...emptyLayer(board.id), marks } })
    return { ctx: { ...ctx, state: { ...ctx.state, selection } }, dispatch }
  }
  const press = (key: string, meta: boolean) => (k: string) => matches(k, { key, code: '', metaKey: meta, ctrlKey: false, shiftKey: false, altKey: false })
  const lastAction = () => {
    const options = vi.mocked(toast).mock.calls.at(-1)?.[1]
    return options?.action as { label: string; onClick: () => void }
  }

  afterEach(() => vi.mocked(toast).mockClear())

  it('answers Cmd+X as well as Backspace and Delete', () => {
    const command = commandById('selection.delete')
    expect(command.keys).toEqual(['Backspace', 'Delete', 'Mod+X'])
    expect(command.keys?.some(press('x', true))).toBe(true)
    expect(command.keys?.some(press('x', false))).toBe(false)
  })

  it('deletes a link, a mark and a new part with Cmd+X, and the toast offers Undo', () => {
    const command = commandById('selection.delete')
    const cases = [
      [{ type: 'link', id: 'l1' }, { type: 'linkDeleted', id: 'l1' }, 'Link deleted'],
      [{ type: 'mark', id: 'm1' }, { type: 'markDeleted', id: 'm1' }, 'Rectangle deleted'],
      [{ type: 'mark', id: 'm2' }, { type: 'markDeleted', id: 'm2' }, 'Ellipse deleted'],
      [{ type: 'mark', id: 'm3' }, { type: 'markDeleted', id: 'm3' }, 'Drawing deleted'],
      [{ type: 'mark', id: 'm4' }, { type: 'markDeleted', id: 'm4' }, 'Text deleted'],
      [{ type: 'mark', id: 'm5' }, { type: 'markDeleted', id: 'm5' }, 'Sticky note deleted'],
      [{ type: 'mark', id: 'm6' }, { type: 'markDeleted', id: 'm6' }, 'Arrow deleted'],
      [{ type: 'proposal', id: 'p1' }, { type: 'proposalDeleted', id: 'p1' }, 'Part deleted'],
    ] as const
    for (const [selection, action, message] of cases) {
      const { ctx, dispatch } = withSelection(selection)
      expect(isEnabled(command, ctx)).toBe(true)
      expect(isEnabled(commandById('selection.cannotDelete'), ctx)).toBe(false)
      command.run(ctx)
      expect(dispatch).toHaveBeenCalledWith(action)
      expect(toast).toHaveBeenLastCalledWith(message, expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }))
    }
  })

  it('does not take Cmd+X in a text field', () => {
    expect(commandById('selection.delete').inFields).toBeUndefined()
    expect(commandById('selection.cannotDelete').inFields).toBeUndefined()
    const field = document.createElement('input')
    field.type = 'text'
    expect(editsText(field)).toBe(true)
  })

  it('explains once why a part or a connection of the agent stays, and changes nothing', () => {
    const explain = commandById('selection.cannotDelete')
    const cases = [
      [{ type: 'component', id: board.components[0]!.id }, 'Your agent made this part. Add a note to ask for a change.'],
      [{ type: 'relationship', id: 'r1' }, 'Your agent made this connection. Add a note to ask for a change.'],
    ] as const
    for (const [selection, message] of cases) {
      const { ctx, dispatch } = withSelection(selection)
      expect(isEnabled(explain, ctx)).toBe(true)
      expect(isEnabled(commandById('selection.delete'), ctx)).toBe(false)
      explain.run(ctx)
      expect(toast).toHaveBeenLastCalledWith(
        message,
        expect.objectContaining({ id: 'cannot-delete', action: expect.objectContaining({ label: 'Add a note' }) }),
      )
      expect(dispatch).not.toHaveBeenCalled()
    }
    expect(toast).toHaveBeenCalledTimes(2)
  })

  it('on a bundle points to a line and offers no action, because a bundle has no note field', () => {
    const { ctx, dispatch } = withSelection({ type: 'bundle', id: 'a|b', a: 'a', b: 'b' })
    expect(isEnabled(commandById('selection.cannotDelete'), ctx)).toBe(true)
    commandById('selection.cannotDelete').run(ctx)
    expect(toast).toHaveBeenLastCalledWith('Your agent made these connections. Select one to add a note.', { id: 'cannot-delete' })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('stays quiet with nothing selected and on the Overview, and out of the menu and the sheet', () => {
    const explain = commandById('selection.cannotDelete')
    expect(explain.unlisted).toBe(true)
    expect(explain.sheet).toBe(false)
    expect(isEnabled(explain, makeContext({ hasBoard: true, view: 'map' }).ctx)).toBe(false)
    expect(isEnabled(explain, makeContext({ hasBoard: true, view: 'overview', selectedPart: board.components[0]!.id }).ctx)).toBe(false)
  })

  it('opens the note field from the Add a note action', () => {
    const { ctx } = withSelection({ type: 'component', id: board.components[0]!.id })
    commandById('selection.cannotDelete').run(ctx)
    const ask = vi.spyOn(ctx.uiApi, 'askComposer')
    lastAction().onClick()
    expect(ask).toHaveBeenCalled()
    expect(ctx.uiApi.store.getState().tab).toBe('details')
  })
})

describe('Show on Overview for a bundle', () => {
  it('opens the Connections tab narrowed to the pair of ends', () => {
    const { ctx } = makeContext({ hasBoard: true })
    ctx.state = { ...ctx.state, selection: bundleSelection('group:a', 'group:b') }
    commandById('selection.overview').run(ctx)
    const memory = overviewMemory(board.id)
    expect(memory.tab).toBe('connections')
    expect(memory.between).toEqual({ a: 'group:a', b: 'group:b' })
  })

  it('drops the narrowing when another row is shown', () => {
    const { ctx } = makeContext({ hasBoard: true, selectedPart: 'policy-check' })
    showPair(board.id, 'group:a', 'group:b')
    commandById('selection.overview').run(ctx)
    expect(overviewMemory(board.id).between).toBeUndefined()
    expect(overviewMemory(board.id).tab).toBe('parts')
  })
})

describe('the key review', () => {
  const key = (k: string, extra: { meta?: boolean; shift?: boolean } = {}) => ({
    key: k,
    code: '',
    metaKey: extra.meta ?? false,
    ctrlKey: false,
    shiftKey: extra.shift ?? false,
    altKey: false,
  })
  const takes = (id: string, k: string) => commandById(id).keys?.some((keys) => matches(keys, key(k))) ?? false

  afterEach(() => vi.mocked(toast).mockClear())

  it('opens the command menu with / on the map only, and not in a text field', () => {
    const slash = commandById('menu.slash')
    expect(slash.unlisted).toBe(true)
    expect(slash.inFields).toBeUndefined()
    expect(takes('menu.slash', '/')).toBe(true)
    const map = makeContext({ hasBoard: true, view: 'map' }).ctx
    expect(isEnabled(slash, map)).toBe(true)
    expect(isEnabled(slash, makeContext({ hasBoard: true, view: 'overview' }).ctx)).toBe(false)
    slash.run(map)
    expect(map.uiApi.store.getState().menuOpen).toBe(true)
  })

  it('shows a toast for Cmd+S, in a field too', () => {
    const save = commandById('save.note')
    expect(save.inFields).toBe(true)
    expect(save.unlisted).toBe(true)
    expect(save.sheet).toBe(false)
    expect(takes('save.note', 's')).toBe(false)
    expect(save.keys?.some((k) => matches(k, key('s', { meta: true })))).toBe(true)
    save.run(makeContext({ hasBoard: true, view: 'map' }).ctx)
    expect(toast).toHaveBeenCalledWith('Anatomy saves every change.', { id: 'saved' })
  })

  it('never says Cmd+S saved when the last save failed: it tries again and says how it went', async () => {
    const save = commandById('save.note')
    const failedWith = (kind: StorageError['kind']) => ({ kind: 'error', error: new StorageError(kind, 'x') }) as WorkspaceApi['save']
    const press = (workspace: Partial<WorkspaceApi>) => save.run(makeContext({ hasBoard: true, view: 'map', workspace }).ctx)

    // A failed write that a second try can fix: the toast tells the outcome.
    for (const [ok, said] of [
      [true, () => expect(toast).toHaveBeenCalledWith('Saved', { id: 'saved' })],
      [false, () => expect(toast.error).toHaveBeenCalledWith('Not saved. This browser is out of storage space.', { id: 'saved' })],
    ] as const) {
      const retrySave = vi.fn(async () => ok)
      press({ save: failedWith('quota'), retrySave })
      expect(retrySave).toHaveBeenCalledTimes(1)
      await vi.waitFor(said)
      expect(toast).not.toHaveBeenCalledWith('Anatomy saves every change.', expect.anything())
      vi.mocked(toast).mockClear()
      vi.mocked(toast.error).mockClear()
    }

    // Blocked storage, or a restarted server: trying again cannot help, so the keys say the problem at once.
    for (const [kind, text] of [
      ['unavailable', 'Not saved. This browser blocks storage here.'],
      ['restarted', 'Not saved. Anatomy was restarted. Reload this page.'],
    ] as const) {
      const retrySave = vi.fn(async () => false)
      press({ save: failedWith(kind), retrySave })
      expect(retrySave).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalledWith(text, { id: 'saved' })
      expect(toast).not.toHaveBeenCalled()
      vi.mocked(toast.error).mockClear()
    }

    // Browser storage that failed at start has nothing queued, so a second try cannot write: the keys say the problem at once.
    const startRetry = vi.fn(async () => true)
    press({ save: { kind: 'error', error: new StorageError('failed', 'x'), startFailed: true }, retrySave: startRetry })
    expect(startRetry).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Not saved. The browser could not save.', { id: 'saved' })
    vi.mocked(toast.error).mockClear()

    // Storage blocked while a folder holds the saves: the board is saved, and the keys say so.
    const retrySave = vi.fn(async () => true)
    press({ save: { kind: 'saved', where: 'folder' }, unavailable: new StorageError('unavailable', 'x'), retrySave })
    expect(retrySave).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('Anatomy saves every change.', { id: 'saved' })
  })

  it('brings a table to the front with 1, 2 and 3 on the Overview only', () => {
    const overview = makeContext({ hasBoard: true, view: 'overview' }).ctx
    const map = makeContext({ hasBoard: true, view: 'map' }).ctx
    const tabs = [
      ['overview.tab.parts', '1', 'Parts'],
      ['overview.tab.connections', '2', 'Connections'],
      ['overview.tab.questions', '3', 'Questions'],
    ] as const
    for (const [id, k, label] of tabs) {
      expect(commandById(id).label).toBe(label)
      expect(takes(id, k)).toBe(true)
      expect(isEnabled(commandById(id), overview)).toBe(true)
      expect(isEnabled(commandById(id), map)).toBe(false)
    }
    // Shift+1 stays the fit key.
    expect(matches('1', key('1', { shift: true }))).toBe(false)
  })

  it('shows the sidebar key on the Overview too', () => {
    expect(isEnabled(commandById('sidebar.toggle'), makeContext({ hasBoard: true, view: 'overview' }).ctx)).toBe(true)
  })

  it('offers Add note for a part and a connection, and not for a bundle, a link or a new part', () => {
    const note = commandById('note.add')
    const on = (selection: NonNullable<CommandContext['state']['selection']>) => {
      const { ctx } = makeContext({ hasBoard: true, view: 'map' })
      return isEnabled(note, { ...ctx, state: { ...ctx.state, selection } })
    }
    expect(on({ type: 'component', id: board.components[0]!.id })).toBe(true)
    expect(on({ type: 'mark', id: 'm1' })).toBe(true)
    expect(on({ type: 'link', id: 'l1' })).toBe(false)
    expect(on({ type: 'proposal', id: 'p1' })).toBe(false)
    expect(on({ type: 'bundle', id: 'a|b', a: 'a', b: 'b' })).toBe(false)
  })

  it('gives no two commands that can be visible together the same key, unless enabled apart', () => {
    const states = [
      makeContext({ hasBoard: true, view: 'map' }).ctx,
      makeContext({ hasBoard: true, view: 'overview' }).ctx,
      makeContext({ hasBoard: true, view: 'map', selectedPart: board.components[0]!.id }).ctx,
      makeContext({ hasBoard: true, view: 'overview', selectedPart: board.components[0]!.id }).ctx,
      makeContext({ hasBoard: false }).ctx,
    ]
    for (const ctx of states) {
      const taken = new Map<string, string>()
      for (const command of COMMANDS) {
        if (!isEnabled(command, ctx)) continue
        for (const keys of command.keys ?? []) {
          const other = taken.get(keys)
          // Escape is the one key several commands share: the first enabled one in the list wins, by design.
          if (keys !== 'Escape') expect(other, `${command.id} and ${other} both take ${keys}`).toBeUndefined()
          taken.set(keys, command.id)
        }
      }
    }
  })
})
