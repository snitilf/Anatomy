# Anatomy

Anatomy is a local browser app that turns a plan, feature, or project into a visual explanation.
An agent or a person writes a board file, and the user reads it, marks it up, and sends questions back.

Each entry gives the canonical word, then where it appears.
`File` is the name in the board, layer, or feedback file.
`UI` is the word shown to the user.
`Code` is the main identifier in the source.
`-` means the concept has no name there.
File names are a public contract that agents write, so they stay as they are, even where they differ from the canonical word.

## The board (written by the agent)

**Board**:
The explanation an agent writes, kept in `.anatomy/board.json`: a title, a goal, a scope, parts, connections, open items, and walkthroughs.
File: `anatomy-board` (the `format` field).
UI: Board.
Code: `Board`.
_Avoid_: Diagram, document, plan (a plan is what a board explains, not the board)

**Revision**:
The whole number on a board that goes up each time the agent changes its content.
Anatomy compares a new revision with the one before to show what changed.
File: `revision`.
UI: Revision.
Code: `revision`.
_Avoid_: Version (that is the file format version), update

**Goal**:
What the reader should understand after reading the board.
File: `goal`.
UI: Goal.
Code: `goal`.
_Avoid_: Summary (a part has a summary, which is different)

**Scope**:
Two short lists on a board: what it covers and what it does not.
File: `scope` with `includes` and `excludes`.
UI: Scope ("Covers", "Does not cover").
Code: `scope`.
_Avoid_: Boundary

**Part**:
One piece of the thing a board explains, such as a service, a screen, or a step of a plan.
File: `component` (in `components`).
UI: Part.
Code: `BoardPart`, `partId`.
_Avoid_: Component (except when naming the file field), module, node, box, block

**Card**:
How a part is drawn on the map.
A card shows a part; it is not a separate thing.
File: -.
UI: Card (in hints only).
Code: `CardNode`.
_Avoid_: Node, tile

**Inputs and outputs**:
Short lists of what a part takes in and what it gives out.
An input or output that a connection already names is shown with that connection.
File: `inputs`, `outputs`.
UI: Takes in, Gives out.
Code: `inputs`, `outputs`.
_Avoid_: Flow

**Connection**:
A line the agent drew from one part to another, with a kind and a short label that says what passes along it.
File: `relationship` (in `relationships`).
UI: Connection.
Code: `BoardConnection`.
_Avoid_: Relationship (except as the file field), edge, arrow, wire, flow

**Connection kind**:
How a connection acts: calls, sends data to, stores data in, reads data from, depends on, triggers, or meaning unknown.
File: `kind` on a relationship.
UI: the kind as words between two part names ("calls", "stores data in").
Code: `RelationshipKind`, `KIND_WORDS`.
_Avoid_: Type

**Group**:
A named area on the map that holds several parts.
Groups do not nest.
File: `group`, `groups`.
UI: Group.
Code: `BoardGroup`.
_Avoid_: Cluster, container, section, swimlane

**Source**:
Where a part or connection comes from, so the reader knows how far to trust it: the agent's explanation, the agent's proposal, a written plan, or something the user said.
File: `source`, with a kind from `SOURCE_KINDS`.
UI: "Agent explanation", "Proposal, not decided", "From a written plan", "You said this".
Code: `Source`, `SourceKind`.
_Avoid_: Provenance, origin, evidence

**Reference**:
A label, with an optional file path and note, that a source cites.
Anatomy shows a reference as cited and never checks it.
File: `references`.
UI: "Cited, not checked".
Code: `reference`.
_Avoid_: Link (a link is a line the user draws), citation

