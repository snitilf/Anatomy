import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Copy,
  Download,
  FileImage,
  FileUp,
  FolderOpen,
  Hand,
  Home,
  Inbox,
  Keyboard,
  LayoutGrid,
  LayoutList,
  ListFilter,
  Link2,
  Map as MapIcon,
  Maximize,
  Minus,
  Monitor,
  Moon,
  MousePointer2,
  MoveUpRight,
  PanelRight,
  Pen,
  Percent,
  Play,
  Plus,
  Redo2,
  Scan,
  Search,
  Send,
  Spline,
  Square,
  SquarePlus,
  StickyNote,
  Sun,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import { EXAMPLES, openExample } from '../app/examples'
import type { Selection } from '../app/state'
import { copyText } from '../app/clipboard'
import { trailOf } from '../app/crumbs'
import { frameBundle } from '../canvas/bundleFrame'
import { showView } from '../app/viewActions'
import { revealRow, showOverviewTab, showPair } from '../overview/memory'
import { setThemeMode, getThemeMode, type ThemeMode } from '../theme/theme'
import { hasChanges, pendingAnswers, reviewCounts, stepAnswer } from '../notes/review'
import { laidOutApart, tidyLayout } from '../layer/places'
import { stepBack, stepForward } from '../app/history'
import { toast } from 'sonner'
import { canRetrySave, storageProblem } from '../app/workspaceContext'
import { currentTrail, rememberStep, walkStep, type Walk } from './walk'
import { type Deleted, deletedMessage } from '../notes/deletedName'
import { deletedToast } from '../notes/undoToast'
import { enterDrawer, leaveDrawer } from '../app/drawerFocus'
import { sidebarShown } from '../app/ui'
import { onMid, onPhone } from '../app/usePhone'
import type { Tool } from '../whiteboard/tools'
import type { Command, CommandContext } from './types'

const hasBoard = (c: CommandContext) => c.state.board !== undefined
/** A part or a line is selected, so it has a name and a place on the map. */
const onTrail = (c: CommandContext) => c.state.board !== undefined && trailOf(c.state.board, c.state.layer, c.state.selection) !== undefined
const playing = (c: CommandContext) => c.state.walkthrough !== undefined
/** The map is the view in front: the Overview page covers it and takes its own keys. */
const onMap = (c: CommandContext) => c.ui.view === 'map'
const selected = (c: CommandContext) => (c.state.selection && c.state.selection.type !== 'board' ? c.state.selection : undefined)

/** Selected things the user made, which the user may delete. The agent's parts and connections are not among them. */
const deletable = (c: CommandContext) => {
  const s = selected(c)
  return s && (s.type === 'link' || s.type === 'mark' || s.type === 'proposal') ? s : undefined
}

/** A selected mark, as the toast of its delete names it. */
const markDeleted = (c: CommandContext, id: string): Deleted | undefined => {
  const mark = c.state.layer?.marks.find((m) => m.id === id)
  return mark && { type: 'mark', kind: mark.kind }
}

/** Selections with no note field in the sidebar: a bundle, a link of the user, and a new part of the user. */
const NO_NOTE_FIELD = new Set(['bundle', 'link', 'proposal'])

/** The box around the selection on the map. */
const selectionBox = (c: CommandContext) => {
  const s = selected(c)
  return s && c.camera?.boxOf(s)
}

/** The part that has focus in the Overview's list, as a selection. */
function overviewRow(): Selection | undefined {
  const row = document.activeElement?.closest<HTMLElement>('[data-row][data-type]')
  const { type, id } = row?.dataset ?? {}
  return id && (type === 'component' || type === 'proposal') ? { type, id } : undefined
}

/** The answers that wait for a decision, or nothing when the layer has none. */
const pendingOf = (c: CommandContext) => (c.state.layer ? pendingAnswers(c.state.layer) : [])

/** The row of a pending answer's card in the Review tab, when it is mounted. */
export const reviewRow = (id: string) => document.querySelector<HTMLElement>(`[data-review-item="${CSS.escape(id)}"]`)

