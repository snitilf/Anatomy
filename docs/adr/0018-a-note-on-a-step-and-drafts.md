# 0018. A note can be on a walkthrough step, and a half-written note is a draft

Status: accepted.

## Context

A note written while reading a step became a note about the whole board.
Words that were typed and not added were lost when another part was shown, the walkthrough moved, the Overview opened, or the page reloaded.

## Decision

- A note can be on one step of a walkthrough.
  A step has no ID on the board, so the note keeps the walkthrough's ID, the step's caption, what it lights, its place, and the number of steps.
- A step is followed by its caption.
  One that was only reworded is found where it stood, when the walkthrough has as many steps as before and that step lights the same.
  Otherwise the note needs relinking, so it never moves to another step unseen.
- The layer stays at version 3, because every older version 3 layer reads unchanged.
- Words that are not saved are a draft.
  A draft is not a note: it is not sent, not counted, and not written into `layer.json`.
- Each draft is one entry in the browser's storage, kept by folder and board.
  The write is immediate, so it survives a reload, and two windows do not replace each other's lists.
- A field keeps the words typed in it.
  When another window changes or removes what is stored, those words stay in the field and become a draft of their own.
- Review lists the drafts.
  No dialog asks about them, and an emptied field leaves none.

## Alternatives

- Give each step an ID in the board format.
  Every older board has none, so a note would still need the caption.
- Keep drafts in `layer.json`.
  The agent reads that file, and each key press would be a change to save and merge.
- Save the words into the note when another board opens, as before.
  It changes a saved note that the user did not save.

## Consequences

- An earlier version of Anatomy cannot read a layer that holds a note on a step.
- Drafts stay in one browser, and they do not travel with the project folder.
