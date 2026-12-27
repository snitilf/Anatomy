import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WAYS } from '../e2e/ways.ts'

/**
 * Every place in the code that chooses something on the map, starts a walkthrough or brings the notes, file by file and in the
 * order of the file, with the ways of `e2e/ways.ts` that go through it. `one-focus.spec.ts` crosses those ways with every
 * state of the app, so a new place needs a way there, and then its row here.
 * A link in the panel calls `choose` of the panel, which is one place (`Sidebar.tsx`), so a new link is no new place.
 */
const PLACES: Record<string, readonly (readonly [code: string, ...ways: string[]])[]> = {
  'app/RevisionBanner.tsx': [["setTab('notes')", 'the notes on the notice of a new revision']],
  'app/Shell.tsx': [
    // The start screen has no map, so its first walkthrough has no state before it: the board opens as it does on a reload.
    ["type: 'walkthroughStarted'", 'a reload'],
    ['clearSelection(', 'Escape'],
    ["type: 'walkthroughStarted'", 'Start in the panel', 'Start on the Overview'],
  ],
  'app/stepBack.ts': [
    ["type: 'select'", 'a click on the empty map', 'Escape'],
    ["type: 'select'", 'the fit button', 'the key of the fit button', 'Space'],
    ["type: 'select'", 'a part on the Overview', 'a part in the search'],
    ["type: 'select'", 'the link to the notes on the Overview'],
    ["setTab('notes')", 'the link to the notes on the Overview'],
  ],
  'canvas/Canvas.tsx': [
    ["type: 'select'", 'a click on a box', 'a click on the name of a box', 'Enter on the name of a box', 'a name of the far view'],
    ["type: 'select'", 'a bundle of the far view'],
    ["type: 'select'", 'Enter on a part'],
    ["type: 'select'", 'a click on a part'],
    ["type: 'select'", 'a click on a line', 'Enter on a line'],
    ["type: 'select'", 'a new drawing'],
    ["type: 'select'", 'a click on a drawing', 'Enter on a drawing'],
    ['clearSelection(', 'a click on the empty map'],
  ],
  'canvas/RelationshipEdge.tsx': [["type: 'select'", 'a click on the words of a line']],
  'commands/list.ts': [
    ["type: 'select'", 'a walk along the lines, by key'],
    ['.askSend(', 'the notes in the search', 'the key of the notes'],
    ['putAllAway(', 'the fit button', 'the key of the fit button', 'Space'],
    ['playWalkthrough(', 'a walkthrough in the search'],
    ['showOnMap(', 'a part in the search'],
    ['showOnMap(', 'a line in the search'],
  ],
  'inspector/BoardView.tsx': [
    ["setTab('notes')", 'the button of the notes'],
    ['playWalkthrough(', 'Start in the panel'],
  ],
  'inspector/Drafts.tsx': [
    ["type: 'select'", 'words not saved, in the notes'],
    ['goToStep(', 'an answer to a note on a step in the notes'],
    ["type: 'select'", 'words not saved, in the notes'],
  ],
  'inspector/NotesButton.tsx': [["setTab('notes')", 'the button of the notes']],
  'inspector/NotesPage.tsx': [
    ['goToStep(', 'an answer to a note on a step in the notes'],
    ['goToStep(', 'an answer to a note on a step in the notes'],
    ["type: 'select'", 'Reply in the notes'],
    ['showOnMap(', 'the drawing that a send leaves out'],
  ],
  'inspector/Sidebar.tsx': [
    ["type: 'select'", 'a part in the connections of a part', 'a part in the panel beside the Overview', 'an answer in the notes', 'a note in the notes'],
  ],
  'inspector/goBack.ts': [
    ['playWalkthrough(', 'Back in the panel'],
    ["type: 'select'", 'Back in the panel'],
    ["type: 'select'", 'Back in the panel'],
  ],
  'inspector/notes.tsx': [
    ['goToStep(', 'a note on a step in the notes'],
    ['.askSend(', 'the key of the notes'],
  ],
  'inspector/walkthroughStep.ts': [['playWalkthrough(', 'a note on a step in the notes']],
  'overview/Views.tsx': [['showOnMap(', 'a part on the Overview', 'an open item on the Overview']],
  'overview/actions.ts': [
    ['showOnMap(', 'a part on the Overview'],
    ['playWalkthrough(', 'Start on the Overview', 'the first walkthrough on the Overview'],
    ["type: 'select'", 'Continue on the Overview'],
    ['playWalkthrough(', 'Continue on the Overview'],
    ['showNotes(', 'the link to the notes on the Overview'],
  ],
  'scenarios/WalkthroughBar.tsx': [['playWalkthrough(', 'the next walkthrough, from the last step']],
}

/** What the code calls to choose something. The declarations of these names are not calls. */
const CHOOSES =
  /\{ type: 'select'|dispatch\(\{ type: 'walkthroughStarted'|(?<!function )\b(?:showOnMap|showNotes|putAllAway|clearSelection|playWalkthrough|goToStep)\((?![a-z]+\??: )|setTab\('notes'\)|\.askSend\(/g

const src = join(import.meta.dirname, '../src')
const found: Record<string, string[]> = {}
for (const entry of readdirSync(src, { recursive: true, withFileTypes: true })) {
  const path = join(entry.parentPath, entry.name)
  const file = path.slice(src.length + 1).replaceAll('\\', '/')
  if (!entry.isFile() || !/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file) || file.startsWith('test/')) continue
  // An action is written as `{ type: 'select'; … }` where it is declared, and with a comma where it is sent.
  const calls = [...readFileSync(path, 'utf8').matchAll(CHOOSES)].map(([call]) => call.replace(/^(dispatch\()?\{ /, ''))
  if (calls.length > 0) found[file] = calls
}
delete found['app/state.ts']

describe('the table of the ways to choose something', () => {
  it('names every place in the code that does', () => {
    expect(found).toEqual(Object.fromEntries(Object.entries(PLACES).map(([file, places]) => [file, places.map(([code]) => code)])))
  })

  it('names only ways that the browser test takes', () => {
    const names = new Set(WAYS.map((way) => way.name))
    const unknown = Object.values(PLACES).flatMap((places) => places.flatMap(([, ...ways]) => ways.filter((way) => !names.has(way))))
    expect(unknown).toEqual([])
  })
})
