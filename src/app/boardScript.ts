// The one script that holds everything that works on an open board (`boardCode`). It only re-exports: the start screen never
// imports it, so none of it is in the first script. Whatever needs an open board takes it from `boardCode()`.
import { connectionLines } from '../feedback/build'
import { makeExport, serializeExport } from '../layer/files'
import { diffBoards } from '../layer/diff'
import { share } from '../layer/share'
import { provideConnectionLines, readLayer, upgradeNotice } from '../layer/upgrade'
import { parseBoard } from '../board/validate'
import { draftScope, dropDrafts } from '../workspace/drafts'
import { watchBoard, watchLayer } from '../workspace/watch'

// An arrow of an older layer ends on the line the map draws, which the layer cannot work out by itself.
provideConnectionLines(connectionLines)

export { reduceBoard } from './boardState'
export { diffBoards, draftScope, dropDrafts, makeExport, parseBoard, readLayer, serializeExport, share, upgradeNotice, watchBoard, watchLayer }
/** The rules of the layer file, for a folder. */
export * as layerFile from '../workspace/layerFile'
/** The offer of a safety copy. */
export * as safetyCopies from './safetyCopies'
