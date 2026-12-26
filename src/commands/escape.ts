/**
 * Who gets Escape. A gesture in hand is put back first (`putBackInHand`), and then the first command here that is on takes
 * one step, so the order of this list is the rule. No other command may have the key.
 */
import { ArrowLeft, Chats, Cursor, SidebarSimple, X } from '../icons/icons'
import { boardCode } from '../app/boardCode'
import { isThing, playingOf } from '../app/state'
import { sidebarShown, unsavedWords } from '../app/ui'
import { onMid } from '../app/useMid'
import type { Command, CommandContext } from './types'

const hasBoard = (c: CommandContext) => c.state.board !== undefined
const playing = (c: CommandContext) => playingOf(c.state) !== undefined
const shown = (c: CommandContext) => sidebarShown(c.ui, onMid())
/** Whether a press would close a panel that opened by itself. */
const closesByItself = (c: CommandContext) => c.ui.byItself && !unsavedWords()

export const ESCAPE: readonly Command[] = [
  {
    // What is on the map waits out of sight, so the way back that the page shows goes first.
    id: 'overview.back',
    group: 'View',
    label: 'Back to the page before',
    icon: ArrowLeft,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    enabled: (c) => c.ui.view === 'overview' && hasBoard(c) && boardCode().overviewBack(c) !== undefined,
    run: (c) => {
      const place = boardCode().overviewBack(c)
      if (place) boardCode().goBack(c, place)
    },
  },
  {
    id: 'tool.cancel',
    group: 'Tools',
    label: 'Back to Select',
    icon: Cursor,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    // The pen and the arrow are left first. The Hand stays while there is a choice or a panel to put away.
    enabled: (c) => c.ui.tool !== 'select' && (c.ui.tool !== 'hand' || (!isThing(c.state.selection) && !closesByItself(c))),
    run: (c) => {
      c.uiApi.setTool('select')
      boardCode().boardFocus.focusIfNone()
    },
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
    // Only a selection that can be seen: on the map, or described in the sidebar.
    id: 'goto.board',
    group: 'Selection',
    label: 'Clear selection',
    icon: X,
    keys: ['Escape'],
    sheet: false,
    visible: (c) => hasBoard(c) && (c.ui.view === 'map' || shown(c)),
    enabled: (c) => isThing(c.state.selection),
    run: (c) => c.shell.toBoard(),
  },
  {
    id: 'notes.close',
    group: 'View',
    label: 'Close notes',
    icon: Chats,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    enabled: (c) => hasBoard(c) && c.ui.tab === 'notes' && shown(c),
    run: (c) => boardCode().leaveNotes(c.uiApi, c.state.selection),
  },
  {
    id: 'sidebar.close',
    group: 'View',
    label: 'Hide sidebar',
    icon: SidebarSimple,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    enabled: (c) => hasBoard(c) && (c.ui.byItself ? c.ui.view === 'map' && !unsavedWords() : onMid() && c.ui.drawer) && !playing(c),
    run: (c) => boardCode().closeDrawer(c.uiApi),
  },
]
