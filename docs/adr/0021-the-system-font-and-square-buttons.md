# 0021. The system font, and square buttons

Status: accepted. Supersedes 0020, amends 0014.

## Context

0020 set all text in Paper Mono, a monospaced font that came with the app.
In the real app it read less well than the system font, and its wider letters left labels of the map out of their first view.

## Decision

- Text is set in the system font again: SF Pro on Apple devices, and Inter, which comes with the app, on the others.
  Code and paths keep their monospaced font.
- There are three weights: 400 for text, 500 for names and controls, and 600 for a title only.
  A title is that of a page, a dialog or the side panel, or a heading of a section of the Overview.
- The tracking is -0.15px, and -0.01em for the 24px title of a page.
- Every button keeps the corners of 8px from 0020.
  The round shape stays for the thumb of a scrollbar and the number of a step.
- The layout measures text as it did before 0020, so no card of a saved board moves.

## Alternatives

- Keep Paper Mono.
  The owner did not like it in use.
- Use 600 for every name.
  Rows of a list then compete with the titles, and a page has no clear first thing to read.

## Consequences

- A board looks like the rest of the system on a Mac.
- A new weight or a new size is a new record, and a new test.
