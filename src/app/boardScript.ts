// The one script that holds everything that works on an open board (`boardCode`). It only re-exports: the start screen never
// imports it, so none of it is in the first script. Whatever needs an open board takes it from `boardCode()`.
import { frameBundle } from '../canvas/bundleFrame'
import { currentTrail, noteSelection, rememberStep, walkStep } from '../commands/walk'
import { connectionLines } from '../feedback/build'
import { Sidebar } from '../inspector/Sidebar'
import { ReviewButton } from '../inspector/ReviewButton'
import { endTrail } from '../inspector/trail'
import { laidOutApart, tidyLayout } from '../layer/places'
import { anythingToReview, hasChanges, pendingAnswers, roundCounts } from '../layer/round'
import { deletedMessage } from '../notes/deletedName'
import { stepAnswer } from '../notes/review'
import { approveRound, deletedToast } from '../notes/undoToast'
import { WalkthroughBar } from '../scenarios/WalkthroughBar'
import { makeExport, serializeExport } from '../layer/files'
import { diffBoards } from '../layer/diff'
import { share } from '../layer/share'
import { provideConnectionLines, readLayer, upgradeNotice } from '../layer/upgrade'
import { parseBoard } from '../board/validate'
import { draftScope, dropDrafts, readDrafts } from '../workspace/drafts'
import { watchBoard, watchLayer } from '../workspace/watch'
import { BoardStart } from './BoardBar'
import { trailOf } from './crumbs'
import { RevisionBanner } from './RevisionBanner'
import { SendMenu } from './SendMenu'
import { clearSelection, closeDrawer, leaveReview, putAllAway, showOnMap, showReview } from './stepBack'

// An arrow of an older layer ends on the line the map draws, which the layer cannot work out by itself.
provideConnectionLines(connectionLines)

export { reduceBoard } from './boardState'
export {
  anythingToReview,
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
  hasChanges,
  laidOutApart,
  leaveReview,
  makeExport,
  noteSelection,
  parseBoard,
  pendingAnswers,
  putAllAway,
  readDrafts,
  readLayer,
  RevisionBanner,
  rememberStep,
  ReviewButton,
  roundCounts,
  SendMenu,
  serializeExport,
  share,
  showOnMap,
  showReview,
  Sidebar,
  stepAnswer,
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
/** The offer of a safety copy. */
export * as safetyCopies from './safetyCopies'
