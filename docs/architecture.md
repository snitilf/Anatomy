# Architecture

The glossary defines the words this page uses for the parts of Anatomy: [GLOSSARY.md](GLOSSARY.md).

Anatomy is a static browser app.
It has no accounts.
The only server code is the small local server that serves the app, and the folder bridge in it (see [With the bridge](#with-the-bridge)).
After the page loads, no request leaves `127.0.0.1`.
All board processing happens in the browser tab.

## Two layers of data

A board has two layers of data.
The app stores the two layers separately.

| Layer | Written by | Contents |
| --- | --- | --- |
| Base board | An agent or a person, outside the app | Parts, connections, items, scenarios, and answers to feedback. See [board-format.md](board-format.md). |
| User layer | The user, inside the app | Moved cards, card sizes, the places the map holds cards at, notes, questions, links, drawings, proposed parts, moved connection ends, and resolved items. |

The app never edits the base board.
When a new revision of the base board arrives, the user layer stays.
The app then compares the user layer with the new base board.

## Modules

A pure function is a function that only turns its input into a result.
It changes nothing outside itself.
Logic lives in pure functions with unit tests.
React components read from the app state and dispatch actions.

| Folder | Owns | Depends on |
| --- | --- | --- |
| `src/board/` | Board schema (including `responses`), validation with problem codes and hints, the warnings only the `anatomy` tool shows, schema key order, JSON Schema export. | `zod` |
| `src/layout/` | Geometry, the layered layout, card sizes, push apart, and a rect per card from the user's positions and sizes. | `src/board/`, `@dagrejs/dagre` |
| `src/layer/` | User layer schema, every edit as a pure function, fingerprints, board comparison, note status, export files. | `src/board/`, `src/layout/` |
| `src/feedback/` | The `anatomy-feedback` format and the pure builder that turns a layer into feedback. | `src/layer/`, `src/layout/` |
| `src/cli/` | The `anatomy` tool without file access: commands, output, and the corpus of broken boards for its tests. `bin/anatomy.ts` connects it to Node. | `src/board/` |
| `src/workspace/` | Where work is kept: the one IndexedDB database, the project folder behind a small interface, the save queue, and the board watcher. | `src/board/`, `src/layer/` |
| `src/text/` | Safe renderer for the Markdown subset. | `react` |
| `src/lessons/` | Built-in lesson catalog and lesson components. | `react` |
| `src/app/` | App state (one pure reducer in a zustand store, with undo history), the screen state, the workspace provider, shell, top bar, empty states, dialogs. | all of the above |
| `src/export/` | The SVG picture of the map. | `src/canvas/`, `src/feedback/`, `src/whiteboard/` |
| `src/commands/` | The one list of commands, their keys, the command menu, and the single key listener. | `src/app/`, `src/canvas/` |
| `src/canvas/` | The React Flow map: cards, group areas, connections, user links. | `@xyflow/react`, `src/app/` |
| `src/whiteboard/` | The tool bar, the draw surface, the ink layer, text and sticky notes, proposed parts, and the handles that move line ends. | `@xyflow/react`, `perfect-freehand`, `src/app/`, `src/layer/` |
| `src/inspector/` | The sidebar: a view for every kind of selection, notes and the agent's answers, and the Review tab. | `src/app/`, `src/commands/`, `src/text/` |
| `src/overview/` | The Overview page. | `src/app/`, `src/commands/` |
| `src/scenarios/` | The walkthrough bar: step state, highlights, and captions. | `src/app/`, `src/commands/` |
| `src/notes/` | Note targets in words, the review counts after an update, and the undo toast. | `src/layer/`, `src/app/` |
| `src/theme/` | Theme choice (system, light, dark), stored in `localStorage` and applied as `data-theme` on `<html>`. The script that sets the theme before the first paint is the file `public/theme.js`, because the Content Security Policy blocks inline scripts. | `react` |
| `src/styles/` | Design tokens: colors for both themes, type scale, spacing, radii, and control sizes. | none |

Each kind of control (buttons, list rows, the segmented control) has one owner file, and every other style sheet reaches it through a shared class.
`src/styles/controls.test.ts` counts hand-written control styles outside the owner files against `src/styles/controls.baseline.json`.

The app is made for computers.

## Cards and the map

Every card has a rect, which is its position and its size.
`placeCards` in `src/layout/cards.ts` gives the rect of every card.
A position that the user set wins.
The position in the board comes next, then the place the map holds the card at (see [A new revision](#a-new-revision)), and the layered layout comes last.

A size that the user set wins over the size of the text in the card.
The text size is 240 wide and at least 112 tall, on an 8 px grid.
A resized card stays between 224 by 112 and 480 by 320.

A part where a walkthrough starts carries a small play mark inside its card.
The mark takes the top right corner, or else the bottom left, or else the top left, where the title moves in to keep clear of it.
A walkthrough starts at the first thing its first step is about: that part, or the part a connection runs from.
`walkthroughStarts` in `src/scenarios/starts.ts` works it out.

### The layout

The layout in `src/layout/autoLayout.ts` is a left-to-right flow that follows the connections.
It uses dagre in two passes.
In the first pass, it lays out the members of each group.
In the second pass, it treats each group as one block among the loose cards.

The layout is a pure function of the board.
It never reads the window size or the sizes that the user set, so a resize never moves the other cards.
It aims at a fixed shape: the free map area of a 1440x900 and a 1280x800 window with the sidebar docked.
It tries several shapes for the groups and for the whole, and keeps a layout that reads clean: few crossings, few connections that run right to left, and every label placed.
Inside a group the flow keeps its reading order, and a branching flow is never wrapped into rows.
On a board of up to 16 parts, the layout routes its few smallest shapes to count line crossings.
A larger board takes the smallest shape.
A board of more than 24 parts is read in the far view, so it keeps roomier gaps.
A connection that closes a loop never counts in these choices, so closing a loop never moves its cards.

If some cards have a board position, the layout places the other cards as a block to their right.
A drop or a resize can cover other cards.
`pushApart` in `src/layout/push.ts` pushes the covered cards aside, 40 units away, for at most three rounds.
The app saves the dropped card and every pushed card in one action, so one undo puts them all back.

### A new revision

A new revision of the open board keeps the map still.
When a revision adds, removes, or changes parts or connections, `placeRevision` in `src/layer/places.ts` stores where every card was drawn in the layer, as `placed`.
From then on every card keeps its place, so no card that survives moves against the others.

`placeBeside` in `src/layout/beside.ts` puts a part that the revision added next to a neighbor on the map: a part it is joined to, or else a part of its group.
It takes the nearest free spot along the flow.
A part with no neighbor on the map goes to the right of everything.
A part that the revision moved to another group is placed like a new part, and its marks go with it.

The map is tidied, with undo, only when a new part has no room, because its group area would reach over another group.
The revision then lays the whole board out again, as **Tidy layout** does.
A toast, "Layout tidied to make room for new parts", offers Undo.

Marks, text, sticky notes, and proposed parts are stored in board coordinates.
For this reason, the first mark or proposed part also stores where every card is drawn (`holdPlaces`), so a later change to the layout never slides a card out from under them.

The map marks what the revision did until the user clicks **Mark changes seen** in the Review tab or the command menu (`revisionMarkers` in `src/canvas/revisionMarkers.ts`).
A new or changed part or connection carries a tab with the word New or Changed.
A part that the revision removed stays as a ghost, a faint hollow card with its name struck through and the tab Removed.
The layer keeps the board that the reader last saw with nothing left to review (`reviewed`), and the app measures every board that opens from it.
For this reason, the marks survive a reload and a revision written while the app was closed.
The far view reads groups, so it shows no tabs and no ghosts.

### What arrived: the banner, the count, and the comparison

`revisionSummary` in `src/layer/revisionSummary.ts` is the one place that counts what a revision did.
It takes the added, changed, and removed parts and connections from `diffBoards`, and the answers from `responses`.
It counts only the answers to items in `layer.sent`, and none when the revision does not rise.
`summaryLine` turns the count into one sentence, such as "Revision 2: 5 answers, 1 new part, 1 changed part."

The reducer keeps the summary as `revisionNotice`.
`RevisionBanner` shows it at the top of the map until the user clicks **Review** or **Dismiss**.
`useTabTitle` puts the count in front of the title of the browser tab, as "(4) Anatomy", while the banner is there.

After a send, the Send button reads **Waiting for the agent** while the revision that was sent is still the one open, some of the items sent have no answer, and the user has nothing new to send (`waitingForAgent` in `src/feedback/waiting.ts`).
The wait comes from `layer.sent`, so a reload keeps it.

A changed part, connection, or board shows what changed in its details, with the words that left struck through and the words that came underlined (`diffText` in `src/inspector/textDiff.ts`).

When the latest `board.json` cannot be opened, the board that is open stays, and a quiet notice says why.
The file is either not a valid board, or valid with a revision that is not higher.
A file that holds the open board unchanged says nothing.

**Tidy layout** in the command menu lays the board out again, as if it opened for the first time.
It is one step of undo.

### Connections

Routing, labels, and group areas read the card rects and never a fixed card size.
Every connection has straight runs with rounded corners (`src/canvas/routing.ts`).
The router picks the first of three shapes that fits:

1. A straight run, when the two ends line up.
2. An elbow on a free track of the gap between the cards.
3. A path that A* finds around the cards.

The search adds a cost for each turn, for a run along or across a line that is already drawn, and for a run through a group area that neither end belongs to.
In such an area, the lane along a border costs more, because a line there reads as a second outline of the group.
A connection leaves a card on the side that faces the other card.
A connection to a card that lies behind it and on another row takes one bend when that bend is free: it leaves from the bottom or the top, or it arrives at the top or the bottom.
The bend is free when it is clear of every card and group name, outside every group area that neither end belongs to, and not along a group border.
A free bend is drawn as it is, even across other lines.
A connection whose cards did not move keeps the sides it had, so a card that moves elsewhere on the map does not turn its line.
The bundles of the far view and the lines that the layout draws to compare its shapes keep the plain side-to-side rule.
Tracks are 16 units apart, so parallel lines do not run on top of each other.
Labels keep off every card, every line, and every other label.
A label that has no place on one line tries two lines.
A label sits on its line, near the middle of a run where it can.
It moves along a long run, and only then beside a run, when the line has no free stretch that keeps the label shown down to about 55% zoom.
A label moves from beside its line onto it only at the same width or narrower, so the labels placed after it keep their room.

While the user drags or resizes a card, the app redraws only the connections of that card, as plain elbows with no labels.
After the drop, one full layout pass routes the connections and places the labels.

### The camera and the detail levels

The camera in `src/canvas/camera.ts` keeps the map inside limits that it works out from the content.
The map zooms out only until the whole content fits, and never needs more than 100%.
It zooms in to 200%.
Every camera move that the app makes goes through `clampViewport`.
A walkthrough step moves the camera only when a part that the step is about lies outside the free area of the map.

A two-finger swipe on a trackpad pans the map.
A mouse wheel notch, a pinch, or Ctrl or Cmd with the wheel zooms it.
You can also pan by dragging the empty map, with Space held, or with the Hand tool.

The map has three detail levels, chosen from the zoom:

- `full`, at 75% and up: cards show their title, summary, and badges, with every line and label.
- `title`, from 45% to 75%: cards show their title alone, and keep every line and label.
- `far`, below 45%: groups show as named blocks, and lines bundle per pair of groups.

Opening a board picks the level from its fit zoom alone.
After that, each boundary has a band (79% to leave the title level, 49% to leave the far view), so a resize of a few pixels at a boundary does not flip the level back and forth.
Whenever a view hides lines or labels, a quiet line in the bottom right of the map says what is hidden.

## User layer, version 2

```ts
interface Layer {
  format: 'anatomy-layer'
  schemaVersion: 2
  boardId: string
  positions: Record<string, { x: number; y: number }> // only the cards the user moved, by component ID
  sizes: Record<string, { width: number; height: number }> // only the cards the user resized
  placed?: Record<string, { x: number; y: number; width: number; height: number }> // where the map holds every card, once it must hold still
  notes: Note[] // note or question about the board, a component, or a relationship
  links: Link[] // a line the user drew between two parts
  marks: Mark[] // whiteboard: stroke, rect, ellipse, arrow, text, sticky
  proposals: Proposal[] // a new part the user sketched: label, summary, rect
  reconnects: Reconnect[] // { relationshipId, from?, to? }: moved ends of an agent connection
  archive: ArchiveEntry[] // items the agent resolved or the user dismissed, each with its answer, restorable
  answers: Answer[] // { id, response }: the agent's latest answer to an item still on the map
  kept: string[] // answers the user kept, by item ID
  sent?: Sent // what was sent to the agent so far, with a fingerprint per item
  // The board the reader last saw with nothing left to review.
  // It must pass `checkBoard`, or the app drops it.
  // A new board `schemaVersion` needs an upgrade of this field.
  reviewed?: Board
  // The stamp of the board that `placed` was made for: the revision plus a hash of the parts, their groups, and the ends of the connections (`layoutStamp` in `src/layer/fingerprint.ts`).
  // A board with the same stamp opens without being placed again.
  laidOut?: string
}
```

The Zod schema in `src/layer/model.ts` is the source of the types.
It sets a cap on every list, on the points of a stroke (2000), on text lengths, and on coordinates.
When the layer has a top-level field that this version does not know, the app leaves the field out and the user's work still opens.
In a project folder, the app first keeps the whole file as a kept copy, and a notice names it.

The IDs of the items that the user makes have a prefix:

- `note-` for a note or question.
- `link-` for a link.
- `mark-` for a mark.
- `part-` for a proposed part.
- `edit-` for a reconnect.
- `feedback-` for a feedback file.

A part is a component of the board or a proposed part.
For this reason, links, arrows, and moved connection ends can join either kind.
`readLayer` still opens a version 1 overlay (`anatomy-overlay`) and a version 1 export file, and upgrades them.

### Note status

The app computes the status of a note and never stores it:

- `current`: the target exists and its fingerprint matches.
- `possibly-outdated`: the target exists, but its content changed since the user wrote or confirmed the note.
- `needs-relinking`: the target no longer exists in the base board.

A link whose part is missing also has the status `needs-relinking`.
The app never deletes or moves a note or link by itself.
It moves only an item that the agent adopted, into the archive, and the user can restore it from there.

A fingerprint is a short hash of the meaning of a part or connection, without its position.
For a component, it covers label, summary, explanation, group, inputs, outputs, and source.
For a relationship, it covers from, to, kind, label, explanation, and source.
For the board, it covers title, goal, and scope.

## Undo and redo

The app state keeps a history of earlier layers for the open board.
The history holds up to 100 steps, in memory.
Every change to the layer is one step: a drop of one or more cards, a run of arrow keys, a resize, a tidy of the layout, and a change to a note, link, mark, proposal, reconnect, or archive.
Selection, tool, theme, camera, and walkthroughs are not part of the history.
Opening a revision and sending feedback are barriers, so nothing before them can be undone.
A merge with the notes of another window is no step.
Each step is made again on top of the merged layer, so an undo takes back only what this page did.
`carryOver` in `src/app/history.ts` notes the merge, and a step is made again only when it is undone or redone, so work that comes in costs one merge and not one for each step.
Work that comes in again before the page changes joins the work before it.
When a step cannot be made again, the undo or redo changes nothing and the history starts new.

Cmd or Ctrl with Z undoes.
Cmd or Ctrl with Shift and Z redoes, and so does Ctrl+Y.
Text fields and dialogs keep their own undo.

## Commands

Every user action with a name is one entry in `COMMANDS` in `src/commands/list.ts`.
An entry has an ID, a group, a label, an icon, and its keys.
It also says when the command shows and when it is enabled.
The command menu (Cmd or Ctrl with K), the top bar buttons, the tooltips, and the keys all read that one list, so a new action needs a change in one place only.
`boardCommands` makes the commands that depend on what is open, such as one per example, walkthrough, part, and connection.

`useCommand(id)` gives a button the label, the printed shortcut, the state, and a way to run the command.
One `keydown` listener, in the capture phase on the document, runs the shortcuts.
A single key does nothing while a text field, a dialog, a menu, or a popover has focus.
Escape leaves a tool before it clears the selection.

The shortcut sheet (`?`, or Cmd or Ctrl with `/`) is drawn from the same list, so it cannot go out of date.
It shows a row for every command that has keys, in the section its group names.
A command with `sheet: false` is left out, such as the four Escape commands that the sheet shows as one row, `Close or go back`.
`sheetKeys` says which keys the sheet prints when they differ by platform, as for redo.

## The whiteboard

The tool bar at the bottom of the map holds these tools:

- Select (V).
- Hand (H, or hold Space).
- Pen (P).
- Rectangle (R).
- Ellipse (O).
- Arrow (A).
- Text (T).
- Sticky note (S).
- New part (N).

The tool in use is screen state and is not part of the history.
Escape or V returns to Select, and every tool except the pen returns to Select after one use.
In a walkthrough, only Select is available.

A drawing tool puts a surface over the map (`DrawSurface`) that captures the pointer.
The line or shape in progress lives in a ref, and the app draws it once per frame through SVG attributes and never through React state.
When the user lets go, the app saves one mark.
A click with Text, Sticky note, or New part opens an editor in place, and the app saves what the user typed when the editor loses focus or the user presses Escape.

Pen lines, rectangles, ellipses, and arrows are one SVG in board coordinates, above the cards and the labels (`InkLayer`).
Marks are never obstacles for the lines and are never pushed.
Text, sticky notes, and proposed parts are React Flow nodes.
A proposed part is a card in every way: links join it, lines route around it, and a drop or a resize pushes it and is pushed by it, in the same undo step.

### Arrow ends and moved connection ends

An arrow end attaches to a part, to a connection at a place along its drawn line (`t` from 0 to 1), or to a free point (`attachAt` in `src/whiteboard/geometry.ts`).
An attached end follows its part or line when that moves.

A selected connection, link, or arrow shows a handle at each drawn end.
When the user lets go, `endDropAction` turns the drop into one action: a connection end moved to another part (`reconnected`), a link end moved, or an arrow end attached again.
The app draws a connection with a moved end where the user put it, in the color of the user, and keeps the original under it at 60% opacity.
If the user drops the end back on its original part, the app removes the edit.
The connection view in the sidebar has the same moves as pickers, for the keyboard.

## The sidebar and the Overview

The sidebar has two tabs: **Details** and **Review**.
The app keeps its width (300 to 520 px) and whether it is open, for each browser.
At 1100 px or more, it is docked beside the map.
Below 1100 px, at every width, it is a drawer over the right edge of the map.
At 760 px or less, a board that fits only in the far view opens on the Overview the first time.

The drawer starts closed on every board.
It opens when the user presses the sidebar button or `]`, or selects a part, a connection, or another item.
It stays closed while a walkthrough plays.
It closes with the button, with `]`, with the first Escape, or with a click on the empty map.
A second Escape clears the selection.

With nothing selected, the sidebar shows the board view.
On the map, the board view has the title, the goal, the facts (revision, parts, connections, last sent), Start here, every part under its group, the scope, the user's own items, and the notes on the whole board.
On the Overview, the page already shows all of that, so the board view keeps only what changed in the board in this revision and the notes on the whole board.
With no such notes, it says that a row selected on the page shows there.
A selected part shows its summary, source, explanation, inputs and outputs, connections, open items, citations, and notes.
A lesson dialog is not part of the sidebar, so resizing across a width keeps it open.

The Overview page (`src/overview/`) is the second view of a board, next to the map.
The top bar switches between them with Map and Overview.
The page is one column of sections in one reading order: the title and the goal, "Needs you" when something waits, Start here, Parts, Connections, Open questions, Yours, Scope, and a last line with the revision, the last send, and the watched file.
"Needs you" appears only when answers, relinking, outdated notes, revision changes, or unsent items wait.
A fixed list at the left has a filter, a link to each section with its count, and a link to each group with its tiny map.
Below 900 px, that list becomes a row above the column.
A row opens in place, and a selected row shows in the sidebar.
Parts are listed under their groups, and Open questions lists every open item under its kind (Questions, Unknowns, and Assumptions).
The sidebar starts closed on the Overview.

## Feedback and answers

Send to agent (`src/app/SendMenu.tsx`) is the primary action of the top bar, on `Cmd+Enter` or `Ctrl+Enter`.
It opens a popover that shows what will go, writes `.anatomy/feedback.json`, and copies a short prompt.
If the user opened the board as a file or as an example, the app downloads `feedback.json` instead, and the prompt says that the file is in the Downloads folder.
The copy starts first, inside the press, because browsers allow a copy only there.
The app writes the agent files (see [Open folder](#open-folder)) on the first send.

### The feedback file

`buildFeedback` in `src/feedback/build.ts` turns the layer into an `anatomy-feedback` file, version 1.
Each item says what the user meant in board terms and never in pixels.
The item types are in [the authoring guide](authoring-guide.md#9-the-feedback-file).
The app reads marks against the lines that the map draws, routed around the cards.

A send holds every item that is new or changed since the last send, and every item that was sent before and still has no answer.
For this reason, a second send never drops what the first send held.
The file lists deleted items that were sent before as `withdrawn`.

### The answers

The agent answers in the `responses` of the next board revision.
When a revision opens, `receiveAnswers` in `src/layer/edits.ts` keeps each answer in the layer next to its item, so a later revision without answers does not lose it.
The app never takes in an answer twice, so an item restored from the archive stays restored when the same revision opens again.

An adopted item moves to the archive when the answer names what changed and every named ID is on the board.
Otherwise, it stays with its answer.
Declined and answered items keep their answer until the user settles them.
Each one shows in the Review tab with **Keep**, **Dismiss**, and **Reply**:

- **Keep** records the answer in `layer.kept`.
  The item and its answer stay on the map, and the answer no longer waits for a decision.
  A later revision that answers the same item again clears the mark.
- **Dismiss** archives the item and its answer as one step of undo.
- **Reply** opens an empty note input on the item's target, so the user can follow up.

**J** and **K** step through the answers that wait, one card at a time, and the map follows.
The keys work only while the Review tab is in front, and never while a text field has the focus.

The Review tab lists these things:

- The answers that wait for a decision, with the adopted items of this revision under them.
- The notes whose part changed (possibly outdated) and the notes and links whose part left the board (needs relinking).
- Each moved connection with its old ends.
- The ends that the user asked for, and whether the board now has them.
- The rest of the archive, which the user can restore.

Each item is listed in one group only (`reviewGroups` in `src/notes/review.ts`), and the counts of the tab and of "Needs you" count it once.

## Export file

```json
{ "format": "anatomy-export", "schemaVersion": 2, "exportedAt": "...", "board": { }, "layer": { } }
```

The app opens a bare board file of up to 1,000,000 bytes.
It also opens an export file of up to 2,000,000 bytes.
A version 1 export file holds an `overlay` instead of a `layer`, and the app upgrades it when it opens.
An export file is valid only if the `boardId` of the layer matches the `id` of the board.

## SVG picture

**Save as SVG** in the command menu saves the map as a picture file.
The file name is the board title in lowercase words joined by hyphens, with the board `id` as the fallback.
The picture holds every part with its name and summary, every group with its name, every line with its label, and everything the user added: parts, links, moved line ends, drawings, text, and sticky notes.
It does not hold the lesson icon, note counts, revision tabs, or the label of a line that the map hides because it has no free place.

`boardToSvg` in `src/export/boardSvg.ts` is a pure function of the board, the layer, and a palette of resolved colors.
It uses the same card placement and line routing as the map (`solveMap` in `src/feedback/build.ts`), so the picture has the same layout.
The same input always gives the same file.
Text widths come from font tables and not from the browser, so a font that has not loaded yet changes nothing.

The file is plain data.
It has no link, style sheet, script, picture, or `url()` reference, and it reads nothing from the board as markup or as an address.
Every word is escaped, and characters that XML does not allow are dropped.
The only web address in the file is the SVG namespace.
`saveBoardSvg` in `src/export/saveSvg.ts` reads the theme in use, turns each color into a plain `#rrggbb` or `rgba()` value, and starts a download.
The app loads this code only when the user saves a picture.

## Where the work is kept

There is one workspace for each project.
The app can keep the workspace in two ways.

### Open folder

The user opens the project with **Open folder**.
The app chooses how by feature and never by the name of a browser (ADR 0008):

1. When the browser has a folder picker (`showDirectoryPicker`), the app uses it.
2. Otherwise, when the page was served with a bridge, the user pastes the path of the project, and the bridge reads and writes the files.
3. Otherwise (the hosted copy, or a plain file server, in a browser with no picker), the user opens a board file.

Both folder paths give the same `Folder` object to the rest of the app, so watching, saving, sending, and revisions work the same.
The app uses these files in the folder:

| File | Written by | Purpose |
| --- | --- | --- |
| `.anatomy/board.json` | The agent | The board. The app only reads it. |
| `.anatomy/layer.json` | The app | The user layer, saved a moment after each change. |
| `.anatomy/kept/parked.<board ID>.json` | The app | The user layer of a board that is no longer in the folder. It returns with that board. |
| `.anatomy/kept/copy.<16 hex>.json` | The app | A text that a save would have dropped, or the layer of the page before it took in a version that no window saved. The name comes from the text, so the same text is kept once. |
| `.anatomy/kept/.gitignore` | The app | It keeps the `kept` folder out of git. |
| `.anatomy/layer.backup.json` | An earlier version | A layer that 0.2.0 or older kept. The app reads it and never writes it. |
| `.anatomy/feedback.json` | The app | What the user sends to the agent. |
| `.anatomy/README.md` | The app | The short core for agents: the files, the commands, the rules an agent must keep, and the topic index. |
| `.anatomy/guide/<topic>.md` | The app | One topic of the authoring guide, read on demand. |
| `.anatomy/board.schema.json` | The app | The JSON Schema of a board, with a `$comment` mark as its first key. |
| `.anatomy/anatomy.mjs` | The app | The `anatomy` tool that checks and edits a board. |
| `.anatomy/patch.json`, `.anatomy/board.prev.json` | The agent, then `apply` | The last patch, and the board before it. |

The app keeps the folder handle in IndexedDB, or the path that the user typed when it uses the bridge.
After a reload, the app opens the folder again if the browser still allows it.
Otherwise, it shows "Reopen" with the folder name, because the browser needs a click to ask again.
With the bridge, no click is needed: the app opens the typed path again.
When that folder is gone, the app shows the start screen, with the message "Anatomy could not find the folder" and its name or path, and never "has no board yet".
A folder is gone when the folder itself is missing: the bridge answers `404 missing` to `open`, and for a picked folder the handle cannot list its entries.
`Folder.gone()` asks that question on both paths, and the save queue asks it again when a save into a folder fails, so a save into a folder that was removed or renamed says so (and keeps Try again and Download a copy).

The start screen and the Open menu list the last 5 folders that were opened, newest first.
The list is the `recentFolders` key of the `meta` store, with one entry for each folder: a handle of the picker, or `{ bridgePath }` for a folder of the bridge, which includes a folder that the command `anatomy` opened.
Two tabs can add at the same moment, so a write reads and changes the list inside one Web Lock (`anatomy:recent-folders`), or one queue in the page where there is no lock.
A row of a folder that is gone says so and offers only "Remove from the list".
The `folderIds` key of the same store gives each folder of the picker an ID of 32 hex characters, for the last 32 folders.
A handle that has no ID yet gets one when the user picks it, the page opens it again, or a row opens it.
The save log names a folder of the picker by this ID, so two folders with the same name do not share a log.
Opening a row goes through the same check for unsaved notes as any other open, and a folder of the picker asks for its permission in the click itself.

When the page closes or reloads while a save waits or failed, the browser asks the user first (`beforeunload`), and the app tries the save once more.
With `npm run dev`, the Vite client reloads the page when its server is back, and that reload waits until every change is saved.
Browser storage that failed at start saves nothing, so there the browser asks only when the user has work on the board.

A layer is never replaced unseen (ADR 0012).
The rules are in `src/workspace/layerFile.ts`, which loads with the first folder.

| What an open finds in `layer.json` | What happens |
| --- | --- |
| The layer of the board | It opens. A file from a later version is first kept as a copy. |
| No file, or an empty one | The parked layer of the board is written there, if one exists. The parked file stays until a save changes the layer. |
| The layer of another board | That layer is parked, then as above. A different text that is parked there already becomes a kept copy first. |
| A text that is no layer | It is kept as a copy, and the board opens with no notes. |
| A file that cannot be read | The board opens with no notes, and no save writes over the file until it can be read. |

A parked layer of the board that is there next to a layer of the board is merged into it, and the result is saved at once.
The layer of another board is parked again right before and right after the first save, unless somebody replaced it.
When a copy or a parked layer cannot be written, the board opens all the same, and the first save does that before it writes.

A save of `layer.json` names the version of the file that it replaces.
An ordinary save reads nothing.
When the file holds another version, the save reads it and does one of these steps, at most 3 times:

1. The file is gone: the save writes it again, and only when it is still gone.
2. It holds a layer of the same board: the save writes what `mergeLayers` makes of both.
   What the merged layer does not hold of theirs is kept as a copy first.
3. It holds no layer, or fields of a later version: the text is kept as a copy first.
4. It holds the layer of another board: the save leaves it and parks its own layer.
5. It cannot be read: the save fails with a notice that names the file, and each later one looks again.
   The notice goes when the file can be read and the save worked.

A version of `layer.json` that undoes work of the page is also a case for a kept copy, and the page keeps its own layer first, unless the version is explained.
It undoes work when it lacks or rewords an item, moves a card back or drops its place or size, drops a kept answer, or drops or rolls back the reviewed state (`losesWork` in `src/workspace/layerFile.ts`).
A version is explained when this page wrote or parked it, when the server names the same line as for the version that the page knew, or when the save log holds an unbroken row of saves from the version that the page knew to the one it found (ADR 0012).
Whatever is not explained was put there by a program outside Anatomy, and the page says so: "Another program changed layer.json. Your notes from before are kept as <copy>."
A version that only adds items needs no copy, and an item that another window deleted or a card that another window moved goes with no copy.
When the copy cannot be written, the page keeps the notes and says that it did not save.

The save log is in `src/workspace/saveLog.ts`.
It holds the last 256 saves for each of 16 folders, with an absolute counter, so that a page reads where the log stands (its place) before it reads the file.
The windows of one browser announce their saves over a `BroadcastChannel` named `anatomy-saves`, with the folder key, the version replaced, and the version written.
A message that is late, out of order, twice, or lost can cost one more copy and never a note.

The page gets a notice for each thing that was kept, as it happens, and the notice of a stopped server does not replace one.
When a save merged, the page takes the merged layer before anything else is written (the action `layerMerged`).
When the user changed the same item while that save ran, the version that the page does not show waits in `toKeep` of the app state, and it is a kept copy before the next save.
A notice that names a copy stays while the board ID is the same.

Before a board file, a folder, a board of this browser, an example or the start screen replaces the open board, `leaveOpen` in `src/app/workspace.tsx` saves what is open.
The last check is in the same step as the switch, and a change after it starts the save and the reading of the layer file again.
When the save fails again, or takes longer than a second, a dialog asks: stay, download a copy, or leave without saving.
The dialog closes by itself when the save works.
After "leave without saving", a save of the board that left can still finish and be written.
When it fails, the next board shows no failure and no Try again, and that save is never tried again.
Each save notes how many times the user had left without saving when it was handed to the queue, and that count tells whether its failure belongs to the board that is open.
The count is read once the failure is known, so leaving while the page asks whether the folder is gone counts too.
A board file whose notes differ from this browser leaves the board when the user picks which notes to use.
A board with another ID that the agent writes waits instead, until the notes of the open board are saved.
It also waits while an open that the user asked for saves what is open or asks, so the click and the answer still count.

An editor (`NoteEditor`, `SavedField`, and the editor on the map) compares with the words it opened with, through `src/app/otherWindow.ts`.
With nothing typed it writes nothing.
When another window wrote the same words meanwhile, the action `presentKept` adds the present layer to `toKeep` before the edit.
When another window deleted the item, the editor puts it back with what was typed.
A note editor also puts its words in `typed` of the app state (the action `noteTyped`), so they are not lost when the note goes from the page.
Before another board opens, the action `typedSaved` saves them into the note, as Save would, and takes them out of `typed`.
A revision of the board saves them into every note whose field closes because the selection goes.
Typed words belong to the notes on the page: the same board opened with the notes of another folder does not take them.
When an undo or a redo takes the note away, the words go into the step that brings it back.
When a new revision archives the note, the words go into the archive with it.

Two windows on one folder show each other's work with no reload, through the folder bridge and through the folder picker.
`watchLayer` in `src/workspace/watch.ts` looks at `layer.json` as often as the app looks at `board.json` (see below).
It skips a look while a save runs, and ignores a version that this page wrote or read before.
When the file holds a layer of the open board in another version, the page takes it in with `layerMerged`, and the next save replaces that version.
A save follows only when the page then holds something that the file does not.
A change that waited to be saved was made before, so what waits is the merged layer.
A file that is gone is written again by the next save, and then nothing counts as deleted.
A file of another board, a file that cannot be read, and a file with fields of a later version are left to the next save.
In both cases nothing writes the file at once, because `git stash -u` takes the file and gives it back later.
When the page holds notes, its save line says "Not saved", and opening something else saves them first: the save parks them when the file holds another board.
A file that comes back with the notes of the page makes the page saved again.
Before the page opens another board of the same folder, it reads `layer.json` once more, because a checkout can write the layer of that board before the page looked.
The rules above also settle what an earlier save could not read or write.
While writes of the page fail, such as in a read-only folder, the page still takes in a version that another window wrote, merged from the base that the save would use.

What comes in is calm.
`share` in `src/layer/share.ts` keeps every part of the layer that did not change as the same object, so only what changed is drawn again.
The view, the focus and the selection stay, and so does the text in an open editor.
A card in hand, and a card that the arrow keys moved and that is not saved yet, stay where the user has them (`keepMoving` in `src/canvas/Canvas.tsx`).

If `board.json` is missing, the app says so and offers **Copy prompt** and **How to make a board**.

While the page is visible, the app looks at `board.json` every 2 seconds, and while the page is hidden, every 10 seconds.
It also looks at once when the window gains focus.
Each look compares the modification time and the size of the file, and the app reads the file only after it stayed the same for two looks in a row.
A look that sees a change is followed by a second look 250 ms later, so a new revision shows 0.25 to 2.25 seconds after it is written, and not 2 to 4.
It opens the file only if the file is valid and its `revision` is higher.
A file that was read and not opened keeps the board that is open, and shows a quiet notice once for each change of the file (`onProblem` in `src/workspace/watch.ts`).
A board that does not open shows its problems in the notice panel (`Notices.tsx`).
The panel's **Copy problems for your agent** button copies the same list as plain text.

The app writes `README.md`, the topics in `guide/`, `board.schema.json`, and `anatomy.mjs` when the user clicks **Copy prompt** or sends feedback.
It also writes them once each time a folder that has a `.anatomy` board opens, in the background and only when it has write permission.
A failure there is ignored and never stops the open.
A folder with no board is not written until the user clicks **Copy prompt**.
Each file starts with a marker line, or for the JSON Schema a `$comment` key.
The app replaces a file that has the marker when its text changes.
A file without the marker is always the user's and is never replaced, even when its text equals Anatomy's.

`src/app/agentReadme.ts` holds the README core and builds every one of these files except the script.
The README text never changes between writes, with no date and no counter, so an agent harness that caches a stable prompt prefix can reuse it.
The topics come from `docs/authoring-guide.md` and nowhere else.
`src/cli/topics.ts` maps each topic to one or more `##` sections of the guide and takes them word for word.
A test fails when a section has no topic, so a new heading cannot drop out of the agent's text.

The folder layer writes only inside `.anatomy` and in two folders below it, `.anatomy/guide` and `.anatomy/kept`.
`filePath` in `src/workspace/folder.ts` turns a file name into that place and refuses any other name, such as one with `..`, a slash in the wrong place, or a hidden file.

The app checks the size of a file before it reads the file.
The limit is 1,000,000 bytes for `board.json`, 16,000,000 bytes for `layer.json`, and 2,000,000 bytes for every file that Anatomy writes itself.
A board that is too large is reported like any other board that cannot open.
A layer that is too large is left as it is, and the board opens without it.
A helper file that is too large is taken to be the user's own, and is kept.

#### With the bridge

A browser with no folder picker needs a small server on the user's own computer: `npm run dev`, or `node serve.mjs` from the release zip.
That server has a bridge: a few endpoints that read and write the `.anatomy` folder of a project, for the page it serves and for nothing else.
The code is `scripts/release/bridge.mjs`.
`serve.mjs` and the Vite plugin in `scripts/lib/bridge.ts` (the dev server and the preview server) both use it.
In the app, `src/workspace/bridge.ts` gives the endpoints the same `Folder` interface as the picker, and `src/app/FolderPathDialog.tsx` asks for the path.

Every rule below has a test in `scripts/bridge.test.ts`.

| Rule | How |
| --- | --- |
| Only the page the server served can call it | Each server run makes a token of 32 random bytes (hex). The server writes it into the HTML it serves as `<meta name="anatomy-bridge" content="...">`. Every bridge request must send it in the header `X-Anatomy-Bridge`. The compare is constant-time. Another site cannot read the HTML, and a custom header makes the browser ask first (a preflight), which the bridge refuses. |
| No other host name reaches it (DNS rebinding) | `Host` must be `127.0.0.1:<port>` or `localhost:<port>`, with the port the socket listens on. The remote address must be loopback. `serve.mjs` also answers 403 to every file request with another `Host`, so a rebound page cannot read the token in the HTML. |
| No other site reaches it | When `Origin` is present it must be `http://127.0.0.1:<port>` or `http://localhost:<port>`. When `Sec-Fetch-Site` is present it must be `same-origin`. The bridge never sends an `Access-Control-Allow-*` header and answers `OPTIONS` with 405. |
| The page cannot be framed | The server sends `X-Frame-Options: DENY` with the HTML. |
| A path never leaves `.anatomy` | The page never sends a file path. It sends a root id (16 random bytes, given by `open`) and a name. The name must be in the allow list: `board.json`, `layer.json`, `layer.backup.json`, `feedback.json`, `README.md`, `anatomy.mjs`, `board.schema.json`, `guide/<topic>.md` where the topic matches `^[a-z0-9]+(?:-[a-z0-9]+)*\.md$`, `kept/parked.<board ID>.json` with a board ID of the board schema, or `kept/copy.<16 hex>.json`. Anything else is 400. The list is written out in the bridge, not built from the request. |
| A link on disk cannot lead out | `.anatomy`, `.anatomy/guide`, `.anatomy/kept` and the file are checked with `lstat`: a symbolic link is refused (403), and so is a file with more than one hard link. A file that is replaced during a read is opened again, at most 5 times, then the answer is `500 io`. The real path of the folder that holds the file must start with the real path of the root plus a separator. |
| The app never writes the board | `PUT` of `board.json` is 403. The agent writes the board; the app only reads it. |
| Size | A read or a write over 16,000,000 bytes is 413, checked before the bytes are read. The page still applies its own smaller limit for each file (`readLimit`). |
| A write is whole or absent | The bridge writes `<name>.<random>.tmp` in the same folder and renames it. On any error it removes the temporary file. After the rename it syncs the folder where the platform allows it. |
| A write replaces only the version it names | A version is the SHA-256 of the bytes on disk. All writes and removals of one file run one after another, in one queue for all bridges of the process. The queue belongs to the identity of the project folder (`dev` and `ino`), because a folder can have two real paths. The check and the write are in one turn of that queue. The file is compared again just before the rename, because another program takes no part in the queue. So the check is exact for the pages of one server process. Two server processes on one folder have only the second compare, with a moment between it and the rename. A request waits at most 10 seconds for its turn, then it is `500 io` and never runs. A parked layer is never written without a version (`400 bad-request`). A version that is not `none` or 64 hex characters is 400, never a write without a check. |
| A copy is written once | The name of a copy must hold the first 16 hex characters of the SHA-256 of the body, else 400. The same copy again is 204 and writes nothing. A copy that holds another text is never replaced (`409 other-copy`). At most 200 copies exist. A full folder removes the oldest copies whose values newer copies of the same board hold, by the rule of `src/workspace/kept.ts`, with the time of each copy in whole milliseconds, and refuses with `409 too-many-copies` when too few can go. |
| The kept folder ignores itself | The first file in `.anatomy/kept` is `.gitignore` with `*`. No request can name it. |
| Only a parked layer is removed | `DELETE` takes `kept/parked.<board ID>.json` and needs the version. Any other name is 400. |
| A launch ticket gives a path once | The server claims the ticket in the store it was made with, after every other check. The ticket opens nothing: the page sends the path to `open`. |
| The files are data | The bridge returns bytes as `text/plain; charset=utf-8` with `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`. The page parses them with the same Zod schemas as today. Nothing is ever executed or served as a page. |
| The connect rule opens only for the bridge | The built `index.html` on disk keeps `connect-src 'none'`. Only the HTML that a bridge server sends has `connect-src 'self'`. The hosted copy has no bridge and keeps `'none'`. |
| Limits | At most 16 open roots; the oldest is dropped. The body of `open` is at most 65,536 bytes, the body of `ticket` at most 1,024 bytes, and a typed path at most 4,096 characters. Methods other than `GET`, `POST`, `PUT`, `DELETE` are 405. |

What the bridge does not defend against: another program of the same user on the same computer.
Such a program can already read the user's files, so the bridge gives it nothing new.

All endpoints are under `/__anatomy/bridge`.
All need the token header.
Errors are JSON `{ "error": "<code>" }`.

| Method and path | Body | Answer |
| --- | --- | --- |
| `GET /__anatomy/bridge` | | 204. A check that the token is right. The app does not call it. |
| `POST /__anatomy/bridge/open` | `{ "path": "<what the user typed>" }` | 200 `{ "root": "<id>", "name": "<folder name>", "folder": "<64 hex>", "path": "<path>" }`. `folder` is the SHA-256 of the real path: after a restart of the server, the page goes on only when its path still gives the same one. `path` is the typed path with its `~` and the separators at its end written out, so two spellings of one folder give one path; the page keeps it in its list of recent folders. The bridge takes the path as it is (the dialog trims what the user types), turns a leading `~` into the home folder, needs an absolute path (`400 not-absolute`), takes its real path, and needs a folder (`404 missing`, `400 not-a-folder`). A folder that is there but may not be searched is `403 denied`, not `missing`. |
| `GET /__anatomy/bridge/stat?root=&name=` | | 200 `{ "lastModified": <ms>, "size": <bytes> }`, or `404 missing`. |
| `GET /__anatomy/bridge/file?root=&name=` | | 200 with the text and the headers `X-Anatomy-Modified: <ms>` and `X-Anatomy-Version: <64 hex>`, or `404 missing`, `413 too-large`. For `layer.json` it adds `X-Anatomy-Line: <32 hex>`: the line of the file, which names a run of versions that this server wrote one after the other. The line changes when a write finds a file that the server did not write last. |
| `PUT /__anatomy/bridge/file?root=&name=` | the text | 204 with `X-Anatomy-Version`, and with `X-Anatomy-Line` for `layer.json`. Creates `.anatomy`, `.anatomy/guide` and `.anatomy/kept` when they are missing. The optional header `X-Anatomy-If-Version: <64 hex>` or `none` names the version it replaces. Another version on disk is 412 `{ "error": "changed", "version": "<64 hex or none>" }`. A parked layer needs this header, and a copy does not use it. `403 read-only` for `board.json`, `413 too-large`, also when the file on disk is over the limit and a version is named. |
| `DELETE /__anatomy/bridge/file?root=&name=` | | 204, also when the file is missing. Only for a parked layer. Needs `X-Anatomy-If-Version: <64 hex>` (`400 bad-request` without it). Another version on disk is 412, as for `PUT`. |
| `POST /__anatomy/bridge/ticket` | `{ "ticket": "<32 hex>" }` | 200 `{ "path": "<absolute path>" }`, or `404 no-ticket`. |
| `GET /__anatomy/bridge/copies?root=&board=` | | 200 `{ "copies": [{ "id": "<32 hex>", "folder": "<path>", "here": <true or false>, "savedAt": "<ISO time>", "items": <count> }] }`: the safety copies of the board that hold items (ADR 0013). `404 no-board` when the open folder does not hold that board. |
| `GET /__anatomy/bridge/copy?root=&board=&id=` | | 200 with the text of that copy, or `404 no-copy`. |

Other codes: `403 bad-token` (the token is not this server's, which happens when the server restarted), `403 forbidden` (host, origin, or a link in `.anatomy`), `400 bad-name`, `400 bad-request`, `404 no-root` (the id is unknown, for example after the server restarted), `404 not-found` (no such endpoint), and `500 io`.
When the app gets `bad-token` or `no-root`, or no answer, it joins the run that answers now.
It reads its own page (`GET /`) again for the new token, opens the typed path again, and repeats the request once.
A restart that the app never saw as a stop is silent.
The app takes a write as done only with 204 and the version of the text it sent, and a removal only with 204.
A server of 0.2.0 tells no version, and then 204 is enough.
Any other success is another app on the port, which counts as a server that stopped.
A write that is sent again after its answer was lost gets 412 with the version of its own text, so the caller can tell that it worked.
A server of 0.2.0 tells no version and checks none.
Then the app computes the version from the bytes, and reads the file just before a write that names a version.
That look is not exact, but the write is refused when the file changed before it.
When the page does not answer, or has no token, Anatomy stopped.
A notice says so once, the save indicator and the Send menu say it too, and Try again is offered.
While it is stopped, each call makes one request, for the page.
The watcher calls every 2 seconds, so the app joins by itself when Anatomy is back, and then writes the save that waits and drops the notice.
A `403 forbidden` for a link gets its own message: "Anatomy cannot use that file. It is a link, or it is outside the folder."

#### Notes from a safety copy

The server of the `anatomy` command keeps safety copies of every layer that it writes, outside the project (ADR 0013).
After `git clean -fdx`, or in a fresh clone or worktree, a board can open with no notes, although the copies hold some.
When a board opens through the bridge and its layer has no work of the user, the page asks for the copies of that board.
It does not ask when `layer.json` cannot be read, because the page does not replace that file, so notes brought back could not be saved.
The code is `src/app/safetyCopies.ts`, which loads only then.

- The page reads the copies in this order: the copies of this folder, newest first, then the copies of other folders with the same board, newest first.
  It reads at most 6, and none that the server says is over the size limit of a layer.
- A copy is data.
  The page parses it as JSON and checks it with `readLayer` for the open board, like a layer file.
  A copy that is not valid, is of another board, or holds no work of the user is not offered, and the next one is read.
- The first valid copy is offered once, in a notice with one action.
  A copy of this folder says when it was saved, with "Bring them back".
  A copy of another folder names that folder, with "Copy them here".
  The path is shown as text, without control characters or direction marks.
- The action is the `copyRestored` action of the store.
  It first opens the copy on the board as a layer file would open: the agent's answers in this revision go next to the items, and the places and the revision the reader last reviewed are carried to this board.
- It then merges that into the open layer, as the layer of another window is merged.
  The base is the layer the board opened with, so what the user did not change since comes from the copy, places included.
  The normal save writes the result.
  So nothing that is in the layer is replaced, and a note that the user wrote meanwhile stays.
  It is not a step of undo.
- When the revision the reader last reviewed comes from the copy, the changes since it show at once, with the revision banner, as they would after a reload.
- A copy that cannot be merged whole, because the result would be over a limit or the same items changed on both sides, is kept as `kept/copy.<id>.json` by a save that starts at once.
  The notice says: "Not all notes from the safety copy could be brought back. The copy is kept as kept/copy.<id>.json."
- When the user writes something before the offer is ready, there is no offer.
  When anything else opens meanwhile, the offer is dropped.
- Dismiss keeps the offer away for that board and folder in this tab (`sessionStorage`, key `anatomy:copies-dismissed`).
- The picker path, the dev server, the preview server and the hosted copy have no safety copies, so they show nothing.
  The dev server and the preview server answer the list with no copies.

### The anatomy tool

`anatomy.mjs` is `bin/anatomy.ts` and everything it imports, bundled into one file of about 170 KB.
It also carries, as text, the guide sections that the topics use and the field list `schema/board.v1.fields.txt`, so `topic` and `schema` need no other file.
`bin/anatomy.test.ts` holds it under 175,500 bytes.
The Vite plugin in `scripts/lib/cliBundle.ts` builds it during the dev server, the build, and the tests.
The app loads that module only when it writes the file.
The tool and the app run the same `parseBoard`, and `bin/anatomy.test.ts` runs the bundle in Node on every board in the repository to prove that they agree.

`src/cli/docsAgree.test.ts` fails when the README core, the Send prompt, the guide, or the agent instructions name a command or flag that the tool does not have, or advise replacing the board file instead of patching it.

`fmt --fix` (`src/cli/fix.ts`) repairs only the IDs of parts and connections.
[Board format](board-format.md#fix-ids) describes its rules.

### Folders in tests

The folder sits behind the `Folder` interface in `src/workspace/folder.ts`.
Unit tests use the in-memory folder in `src/workspace/memoryFolder.ts`.
End-to-end tests build the app with `vite build --mode e2e`.
That build includes `src/workspace/testFolder.ts`, a folder kept in `localStorage` that stands in for the folder picker when a test sets the key `anatomy:test-folder`.
Every other build leaves it out.

### This browser (examples and single files)

The user opens a board file or an example.
The app keeps the board and its layer in IndexedDB, with the board ID as the key.
The Open menu lists the boards saved in this browser.

IndexedDB holds one database, `anatomy`, with three stores: `boards`, `layers`, and `meta`, which holds what was opened last, the folder handle, the recent folders (each with the time it was opened last), and the IDs of the picked folders.
When a board is first kept in the browser, the app asks the browser once to keep the store (`navigator.storage.persist()`), so that the browser does not clear it when space is low. The answer is not shown.
The top bar shows the save state: saved, saving, or not saved.
If saving fails, the app keeps the work in memory and offers an export.

## Opening a board that is already open or saved

This section applies if a board with the same ID is open or saved in this browser.
The app does these steps:

1. The new base board replaces the old base board.
2. The layer stays.
3. The app compares the old and new base boards and shows what was added, removed, and changed.
4. Notes on changed parts show as possibly outdated, and notes on removed parts show in a needs-relinking list.

Sometimes the opened file is an export file, and this browser already has a different layer with work in it for that board.
In that case, the app asks which layer to keep.
Neither choice merges the two layers.

The app reads this browser for the board on every file it opens, not only for the boards in its list, because another tab may have saved it since.
When the board of an open folder opens from a file, the notes of the folder stay in the folder, and the notes this browser keeps for the board come back.
When this browser cannot be read, or keeps notes for the board that it cannot read, the file does not open and a notice says why, so the file never replaces those notes.

## What loads first

The first script holds React, Base UI, Zod, the app shell, the sidebar, and the layout and line routing code.
These load on their own scripts, when they are needed:

- the map view and the whiteboard tools, when a board opens;
- the rules of the layer file and the merge, when the first folder opens;
- the Overview page, after the first paint;
- each example board, when the user opens it;
- the map outlines of the examples, right after the start screen first paints;
- the shortcut sheet, the how-to dialog, a lesson, and the bundled `anatomy` tool, on first use;
- the Settings menu and the menu library under it, when the page is idle, or on the first press of Settings before then;
- the text of the files written into `.anatomy/`, when the app writes them.

`src/app/examples.ts` is the index of the examples.
`src/app/exampleOutlines.generated.ts` holds the packed map outlines that `npm run outlines` generates from `src/examples/*.board.json`, using the real layout and edge router.
A test checks the index and the outlines against the real board files, so they cannot drift.
The start screen draws a miniature preview of each example from its outline, so it loads no example board.
If a script cannot load, the user sees a short notice, and the rest of the app keeps working.
Until the Settings menu loads, a plain button that looks the same stands in for it (`src/app/SettingsButton.tsx`).
The menu replaces that button only while the pointer and the focus are elsewhere, so the user never sees the change.

The bundler puts each module in one script, whole.
So one import from the first script is enough to load all of a module at start.
Code that the first script shares with the map or the Overview page is in a module of its own: `mapGeometry.ts`, `framing.ts`, `nearLine.ts`, and `src/overview/model.ts`.

`scripts/firstLoad.test.ts` builds the app and checks that the first script holds no example board, no part of the command line tool, no map view, no menu library, and no module that only the map or the Overview page uses, and that it stays under a byte budget.

## The hosted copy

The hosted copy is the built app on GitHub Pages, at https://snitilf.github.io/Anatomy/.
It is the same app, and it has no server of its own.

There is one build, `npm run build`, with the Vite base path `./`.
Every file the built page asks for is addressed relative to the page, so the same build serves the hosted copy under `/Anatomy/`, the release zip from its folder, and the browser tests from the root.
`.github/workflows/pages.yml` builds and deploys it on each push to `main` and when someone runs it by hand.
`public/manifest.webmanifest` lets Chrome and Edge install the page as an app in its own window.
Its `start_url` and `scope` are relative, so it works under `/Anatomy/` too, and there is no service worker.
The icons are drawn from `public/favicon.svg` by `node scripts/app-icons.ts`.
The interface font is SF Pro on Apple devices, where it is the system font, and Inter everywhere else.
Inter is in the build, and a browser asks for it only when it draws with it.

`e2e/pages.spec.ts` builds the app into `dist-pages/` and serves it under `/Anatomy/` on the loopback interface (`scripts/lib/subpathServer.ts`).
For each example, the test fails on a console error, on a policy violation, on a response with an error status, and on a request outside the subpath.

What works on the hosted copy, checked in Chrome:

- **Examples and files.** Every example opens, and so does a board file you pick.
  Notes, links, drawings, undo and redo, and your layer are kept in this browser.
- **Open folder.** A browser with a folder picker opens the project folder from the https page.
  Anatomy reads the folder and writes only inside `.anatomy`.
  The hosted copy has no bridge, so a browser with no picker opens a board file instead.
- **Copy prompt and Send.** Both copy the prompt to the clipboard.
  With a folder open, Send writes `.anatomy/feedback.json` and the agent files.
  With an example or a file, Send downloads `feedback.json`.
- **Browsers with no folder picker.** They open examples and files, and Send downloads `feedback.json`.

The browser keeps work for each site, so work on the hosted copy is not in a copy that runs on `127.0.0.1`.
Your agent still runs on your machine.
It reads `.anatomy/` in your folder, or the file that Send downloaded.

## The release zip

A tag that starts with `v` runs `.github/workflows/release.yml`.
It stops at once when the tag is not `v` plus `version` in `package.json`, or when `docs/release-notes/<version>.md` is missing.
Then it runs the same gates as CI, builds the app again without the `e2e` mode, and zips one folder, `anatomy-<version>`.
`scripts/package-release.ts` makes that folder from `dist/`, the files of `scripts/release/` that the release needs (`serve.mjs`, `bridge.mjs`, `launch.mjs`, `home.mjs`, `tickets.mjs`, `lifecycle.mjs`, `copies.mjs`, and `README-run.txt`), and a generated `package.json` that names the package `@snitilf/anatomy` and its `anatomy` command.
It then packs the same folder with `npm pack` into `anatomy-<version>.tgz`, and copies that file to `anatomy.tgz`, the name that `docs/command.md` installs.
The workflow unzips the zip, starts the server, and checks that the page loads.
It installs the tarball with `scripts/release/smoke.mjs`, and then it creates the GitHub Release with the zip, both tarballs, and the notes file.

A page that uses ES modules does not run from `file://`, so the zip needs a server.
The files of the release have no packages, so the only requirement is Node.js.
`serve.mjs` listens on `127.0.0.1` only, serves `GET` and `HEAD`, and answers 404 for any path that leaves the build folder.
It answers 403 to a request with a `Host` that is not its own, then hands the request to the bridge, and it sends `index.html` through `page()` of the bridge, which adds the token and opens `connect-src` to `'self'`.
`docs/release-checklist.md` lists what a person checks before tagging.

## Safety

The app has these safety rules:

- The app renders board text as React text nodes.
  A small local parser reads the Markdown subset and never uses `innerHTML`.
- The app shows paths in references as text and never opens them.
- The app makes no network requests after the page loads, except for its own files from the same origin and, where a bridge serves the page, the bridge of that same server.
  No request leaves `127.0.0.1`.
  SF Pro comes with the system, and Inter is bundled with the app for the other systems.
- The built app carries a Content Security Policy in a meta tag: `default-src 'self'; script-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`.
  The build adds it (`scripts/lib/csp.ts`), and the dev server does not have it.
  A server with the bridge changes `connect-src 'none'` to `'self'` in the HTML it sends, and the file on disk keeps `'none'`.
  No script can run unless it is a file from the same origin, and no code can send a request, except to the server that sent the page.
  `style-src` keeps `'unsafe-inline'` because the toast library and the map write style rules at run time.
  A style cannot reach the network under this policy.
  Both `src/main.tsx` and `src/board/schema.ts` import `src/cli/jitless.ts` first, which turns off the code generation of Zod, because the policy blocks `new Function` and Zod loads in a shared script that runs before the body of `main.tsx`.
  Keep both imports first.
  The browser tests record every `securitypolicyviolation` event and fail on any (`e2e/test.ts`).
- The app never replaces a layer file that it did not read, and never drops a note that is not kept in another file (ADR 0012).
  It removes only a parked layer whose notes are in `layer.json`, and it never writes `board.json`.
- The `anatomy` tool imports only `node:fs`, `node:path`, and `node:url`.
  It reads the board, the `feedback.json` next to it, and a patch, only as regular files and with a size cap.
  It writes only the board and its `board.prev.json`, and never runs anything from them.
  A patch is capped at 500 operations, 1,000,000 bytes, and 16 levels.
  The tool also imports `src/cli/jitless.ts` first, so it never calls `Function`.