/**
 * Puts one pending answer's card in front: scrolls the card into view, focuses its row, and presses it the way a finger
 * would, so the map selects the item. The selection camera moves first; whatever of the item it leaves off the map, such
 * as both ends of a connection on a wide screen, or a drawing, is then framed.
 */
export function frontReviewCard(c: CommandContext, id: string) {
  // A closed sidebar opens for the step, and so do an Answers group the user closed and a lowered phone sheet, so the
  // card is shown and can take the focus.
  if (!sidebarShown(c.ui, onMid())) c.uiApi.setSidebarOpen(true)
  if (c.ui.groups.answers === false) c.uiApi.setGroup('answers', true)
  if (!c.ui.sheet && onPhone()) c.uiApi.setSheet(1)
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const row = reviewRow(id)
      if (!row) return
      row.closest('li')?.scrollIntoView({ block: 'nearest' })
      row.focus()
      row.click()
      requestAnimationFrame(() => {
        const { selection } = c.store?.getState() ?? c.state
        const box = selection && c.camera?.boxOf(selection)
        // On a phone the sheet covers the lower half of the map, unless it is pulled all the way up. No walkthrough
        // plays while the step is on, so the sheet is not lowered for one.
        if (box) c.camera?.show(box, { upper: onPhone() && c.uiApi.store.getState().sheet !== 2 })
      })
    }),
  )
}

/** Steps through the answers that wait in the Review tab, from the card that holds the keyboard focus. */
function stepReview(c: CommandContext, move: 1 | -1) {
  const entry = stepAnswer(
    pendingOf(c),
    document.activeElement?.closest('li')?.querySelector('[data-review-item]')?.getAttribute('data-review-item') ?? undefined,
    move,
  )
  if (entry) frontReviewCard(c, entry.item.id)
}

/** Undo or redo. A step across Tidy layout lays the whole board out differently, so the board is framed again. */
function step(c: CommandContext, direction: 'undo' | 'redo') {
  const { board, layer, history } = c.state
  const to = layer ? (direction === 'undo' ? stepBack(history, layer) : stepForward(history, layer))?.layer : undefined
  if (board && layer && to && laidOutApart(board, layer, to)) c.camera?.fitAfterLayout()
  c.dispatch({ type: direction })
}

/** A step along the graph from the selected part or line, as a command. It is on when there is somewhere to go. */
const walk = (move: Walk, id: string, label: string, icon: Command['icon'], key: string, keywords: readonly string[]): Command => ({
  id: `walk.${id}`,
  group: 'Selection',
  label,
  icon,
  keys: [key],
  keywords: ['walk', 'follow', ...keywords],
  visible: (c) => onMap(c) && !playing(c) && onTrail(c),
  // The key is always taken while a part or line is selected, so a step with nowhere to go never reaches the browser (Alt+arrow is Back and Forward on Windows and Linux). It does nothing, in silence.
  available: (c) => !!c.state.board && walkStep(c.state.board, c.state.layer, c.state.selection, currentTrail(), move) !== undefined,
  run: (c) => {
    const step = c.state.board && walkStep(c.state.board, c.state.layer, c.state.selection, currentTrail(), move)
    if (!step) return
    rememberStep(step)
    c.dispatch({ type: 'select', selection: step.selection })
  },
})

const theme = (mode: ThemeMode, label: string, icon: Command['icon']): Command => ({
  id: `theme.${mode}`,
  group: 'Theme',
  label: `Theme: ${label}`,
  icon,
  keywords: ['appearance', 'mode'],
  checked: () => getThemeMode() === mode,
  run: () => setThemeMode(mode),
})

