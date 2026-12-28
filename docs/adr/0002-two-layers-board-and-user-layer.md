# 0002. Two layers: the agent owns the board, the user owns the layer

Status: accepted. Amended by 0017.

## Context

In one file, a new revision of the agent would overwrite the work of the user, or the marks of the user would look like claims of the agent.

## Decision

The board (`.anatomy/board.json`) belongs to the agent, and the layer (`.anatomy/layer.json`) belongs to the app, for the user.
What the user sends back goes in `.anatomy/feedback.json`, and the agent answers through `anatomy apply`.
The app never edits the board, and the agent never edits the layer or the feedback.
The layer refers to the board only by ID and by a fingerprint of the text.
Later, the layer also came to hold the board as the user last reviewed it, and the caption of a step that a note is on (0018).

## Alternatives

- One file with a merge on each revision: a merge can pick the wrong side.
- Work only in the browser: the agent could never read the feedback.

## Consequences

- A revision never loses notes, marks, or places, and the app shows what is outdated.
- What the agent said and what the user added stay distinguishable.
