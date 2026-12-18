# 0017. The user draws with a pen and a circle, and notes say the rest

Status: accepted. Amends 0002 and 0003.

## Context

The user could add rectangles, arrows, text, sticky notes, links and parts of their own to the map, and could drag the end of a connection to another part.
Drawing is there to circle things for the agent, and it is not the main feature.
A note can say the rest, such as "add a part here".
Saved layers hold all of these things, and the work of the user is never lost.

## Decision

- The user draws with a pen and a circle.
  Every other way to make or change a thing on the map is removed.
  Moving the end of one of the agent's connections goes too, because a note says the same thing (decided on 2026-12-18).
- The layer format is version 3.
  It holds pen and circle marks, and notes.
- Anatomy upgrades a version 2 layer when it reads it.
  A rectangle or an arrow becomes a pen drawing at the same place, with its note.
  A text, a sticky note, a link and an own part become a note with the same words, under the ID it had, so what was sent and answered still names it.
  A moved end becomes a note on that connection, which says the move with the names of the parts.
- The old file is kept as a copy before the first save of the upgraded layer (0012, 0013), and the page says once what became of the things the user added.
  A thing whose words do not fit within the limit of notes stays in that copy, and the page says so.
- The proposals of the agent on a board are not part of this.
- The rules for kept copies still count links, proposals and moved ends, because copies of version 2 exist.

## Alternatives

- Keep showing the old kinds, and only remove the tools.
  Every view, export and feedback would keep code for things that can no longer be made.
- Drop the old kinds on reading.
  The work of the user would be lost.

## Consequences

- An older Anatomy cannot read a version 3 layer.
  It keeps the file as a copy and says so.
- The feedback file stays version 1, with fewer item types.
