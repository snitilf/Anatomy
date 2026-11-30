# 0002. Two layers: the agent owns the board, the user owns the layer

Status: accepted

## Context

An agent explains a project as a board.
A user then reads it, moves cards, writes notes, draws, and asks questions.
The agent writes a new revision of the board when it answers.
If both wrote into one file, a new revision would overwrite the user's work, or the user's marks would be mixed into what the agent claims.

## Decision

Keep two separate layers of data.

| Layer | Owner | File |
| --- | --- | --- |
| Board | The agent | `.anatomy/board.json` |
| User layer | The app, for the user | `.anatomy/layer.json` |

What the user sends back goes in a third file, `.anatomy/feedback.json`, which the app writes.
The agent answers it through `anatomy apply`, which writes `responses` in the board.

- The app never edits the board.
- The agent never edits the layer or the feedback file.
- The layer refers to the board only by ID and by a fingerprint of the text it was written against.
- Every change to a layer is a pure function in `src/layer/edits.ts` that returns a new layer.
  The feedback is built from the board and the layer by `buildFeedback` in `src/feedback/build.ts`.

## Alternatives

- One file that both write, with a merge on each revision.
  A merge can fail or pick the wrong side, and the user's work is the side at risk.
- Keep the user's work only in the browser.
  The agent could then never read the feedback.

## Consequences

- A new revision never loses the user's notes, marks, or places.
  The app compares the layer with the new board and shows what is outdated or broken.
- What the agent said and what the user added stay distinguishable in the file and on screen.
- The app needs a comparison step on each revision and a status for a note whose target changed.
- Moving a card is a user-layer edit, so it never changes the board and never appears in a diff of the board.
