# 0020. One font that comes with the app

Status: superseded by 0021. Amends 0014.

## Context

A board did not look the same on two computers, because text was drawn in the system font on Apple devices and in Inter on the others.

## Decision

All text is set in Paper Mono, a variable font that comes with the app under the SIL Open Font License 1.1, in two weights.
Every button has corners of 8px.
The layout keeps its own rulers for the width of labels, so no card of a saved board moves.

## Alternatives

- Inter and a second font for code: a board still looks different on each system.

## Consequences

- A letter is wider, so names take more room.
