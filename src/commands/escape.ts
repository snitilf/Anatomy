/**
 * Who gets Escape. A gesture in hand is put back first (`putBackInHand`), and then the first command here that is on takes
 * one step, so the order of this list is the rule. No other command may have the key.
 */
import { Chats, Cursor, SidebarSimple, X } from '../icons/icons'
import { boardCode } from '../app/boardCode'
import { sidebarShown } from '../app/ui'
import { onMid } from '../app/useMid'
import type { Command, CommandContext } from './types'

const hasBoard = (c: CommandContext) => c.state.board !== undefined
const playing = (c: CommandContext) => c.state.walkthrough !== undefined
const shown = (c: CommandContext) => sidebarShown(c.ui, onMid())
/** The map is drawn in its own view, and in the Goal view of the Overview. */
const mapShows = (c: CommandContext) => c.ui.view === 'map' || c.ui.overviewView === 'goal'

export const ESCAPE: readonly Command[] = [
  {
    id: 'tool.cancel',
    group: 'Tools',
    label: 'Back to Select',
    icon: Cursor,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    enabled: (c) => c.ui.tool !== 'select',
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
    visible: (c) => hasBoard(c) && (mapShows(c) || shown(c)),
    enabled: (c) => !playing(c) && c.state.selection !== undefined && c.state.selection.type !== 'board',
    run: (c) => c.shell.toBoard(),
  },
  {
    id: 'review.close',
    group: 'View',
    label: 'Close review',
    icon: Chats,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    enabled: (c) => hasBoard(c) && c.ui.tab === 'review' && shown(c),
    run: (c) => boardCode().leaveReview(c.uiApi, c.state.selection),
  },
  {
    id: 'sidebar.close',
    group: 'View',
    label: 'Hide sidebar',
    icon: SidebarSimple,
    keys: ['Escape'],
    sheet: false,
    unlisted: true,
    enabled: (c) => hasBoard(c) && onMid() && c.ui.drawer && !playing(c),
    run: (c) => boardCode().closeDrawer(c.uiApi),
  },
]