const tool = (id: Tool, label: string, icon: Command['icon'], key: string, keywords: readonly string[] = []): Command => ({
  id: `tool.${id}`,
  group: 'Tools',
  label,
  icon,
  keys: [key],
  keywords: ['whiteboard', 'draw', ...keywords],
  // A phone is for reading and answering: it has no tool bar, so a tool picked there could not be put down again.
  visible: (c) => hasBoard(c) && !playing(c) && onMap(c) && !onPhone(),
  checked: (c) => c.ui.tool === id,
  run: (c) => {
    c.uiApi.setEditing(undefined)
    c.uiApi.setTool(id)
  },
})

/** The whiteboard tools, in tool bar order. */
export const TOOLS: readonly Command[] = [
  tool('select', 'Select', MousePointer2, 'V', ['move', 'pointer']),
  tool('hand', 'Hand', Hand, 'H', ['pan']),
  tool('pen', 'Pen', Pen, 'P', ['drawing', 'freehand']),
  tool('rect', 'Rectangle', Square, 'R', ['shape', 'box']),
  tool('ellipse', 'Ellipse', Circle, 'O', ['shape', 'circle']),
  tool('arrow', 'Arrow', MoveUpRight, 'A', ['line', 'connector']),
  tool('text', 'Text', Type, 'T', ['label', 'write']),
  tool('sticky', 'Sticky note', StickyNote, 'S', ['note', 'post-it']),
  tool('part', 'New part', SquarePlus, 'N', ['proposal', 'component', 'card']),
]

