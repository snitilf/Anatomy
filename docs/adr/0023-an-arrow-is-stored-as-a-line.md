# 0023. The user draws arrows that stick to parts, and a file stores each as a line of the pen

Status: accepted. Amends 0017.

## Context

"This should go there" takes two parts, and a note is about one.
A circle says little that a line of the pen around a part does not say.
A new kind of mark in `layer.json` costs the user their work in every older Anatomy: it refuses a file with a mark that it does not know, opens the board with no notes, and the next save replaces the file.
A copy of the old file stays, but the user first sees an empty board.

## Decision

The tools are Select, Hand, Pen and Arrow.
An end of an arrow sticks to the part or the group that it points at and follows it.
The agent reads an arrow as an item of type `arrow` with `from` and `to`.

The pen tidies a line that is clearly an arrow, a rectangle or a circle, by geometry only, and leaves every other line alone.
The tidied shape is a step of its own, so the first undo gives the drawn line back.
The circle tool is gone, and the circles that exist stay.

In the file, an arrow is a mark of the kind `stroke`: the shaft and the head as one line, with 24 even steps on each side and each corner written eight times.
What its ends stick to is in the top-level field `arrows`, by the ID of the mark.
Only the page holds an arrow as a kind of its own, and `src/layer/stored.ts` turns one into the other.

## Alternatives

- A new kind of mark, or a new field in a mark: an older Anatomy refuses the file.
- Version 4 of the format: an older Anatomy refuses the file.
- Only a line, with its ends found again by geometry: an end is lost when its part has moved away before the file is read.

## Consequences

- An older Anatomy shows an arrow as a pen drawing, keeps every note, and leaves `arrows` out when it saves.
  Back in this version the line is an arrow again, and each end sticks to the part that it points at.
- In an older Anatomy an arrow does not follow its parts.
- The two kinds of mark in the file can never get a third.
  What a new kind needs goes beside the marks, as `arrows` does.
