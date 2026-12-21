# 0018. A note on a walkthrough step, and a half-written note is a draft

Status: accepted.

## Context

A note written while reading a step became a note about the whole board, and words typed but not added were lost when the view changed or the page reloaded.

## Decision

A note can be on one step of a walkthrough.
A step has no ID, so the note keeps the walkthrough ID, the caption, and what the step lights.
A reworded step is found where it stood when the walkthrough has as many steps and that step lights the same.
Otherwise the note needs relinking, so it never moves to another step unseen.
The layer stays at version 3.
Words that are not saved are a draft: not sent, not counted, and not in `layer.json`.
Each draft is an entry in browser storage, kept by folder and board, so two windows do not replace each other's lists.

## Alternatives

- An ID for each step in the board format: every older board has none.
- Drafts in `layer.json`: each key press would be a change to save and merge.

## Consequences

- An earlier Anatomy cannot read a layer that holds a note on a step.
- Drafts stay in one browser and do not travel with the project folder.