/** Every command with a fixed name. Toolbar buttons, tooltips, the menu, and the keys all read this one list. */
export const COMMANDS: readonly Command[] = [
  {
    id: 'menu',
    group: 'Help',
    label: 'Command menu',
    icon: Search,
    keys: ['Mod+K'],
    unlisted: true,
    inFields: true,
    run: (c) => c.uiApi.setMenuOpen(!c.ui.menuOpen),
  },
  {
    // On the map the slash opens the menu. The Overview keeps it for the filter, and a text field keeps it for typing.
    id: 'menu.slash',
    group: 'Help',
    label: 'Open command menu',
    icon: Search,
    keys: ['/'],
    unlisted: true,
    sheet: false,
    visible: onMap,
    run: (c) => c.uiApi.setMenuOpen(true),
  },
  {
    // Nothing is saved by hand, so the browser's own save dialog has nothing to offer.
    id: 'save.note',
    group: 'Help',
    label: 'Save',
    icon: Download,
    keys: ['Mod+S'],
    unlisted: true,
    sheet: false,
    inFields: true,
    run: (c) => {
      const { save } = c.workspace
      if (save.kind !== 'error') {
        toast('Anatomy saves every change.', { id: 'saved' })
        return
      }
      // A failed save is not a saved board: try it again where that can help, and say how it went.
      const problem = () => toast.error(`Not saved. ${storageProblem(save.error)}.`, { id: 'saved' })
      if (!canRetrySave(save)) problem()
      else void c.workspace.retrySave().then((ok) => (ok ? toast('Saved', { id: 'saved' }) : problem()))
    },
  },
  {
    id: 'send',
    group: 'Board',
    label: 'Send to agent',
    icon: Send,
    keys: ['Mod+Enter'],
    keywords: ['feedback', 'export', 'prompt'],
    visible: hasBoard,
    run: (c) => {
      c.uiApi.setMenuOpen(false)
      c.uiApi.setSendOpen(true)
    },
  },
  {
    id: 'undo',
    group: 'Board',
    label: 'Undo',
    icon: Undo2,
    keys: ['Mod+Z'],
    visible: (c) => hasBoard(c) && onMap(c),
    enabled: (c) => c.state.history.past.length > 0,
    run: (c) => step(c, 'undo'),
  },
  {
    id: 'redo',
    group: 'Board',
    label: 'Redo',
    icon: Redo2,
    keys: ['Mod+Shift+Z', 'Ctrl+Y'],
    sheetKeys: (mac) => (mac ? ['Mod+Shift+Z'] : ['Ctrl+Y']),
    visible: (c) => hasBoard(c) && onMap(c),
    enabled: (c) => c.state.history.future.length > 0,
    run: (c) => step(c, 'redo'),
  },
  {
    id: 'layout.tidy',
    group: 'Board',
    label: 'Tidy layout',
    icon: LayoutGrid,
    keywords: ['arrange', 'auto layout', 'rearrange', 'reset positions', 'clean up'],
    visible: (c) => hasBoard(c) && onMap(c),
    run: (c) => {
      const { board, layer } = c.state
      if (!board || !layer) return
      if (tidyLayout(layer, board) === layer) {
        toast('The layout is already tidy')
        return
      }
      // The board takes a new shape, so it is framed whole once the map has drawn it, and again when the tidy is undone.
      c.camera?.fitAfterLayout()
      c.dispatch({ type: 'layoutTidied' })
      deletedToast('Layout tidied', c.dispatch, c.store, () => c.camera?.fitAfterLayout())
    },
  },
  {
    id: 'review.done',
    group: 'Board',
    label: 'Mark changes seen',
    icon: CheckCheck,
    keywords: ['revision', 'changes', 'markers', 'seen'],
    visible: (c) => hasChanges(c.state.changes),
    run: (c) => c.dispatch({ type: 'changesDismissed' }),
  },
  {
    id: 'open.folder',
    group: 'Board',
    label: 'Open folder',
    icon: FolderOpen,
    keys: ['Mod+O'],
    keywords: ['repository'],
    visible: (c) => c.workspace.canOpenFolder,
    run: (c) => c.workspace.openFolder(),
  },
  {
    id: 'open.file',
    group: 'Board',
    label: 'Open file',
    icon: FileUp,
    run: (c) => c.shell.openFile(),
  },
  {
    id: 'copy.prompt',
    group: 'Board',
    label: 'Copy prompt',
    icon: Copy,
    keywords: ['agent'],
    visible: (c) => c.workspace.folder !== undefined && c.workspace.folder.state !== 'reopen',
    run: (c) => c.shell.copyPrompt(),
  },
  {
    id: 'download',
    group: 'Board',
    label: 'Download a copy',
    icon: Download,
    keywords: ['export', 'save'],
    visible: hasBoard,
    run: (c) => c.workspace.exportNow(),
  },
  {
    id: 'download.svg',
    group: 'Board',
    label: 'Save as SVG',
    icon: FileImage,
    keywords: ['export', 'image', 'picture', 'vector', 'download'],
    visible: hasBoard,
    run: (c) => c.workspace.exportSvg(),
  },
  {
    id: 'start',
    group: 'Board',
    label: 'Start screen',
    icon: Home,
    keywords: ['close', 'home', 'boards'],
    visible: hasBoard,
    run: (c) => {
      c.dispatch({ type: 'closed' })
      // Wait for EmptyState to mount and any menu or popover to finish closing before moving focus.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          document.querySelector<HTMLButtonElement>('main[data-empty] header button')?.focus()
        })
      })
    },
  },
  {
    // Escape leaves a whiteboard tool before it leaves the selection.
    id: 'tool.cancel',
    group: 'Tools',
    label: 'Back to Select',
    icon: MousePointer2,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    enabled: (c) => c.ui.tool !== 'select',
    run: (c) => {
      c.uiApi.setEditing(undefined)
      c.uiApi.setTool('select')
    },
  },
  {
    // At mid width Escape closes the drawer first, and clears the selection on the next press. The drawer is the same on the Overview.
    id: 'sidebar.close',
    group: 'View',
    label: 'Hide sidebar',
    icon: PanelRight,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    enabled: (c) => hasBoard(c) && onMid() && c.ui.drawer && !playing(c),
    run: (c) => {
      leaveDrawer()
      c.uiApi.setSidebarOpen(false)
    },
  },
  {
    id: 'goto.board',
    group: 'Selection',
    label: 'Clear selection',
    icon: ArrowLeft,
    keys: ['Escape'],
    sheet: false,
    visible: (c) => hasBoard(c) && onMap(c),
    enabled: (c) => !playing(c) && selected(c) !== undefined,
    run: (c) => c.shell.toBoard(),
  },
  {
    id: 'view.overview',
    group: 'Go to',
    label: 'Go to Overview',
    icon: LayoutList,
    keys: ['G O'],
    keywords: ['parts', 'list', 'page'],
    visible: (c) => hasBoard(c) && !playing(c) && c.ui.view !== 'overview',
    run: (c) => showView(c.uiApi, c.state.board?.id, 'overview'),
  },
  {
    id: 'overview.filter',
    group: 'View',
    label: 'Filter parts',
    icon: ListFilter,
    keys: ['/'],
    visible: (c) => hasBoard(c) && c.ui.view === 'overview',
    run: () => document.querySelector<HTMLInputElement>('[data-overview-filter]')?.focus(),
  },
  {
    id: 'overview.tab.parts',
    group: 'Go to',
    label: 'Parts',
    icon: LayoutList,
    keys: ['1'],
    visible: (c) => hasBoard(c) && c.ui.view === 'overview',
    run: (c) => showOverviewTab(c.state.board?.id ?? '', 'parts'),
  },
  {
    id: 'overview.tab.connections',
    group: 'Go to',
    label: 'Connections',
    icon: LayoutList,
    keys: ['2'],
    visible: (c) => hasBoard(c) && c.ui.view === 'overview',
    run: (c) => showOverviewTab(c.state.board?.id ?? '', 'connections'),
  },
  {
    id: 'overview.tab.questions',
    group: 'Go to',
    label: 'Questions',
    icon: LayoutList,
    keys: ['3'],
    visible: (c) => hasBoard(c) && c.ui.view === 'overview',
    run: (c) => showOverviewTab(c.state.board?.id ?? '', 'questions'),
  },
  {
    id: 'view.map',
    group: 'Go to',
    label: 'Go to Map',
    icon: MapIcon,
    keys: ['G M'],
    keywords: ['canvas', 'board'],
    visible: (c) => hasBoard(c) && c.ui.view !== 'map',
    run: (c) => showView(c.uiApi, c.state.board?.id, 'map'),
  },
  {
    id: 'goto.review',
    group: 'Go to',
    label: 'Go to Review',
    icon: Inbox,
    visible: (c) => reviewCounts(c.state.board, c.state.layer, c.state.changes).total > 0,
    run: (c) => {
      showView(c.uiApi, c.state.board?.id, 'map')
      c.uiApi.setSidebarOpen(true)
      c.uiApi.setTab('review')
    },
  },
  {
    id: 'review.next',
    group: 'Go to',
    label: 'Next answer',
    icon: ChevronDown,
    keys: ['J'],
    keywords: ['review', 'step', 'answers', 'revision'],
    // Only while the Review tab is in front: the step walks the cards it holds.
    visible: (c) => onMap(c) && !playing(c) && c.ui.tab === 'review' && pendingOf(c).length > 0,
    run: (c) => stepReview(c, 1),
  },
  {
    id: 'review.previous',
    group: 'Go to',
    label: 'Previous answer',
    icon: ChevronUp,
    keys: ['K'],
    keywords: ['review', 'step', 'answers', 'revision'],
    visible: (c) => onMap(c) && !playing(c) && c.ui.tab === 'review' && pendingOf(c).length > 0,
    run: (c) => stepReview(c, -1),
  },
  {
    id: 'walkthrough.next',
    group: 'Walkthrough',
    label: 'Next step',
    icon: ChevronRight,
    keys: ['ArrowRight'],
    visible: playing,
    run: (c) => c.dispatch({ type: 'walkthroughNext' }),
  },
  {
    id: 'walkthrough.previous',
    group: 'Walkthrough',
    label: 'Previous step',
    icon: ChevronLeft,
    keys: ['ArrowLeft'],
    visible: playing,
    run: (c) => c.dispatch({ type: 'walkthroughPrevious' }),
  },
  {
    id: 'walkthrough.close',
    group: 'Walkthrough',
    label: 'Close walkthrough',
    icon: X,
    keys: ['Escape'],
    sheet: false,
    visible: playing,
    run: (c) => c.shell.closeWalkthrough(),
  },
  {
    id: 'note.add',
    group: 'Selection',
    label: 'Add note',
    icon: StickyNote,
    keys: ['C'],
    keywords: ['question', 'comment'],
    visible: hasBoard,
    // On the Overview a note belongs to the part under focus, so the key needs a part row.
    enabled: (c) => (onMap(c) && !NO_NOTE_FIELD.has(selected(c)?.type ?? '')) || overviewRow() !== undefined,
    run: (c) => {
      const row = c.ui.view === 'overview' ? overviewRow() : undefined
      if (row) {
        c.dispatch({ type: 'select', selection: row })
        showView(c.uiApi, c.state.board?.id, 'map')
      }
      // A sidebar that was shut, or on another tab, has no note field yet: the ask comes after it mounts.
      const ready = (onMid() ? c.ui.drawer : c.ui.sidebar.open) && c.ui.tab === 'details'
      c.uiApi.setSidebarOpen(true)
      c.uiApi.setTab('details')
      // After the map is in front and the note field is there for the part.
      if (row || !ready) requestAnimationFrame(() => c.uiApi.askComposer())
      else c.uiApi.askComposer()
    },
  },
  {
    id: 'link.add',
    group: 'Selection',
    label: 'Add link',
    icon: Link2,
    keys: ['L'],
    visible: (c) => {
      const s = selected(c)
      return onMap(c) && (s?.type === 'component' || s?.type === 'proposal')
    },
    run: (c) => {
      c.uiApi.setSidebarOpen(true)
      c.uiApi.setTab('details')
      c.uiApi.askLinkPicker()
    },
  },
  {
    id: 'selection.overview',
    group: 'Selection',
    label: 'Show on Overview',
    icon: LayoutList,
    keywords: ['list', 'page', 'parts'],
    visible: (c) => onMap(c) && !playing(c) && onTrail(c),
    run: (c) => {
      const { board, selection } = c.state
      if (!board || !selection || selection.type === 'board') return
      if (selection.type === 'component' || selection.type === 'proposal') {
        const group = selection.type === 'proposal' ? 'yours' : (board.components.find((p) => p.id === selection.id)?.group ?? 'other')
        revealRow(board.id, `part:${selection.id}`, group)
      } else if (selection.type === 'relationship' || selection.type === 'link') revealRow(board.id, `conn:${selection.id}`)
      else if (selection.type === 'bundle') {
        // The Connections table, narrowed to the connections between the two ends.
        showPair(board.id, selection.a, selection.b)
      }
      showView(c.uiApi, board.id, 'overview')
    },
  },
  {
    id: 'selection.copyName',
    group: 'Selection',
    label: 'Copy name',
    icon: Copy,
    keywords: ['label', 'title'],
    visible: (c) => onMap(c) && !playing(c) && onTrail(c),
    run: (c) => {
      const name = c.state.board && trailOf(c.state.board, c.state.layer, c.state.selection)?.last.label
      if (name === undefined) return
      void copyText(name).then((ok) => (ok ? toast('Name copied') : toast.error('Could not copy the name')))
    },
  },
  walk('target', 'target', 'Go to target', ArrowRight, 'Alt+ArrowRight', ['next', 'outgoing', 'forward']),
  walk('source', 'source', 'Go to source', ArrowLeft, 'Alt+ArrowLeft', ['previous', 'incoming', 'back']),
  walk('next', 'next', 'Next sibling', ArrowDown, 'Alt+ArrowDown', ['sideways', 'same source']),
  walk('previous', 'previous', 'Previous sibling', ArrowUp, 'Alt+ArrowUp', ['sideways', 'same source']),
  {
    id: 'selection.delete',
    group: 'Selection',
    label: 'Delete',
    icon: Trash2,
    // Cmd+X deletes and never copies: there is no paste, and Undo brings the item back.
    keys: ['Backspace', 'Delete', 'Mod+X'],
    visible: (c) => onMap(c) && deletable(c) !== undefined,
    run: (c) => {
      const s = deletable(c)
      if (!s) return
      const deleted: Deleted | undefined = s.type === 'mark' ? markDeleted(c, s.id) : s.type === 'link' ? { type: 'link' } : { type: 'proposal' }
      if (!deleted) return
      if (s.type === 'link') c.dispatch({ type: 'linkDeleted', id: s.id })
      else if (s.type === 'mark') c.dispatch({ type: 'markDeleted', id: s.id })
      else c.dispatch({ type: 'proposalDeleted', id: s.id })
      deletedToast(deletedMessage(deleted), c.dispatch)
    },
  },
  {
    // The agent's parts and connections cannot be deleted. The key says so, and offers the note that asks for a change.
    id: 'selection.cannotDelete',
    group: 'Selection',
    label: 'Explain why this cannot be deleted',
    icon: Trash2,
    keys: ['Backspace', 'Delete', 'Mod+X'],
    unlisted: true,
    sheet: false,
    visible: (c) => onMap(c) && selected(c) !== undefined && deletable(c) === undefined,
    run: (c) => {
      const s = selected(c)
      if (!s) return
      // A bundle has no note field, so its message points to a line and offers no action.
      if (s.type === 'bundle') {
        toast('Your agent made these connections. Select one to add a note.', { id: 'cannot-delete' })
        return
      }
      const what = s.type === 'component' ? 'part' : 'connection'
      toast(`Your agent made this ${what}. Add a note to ask for a change.`, {
        id: 'cannot-delete',
        action: { label: 'Add a note', onClick: () => commandById('note.add').run(c) },
      })
    },
  },
  {
    id: 'sidebar.toggle',
    group: 'View',
    label: 'Show or hide sidebar',
    icon: PanelRight,
    keys: [']'],
    keywords: ['panel', 'details'],
    visible: hasBoard,
    available: () => !onPhone(),
    run: (c) => {
      if (onMid()) (c.ui.drawer ? leaveDrawer : enterDrawer)()
      c.uiApi.toggleSidebar()
    },
  },
  {
    id: 'zoom.fit',
    group: 'View',
    label: 'Fit board',
    icon: Maximize,
    keys: ['Shift+Digit1'],
    visible: (c) => hasBoard(c) && onMap(c),
    run: (c) => c.camera?.zoom('fit'),
  },
  {
    id: 'zoom.selection',
    group: 'View',
    label: 'Zoom to selection',
    contextLabel: 'Zoom to',
    icon: Scan,
    keys: ['Shift+Digit2'],
    visible: (c) => onMap(c) && selected(c) !== undefined && selected(c)?.type !== 'bundle',
    run: (c) => {
      const box = selectionBox(c)
      if (box) c.camera?.frame({ box, padding: 0.25, maxZoom: 1 })
    },
  },
  {
    id: 'zoom.bundle',
    group: 'View',
    label: 'Zoom to bundle',
    icon: Scan,
    keywords: ['fit', 'ends', 'selection', 'connections'],
    visible: (c) => onMap(c) && !playing(c) && selected(c)?.type === 'bundle',
    run: (c) => {
      const s = selected(c)
      if (c.camera && c.state.board && s?.type === 'bundle') frameBundle(c.camera, c.state.board, s.a, s.b)
    },
  },
  {
    id: 'zoom.reset',
    group: 'View',
    label: 'Zoom to 100%',
    icon: Percent,
    keys: ['Shift+Digit0', 'Mod+0'],
    visible: (c) => hasBoard(c) && onMap(c),
    available: () => !onPhone(),
    run: (c) => c.camera?.zoom('reset'),
  },
  {
    id: 'zoom.in',
    group: 'View',
    label: 'Zoom in',
    icon: Plus,
    keys: ['+', 'Mod+='],
    visible: (c) => hasBoard(c) && onMap(c),
    available: () => !onPhone(),
    run: (c) => c.camera?.zoom('in'),
  },
  {
    id: 'zoom.out',
    group: 'View',
    label: 'Zoom out',
    icon: Minus,
    keys: ['-', 'Mod+-'],
    visible: (c) => hasBoard(c) && onMap(c),
    available: () => !onPhone(),
    run: (c) => c.camera?.zoom('out'),
  },
  {
    id: 'linekey',
    group: 'View',
    label: 'Line key',
    icon: Spline,
    keywords: ['legend'],
    visible: (c) => hasBoard(c) && onMap(c),
    available: () => !onPhone(),
    run: (c) => c.uiApi.setLineKeyOpen(true),
  },
  ...TOOLS,
  theme('system', 'System', Monitor),
  theme('light', 'Light', Sun),
  theme('dark', 'Dark', Moon),
  {
    id: 'shortcuts',
    group: 'Help',
    label: 'Keyboard shortcuts',
    icon: Keyboard,
    keys: ['?', 'Mod+/'],
    keywords: ['keys', 'cheat sheet', 'hotkeys', 'help'],
    run: (c) => c.uiApi.setShortcutsOpen(true),
  },
  {
    id: 'howto',
    group: 'Help',
    label: 'How to make a board',
    icon: BookOpen,
    keywords: ['guide', 'schema', 'prompt'],
    run: (c) => c.uiApi.setHowToOpen(true),
  },
]

