# 0020. One font that comes with the app

Status: superseded by 0021. Amends 0014.

## Context

Anatomy drew its text in the system font on Apple devices and in Inter on the others, and its code and paths in a second, monospaced font.
A board did not look the same on two computers, and the width of a letter was a guess that a table of Inter tried to cover.
The buttons with a ground were pills, and the rest of the look has square corners of 4, 8, 12 and 16px.

## Decision

- All text is set in Paper Mono, one variable file that comes with the app, under the SIL Open Font License 1.1.
  The app loads it from its own origin and asks for it once, before its scripts.
  The build writes its license into `THIRD-PARTY-NOTICES.md`, and a test holds that the file that ships is the original, byte for byte.
- There are two weights: 400 for text and 600 for names, titles, headings and buttons.
  The tracking is -0.01em, and -0.03em for the 24px title of a page.
  The browser makes up no weight and no italic, except for emphasis in Markdown, which the font has no italic for.
- Code and paths have a small raised ground and not a font of their own.
  The ground is one token, and its words pass 4.5 to 1 on every surface that holds code.
- Every button has corners of 8px.
  The round shape stays for the thumb of a scrollbar and the number of a step.
- A script that the font lacks, such as Cyrillic, is drawn in the system font, and measured in it.
- The layout keeps its own rulers for the width of a label and of a group name, and for the height of a card.
  A card of a board that was saved before this change does not move.
  The text that is drawn is counted with the width of the font.

## Alternatives

- Keep Inter and a second font for code.
  A board still looks different on each system, and the code font is one more file.
- Subset or change the font.
  The license asks for the name of the font to change with it, and a changed copy is one more thing to keep.
- Measure the layout with the new width.
  Every card of every saved board would move.

## Consequences

- A board looks the same on every computer, in every size of window.
- A letter is 0.606 em wide, so a name of a given length takes more room than before in the sidebar and on a card.
  The room is made in the steps that follow, and the rulers of the layout stay until then.
- A new font, a new weight or a new size is a new record, and a new test.