**Open item**:
Something the board leaves unsettled: an assumption, an unknown, or a question.
It is about one part or connection, or about the whole board.
File: `item` (in `items`), with `kind` and `about`.
UI: Open questions (the heading that lists all three kinds, each under its own sub-heading).
Code: `BoardItem`, `ITEM_KINDS`.
_Avoid_: Issue, todo, item (alone, because the user's things are items too)

**Assumption**:
An open item that the agent took as true without proof.
File: `assumption`.
UI: Assumption.

**Unknown**:
An open item that the agent could not find out.
File: `unknown`.
UI: Unknown.

**Question**:
An open item that asks the user something.
Not the same as a question the user writes, which is a note.
File: `question` (as an item kind).
UI: Question.
_Avoid_: Open question (in prose, because the UI heading "Open questions" covers all three kinds)

**Walkthrough**:
A guided sequence of steps across the map that teaches how the parts work together.
Playing one runs nothing.
File: `scenario` (in `scenarios`).
UI: Walkthrough.
Code: `BoardWalkthrough`, `WalkthroughBar`.
_Avoid_: Scenario (except as the file field), tour, flow, story

**Step**:
One caption in a walkthrough, with the parts and connections it highlights.
A first step that highlights nothing is about the whole board.
File: `step` (in `steps`), with `caption` and `highlight`.
UI: Step ("Step 2 of 5").
Code: `step`.
_Avoid_: Slide, frame, stage

**Walkthrough start**:
The part a walkthrough begins at: the first part its first step highlights, or the part that a highlighted connection runs from.
The map marks it.
File: -.
UI: "Starts the walkthrough ...".
Code: `walkthroughStarts`.
_Avoid_: Entry point, flow start

**Lesson**:
A short interactive explanation that ships with the app and that a part can name.
File: `lesson` (on a part).
UI: Lesson.
Code: `LessonEntry`.
_Avoid_: Tutorial, tooltip

## The user's work (the user layer)

**User layer**:
Everything the user adds on top of a board: moved and resized cards, notes, links, marks, new parts, reconnects, and the agent's answers to them.
It is kept apart from the board, in `.anatomy/layer.json` or in the browser, and never changes the board.
File: `anatomy-layer`.
UI: - (the user sees it as Yours).
Code: `Layer`.
_Avoid_: Overlay, annotations, feedback (feedback is what is sent, not what is kept)

**Your item**:
One thing the user made: a note, a link, a mark, a new part, or a reconnect.
Moved cards are layout, not items.
File: -.
UI: item ("3 items not sent").
Code: `UserItem`.
_Avoid_: Item (alone, in prose), open item (that is the agent's)

**Yours**:
The UI word for what the user made, as opposed to what the agent wrote.
It is never used for the agent's content.
File: -.
UI: Yours, Your link, Your new part.
Code: `data-yours`, `yoursRows`.
_Avoid_: My notes, mine (in user-facing copy)

**Note**:
Text the user writes about the board, a part, or a connection.
A note is a plain note or a question.
File: `note` with kind `note` or `question` (layer); `note` or `question` type (feedback).
UI: Note, Question.
Code: `Note`.
_Avoid_: Comment, annotation

**Link**:
A line the user drew between two parts, with an optional label.
File: `link` (layer and feedback).
UI: Link ("Add link", "Your link").
Code: `Link`.
_Avoid_: Connection (that is the agent's line), manual edge, custom flow

**Line**:
Any line between two parts on the map, whether a connection or a link.
Use it only when both are meant.
File: -.
UI: Line ("Line key"); the Connections lists also show the user's links, marked as Yours.
Code: `MapLine`.
_Avoid_: Edge

**Reconnect**:
A change by the user to one or both ends of a connection the agent drew.
File: `reconnect` (layer and feedback).
UI: Moved connection.
Code: `Reconnect`.
_Avoid_: Edit, re-route

**New part**:
A part the user sketched that the board does not have yet.
It can be linked like any part.
File: `proposal` (layer), `new-part` (feedback).
UI: New part, Your new part.
Code: `Proposal`.
_Avoid_: Proposal (in UI copy and prose, because an agent proposal is a kind of source), draft part

**Mark**:
Anything the user draws on the whiteboard: a freehand drawing, a rectangle, an ellipse, an arrow, text, or a sticky note.
A mark can carry a note that says what the user means by it.
File: `mark` (layer); feedback names the kinds `drawing`, `shape`, `arrow`, `text`, `sticky`.
UI: the kind word ("Drawing", "Rectangle", "Sticky note"); together, "Drawings and shapes" and "Text and sticky notes".
Code: `Mark`.
_Avoid_: Annotation, ink, shape (for every kind), marker (that is a revision marker)

**Drawing**:
A freehand stroke, one kind of mark.
File: `stroke` (layer), `drawing` (feedback).
UI: Drawing.
_Avoid_: Drawing for every kind of mark

**Whiteboard**:
The tools for making marks and new parts on the map.
File: -.
UI: Whiteboard tools.
Code: `src/whiteboard/`.
_Avoid_: Canvas (the map is the whole surface)

**Item state**:
Where one of the user's items stands in the round trip to the agent: not sent, left out, sent, answered, kept, adopted, declined, possibly outdated, or needs relinking.
File: -.
UI: the state word and its glyph.
Code: `ItemState`, `STATE_WORD`.
_Avoid_: Status (a response has a status, which is the agent's three-way answer)

**Possibly outdated**:
The state of a note whose target changed on the board after the user wrote it.
File: `possibly-outdated`.
UI: Possibly outdated.

**Needs relinking**:
The state of a note or link whose target is gone from the board.
File: `needs-relinking`.
UI: Needs relinking.

## The round trip

**Feedback**:
What Anatomy writes when the user sends: every new or changed item of the user's, described in board terms and never in pixels, plus the items deleted since the last send.
File: `anatomy-feedback` (`.anatomy/feedback.json`), with `items` and `withdrawn`.
UI: Send to agent; "Deleted since last send".
Code: `Feedback`.
_Avoid_: Layer, export, comments

**Feedback item**:
One entry in a feedback file, such as a note, a link, a reconnect, a new part, or a mark.
File: an entry of `items`, with `type`.
UI: -.
Code: `FeedbackItem`.

**Response**:
The agent's answer to one feedback item, written into the next revision of the board.
Its status is adopted, declined, or answered.
File: an entry of `responses.items`, with `feedbackId`, `status`, `text`, and `changed`.
UI: Answer, "Agent's answer".
Code: `Response`, `Answer`.
_Avoid_: Reply (the user's follow-up), comment

**Adopted**:
A response status: the change is now on the board.
Once the changed parts or connections are on the board, the user's item moves to the archive.
File: `adopted`.
UI: Adopted.

**Declined**:
A response status: the agent did not make the change and says why.
File: `declined`.
UI: Declined.

**Answered**:
A response status: the agent answered a note or question in words.
File: `answered`.
UI: Answered.

**Keep**:
The user's choice to leave an item and its answer on the map.
The answer then stops waiting in Review.
File: `kept` (layer).
UI: Keep, Kept.
Code: `keepAnswer`.

**Dismiss**:
The user's choice to move an answered item and its answer to the archive.
File: -.
UI: Dismiss.
_Avoid_: Delete (an archived item can be restored)

**Archive**:
Where adopted and dismissed items go, each with its answer.
The user can restore an item from it, or delete it for good.
File: `archive` (layer).
UI: Archive.
Code: `ArchiveEntry`.
_Avoid_: Trash, history

**Review**:
The sidebar tab where the user reads the agent's answers and what a new revision changed, and decides what to do with each answer.
File: -.
UI: Review.
Code: `reviewCounts`.
_Avoid_: Inbox

## What the user sees

**Map**:
The view of a board as cards, group areas, and lines on a surface the user can pan and zoom.
File: -.
UI: Map.
Code: `Canvas`.
_Avoid_: Canvas, graph, diagram

**Overview**:
The page view of a board as one column of lists: the goal, what needs the user, where to start, the parts, the connections, the open items, the user's items, and the scope.
It is one of the two views of a board, next to the map.
File: -.
UI: Overview.
Code: `OverviewPage`.
_Avoid_: Overview for the sidebar when nothing is selected (that is the board view)

**Sidebar**:
The panel beside the map or the Overview, with two tabs: Details and Review.
File: -.
UI: Sidebar.
Code: `Sidebar`.
_Avoid_: Inspector, panel, drawer

**Details**:
The sidebar tab that describes what is selected.
File: -.
UI: Details.

**Board view**:
What the Details tab shows when nothing is selected.
On the map: the title, the goal, the facts, where to start, the parts, the scope, the user's items, and the notes on the whole board.
On the Overview, which shows the rest itself: what changed in the board, and the notes on the whole board.
File: -.
UI: Board ("Clear selection" leads back to it).
Code: `BoardView`.
_Avoid_: Overview (that is the page)

**Bundle**:
One line that stands for all the lines between two groups when the map is zoomed out.
A part with no group counts as a group of its own.
File: -.
UI: Bundle ("Zoom to bundle").
Code: `bundleKey`.
_Avoid_: Cable, aggregate edge

**Detail level**:
How much a card shows at the current zoom: everything, the title only, or the far view.
File: -.
UI: -.
Code: `DetailLevel`.
_Avoid_: LOD

**Revision marker**:
A sign on the map of what a new revision added, changed, or removed.
File: -.
UI: "Added in revision", "Changed in revision".
Code: `RevisionMarkers`.
_Avoid_: Mark (a mark is something the user drew)

**Ghost**:
The faint outline of a part that the new revision removed.
It stays until the user marks the changes seen.
File: -.
UI: -.
Code: `GhostNode`.

**Start here**:
The walkthroughs and lessons that a board offers first.
File: -.
UI: Start here.
Code: `StartHere`.

**Needs you**:
The Overview section that lists the user's items that wait for a decision, and what is not sent yet.
File: -.
UI: Needs you.

## Where work is kept

**Anatomy folder**:
The `.anatomy/` folder in the user's project, which holds the board, the user layer, the feedback, and the agent files.
File: `.anatomy/`.
UI: Open folder (the action that picks the project).
Code: `src/workspace/`.
_Avoid_: Project folder, repository folder, workspace

**File version**:
The SHA-256 of the bytes of a file, which a save names so that it replaces only the file that the page knows.
File: -.
UI: -.
Code: `FileVersion`.
_Avoid_: Revision (that counts the changes of a board), hash, etag

**Parked layer**:
The user layer of a board that is no longer in the folder, kept until a board with that ID returns and a save holds its notes.
File: `.anatomy/kept/parked.<board ID>.json`.
UI: -.
Code: `parkedFile`.
_Avoid_: Backup, archive (that holds items the agent adopted)

**Kept copy**:
A text that a save would have dropped, or the layer of a page before it takes in a version that no window saved, kept in a file that Anatomy never replaces.
Anatomy removes a copy only to make room in a full folder, and only when newer copies of the same board hold the same value of everything it holds.
File: `.anatomy/kept/copy.<16 hex>.json`.
UI: kept as (in a notice that names the file).
Code: `copyFile`.
_Avoid_: Backup, version, snapshot

**Agent files**:
The files Anatomy writes into the Anatomy folder so that an agent can write a board: a README, guide topics, the board schema, and the `anatomy` tool.
File: `.anatomy/README.md`, `guide/`, `board.schema.json`, `anatomy.mjs`.
UI: -.
Code: `agentFiles`.
_Avoid_: Instructions, config

**Bridge**:
The part of the local server that reads and writes the Anatomy folder for a browser with no folder picker.
File: `scripts/release/bridge.mjs`.
UI: Open folder (the user pastes the path of the project).
Code: `createBridge`, `bridgeFolder`.
_Avoid_: Proxy, backend, API