const BY_ID = new Map(COMMANDS.map((c) => [c.id, c]))

export function commandById(id: string): Command {
  const found = BY_ID.get(id)
  if (!found) throw new Error(`No command named ${id}`)
  return found
}

/**
 * Commands made from what is open: one per example and per walkthrough, and, while the user types,
 * one per part and connection under Go to.
 */
export function boardCommands(c: CommandContext): Command[] {
  const { board } = c.state
  const out: Command[] = EXAMPLES.map((example) => ({
    id: `example.${example.id}`,
    group: 'Board',
    label: `Open example: ${example.title}`,
    icon: BookOpen,
    run: (ctx) => void openExample(example, (fileName, text) => ctx.workspace.openText(fileName, text, 'example')),
  }))
  if (!board) return out
  for (const scenario of board.scenarios) {
    out.push({
      id: `play.${scenario.id}`,
      group: 'Walkthrough',
      label: `Play: ${scenario.title}`,
      icon: Play,
      run: (ctx) => ctx.shell.playWalkthrough(scenario.id),
    })
  }
  const names = new Map(board.components.map((p) => [p.id, p.label]))
  for (const part of board.components) {
    out.push({
      id: `goto.part.${part.id}`,
      group: 'Go to',
      label: part.label,
      icon: ArrowRight,
      searchOnly: true,
      run: (ctx) => ctx.dispatch({ type: 'select', selection: { type: 'component', id: part.id } }),
    })
  }
  for (const r of board.relationships) {
    out.push({
      id: `goto.connection.${r.id}`,
      group: 'Go to',
      // The row is titled by the connection; the two parts it joins are its figure at the right, so the label never
      // reads "may this tool call run?: Agent loop to Permission check".
      label: r.label,
      meta: `${names.get(r.from) ?? r.from} to ${names.get(r.to) ?? r.to}`,
      icon: Spline,
      searchOnly: true,
      run: (ctx) => ctx.dispatch({ type: 'select', selection: { type: 'relationship', id: r.id } }),
    })
  }
  return out
}

export const isVisible = (command: Command, c: CommandContext) => command.visible?.(c) ?? true
/** Whether the menu lists the command: it is visible, and it would do something. Its keys work either way. */
export const isListed = (command: Command, c: CommandContext) => isVisible(command, c) && (command.available?.(c) ?? true)
export const isEnabled = (command: Command, c: CommandContext) => isVisible(command, c) && (command.enabled?.(c) ?? true)
