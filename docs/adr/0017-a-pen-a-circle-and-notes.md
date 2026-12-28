# 0017. The user draws with a pen and a circle, and notes say the rest

Status: accepted, amended by 0023 and 0024. Amends 0002 and 0003.

## Context

The user could add rectangles, arrows, text, sticky notes, links and own parts.
Drawing is there to circle things for the agent, and a note can say the rest.
Saved layers hold all of these.

## Decision

The user draws with a pen and a circle, and every other way to make or change a thing on the map is removed.
Moving the end of a connection goes too, because a note says the same (decided on 2026-12-18).
The layer format is version 3, and Anatomy upgrades a version 2 layer when it reads it.
A rectangle or an arrow becomes a pen drawing, and a text, sticky note, link, own part, or moved connection end becomes a note with the same words.
The old file is kept as a copy before the first save of the upgraded layer (0012, 0013), and the page says once what became of the things.
A thing whose words do not fit within the limit of notes stays in that copy, and the page says so.

## Alternatives

- Show the old kinds and remove only the tools: every view and export keeps code for things that can no longer be made.
- Drop the old kinds on reading: the work of the user would be lost.

## Consequences

- An older Anatomy cannot read a version 3 layer.
  It keeps the file as a copy and says so.
- The rules for kept copies still count links, proposals and moved ends, because copies of version 2 exist.
