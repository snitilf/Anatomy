# 0001. A board file is data and is never evaluated

Status: accepted

## Context

An agent writes the board file, and the app opens it.
The file can come from any agent, from a repository the user did not write, or from a person.
A board holds text, and that text could be made to run: a script, a URL that loads, HTML, or an image that calls out.

## Decision

A board is data.
Anatomy never runs, imports, or loads anything that a board holds.

- Text fields take a small Markdown subset: paragraphs, lists, bold, italics, and inline code.
  A small local parser in `src/text/markdown.tsx` turns it into React text nodes.
  The app does not use `innerHTML`.
- A reference to a file is shown as text and is never opened.
- The board schema in `src/board/schema.ts` checks shape and size before the app uses a board.
- The `anatomy` tool reads a board and a patch as plain files with a size cap.
  It rejects the keys `__proto__`, `constructor`, and `prototype` in a patch path.
  It never runs anything it reads.
- The built app sets a Content Security Policy that allows only scripts from its own origin and no network requests (see ADR 0005).

## Alternatives

- Render board text as HTML with a sanitizer.
  A sanitizer is a large surface to keep correct, and one miss runs code from a file nobody reviewed.
- Allow links and images that the user confirms.
  Each one is a request out of the machine, which ADR 0005 rules out.

## Consequences

- A board can hold no links, images, or formatting beyond the subset, even when an author would like them.
- A board from an unknown source is safe to open.
- Every new field must have a type, a size limit, and a rendering path that treats it as text.
- A feature that needs to run a board's content does not belong in Anatomy.
