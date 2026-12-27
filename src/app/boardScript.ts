// The one script that holds everything that works on an open board (`boardCode`). It only re-exports: the start screen never
// imports it, so none of it is in the first script. Whatever needs an open board takes it from `boardCode()`.
import { frameBundle } from '../canvas/bundleFrame'
import { currentTrail, noteSelection, rememberStep, walkStep } from '../commands/walk'
import { connectionLines } from '../feedback/build'
import { Sidebar } from '../inspector/Sidebar'
import { NotesButton } from '../inspector/NotesButton'
import { goBack, overviewBack } from '../inspector/goBack'
import { endTrail } from '../inspector/trail'
import { laidOutApart, tidyLayout } from '../layer/places'
import { hasChanges, pendingAnswers, roundCounts } from '../layer/round'
import { deletedMessage } from '../notes/deletedName'
import { stepAnswer } from '../notes/review'
import { approveRound, deletedToast } from '../notes/undoToast'
import { WalkthroughBar } from '../scenarios/WalkthroughBar'
import { makeExport, serializeExport } from '../layer/files'
import { diffBoards } from '../layer/diff'
import { share } from '../layer/share'
import { storedLayer } from '../layer/stored'
import { provideConnectionLines, readLayer, upgradeNotice } from '../layer/upgrade'
import { parseBoard } from '../board/validate'
import { draftScope, dropDrafts, readDrafts } from '../workspace/drafts'
import { watchBoard, watchLayer } from '../workspace/watch'
import { BoardStart } from './BoardBar'
import { trailOf } from './crumbs'
import { RevisionBanner } from './RevisionBanner'
import { clearSelection, closeDrawer, leaveNotes, putAllAway, showOnMap, showNotes } from './stepBack'

// An arrow of an older layer ends on the line the map draws, which the layer cannot work out by itself.
provideConnectionLines(connectionLines)

export { reduceBoard } from './boardState'
export {
  approveRound,
  BoardStart,
  clearSelection,
  closeDrawer,
  currentTrail,
  deletedMessage,
  deletedToast,
  diffBoards,
  draftScope,
  dropDrafts,
  endTrail,
  frameBundle,
  goBack,
  hasChanges,
  laidOutApart,
  leaveNotes,
  makeExport,
  noteSelection,
  overviewBack,
  parseBoard,
  pendingAnswers,
  putAllAway,
  readDrafts,
  readLayer,
  RevisionBanner,
  rememberStep,
  NotesButton,
  roundCounts,
  serializeExport,
  share,
  showOnMap,
  showNotes,
  Sidebar,
  stepAnswer,
  storedLayer,
  tidyLayout,
  trailOf,
  upgradeNotice,
  walkStep,
  WalkthroughBar,
  watchBoard,
  watchLayer,
}
/** The rules of the layer file, for a folder. */
export * as layerFile from '../workspace/layerFile'
/** Where the focus goes on a board. */
export * as boardFocus from './drawerFocus'
/** The offers of a safety copy and of what the layer file lost. */
export * as offers from './offers'
/** What the layer file lost while no page looked. */
export * as lostWork from './lostWork'
