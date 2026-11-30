# 0007. Design tokens, and no meaning by color alone

Status: accepted

## Context

The map has many kinds of mark: lines of several kinds, cards the agent wrote, marks the user added, and statuses.
A reader may use a light or dark theme, a high contrast mode, or may not see color well.
Styles that each choose their own values drift apart and break contrast in one theme.

## Decision

- Every color, size, space, radius, shadow, and type value is a token in `src/styles/tokens.css`, defined for light and dark.
  Components read the tokens and do not set values of their own.
  The lesson kit in `src/lessons/kit/` has its own palette and is the exception.
- `src/styles/tokens.test.ts` checks the contrast of text and marks on every surface they sit on.
- One blue accent marks the agent's content in focus.
  Amber marks what the user made.
  Neither carries meaning alone.
- Meaning is never carried by color alone.
  The user's marks differ from the agent's by shape and place as well as by amber, for example a link glyph.
  Kinds of line differ by dash and width, never by tone.
  A status has its own glyph.
- Controls come from shared classes.
  `src/styles/controls.test.ts` counts hand-written control styles and does not let the count grow.

## Consequences

- A theme or a contrast change is one edit in one file.
- A new kind of mark needs a shape, not only a new color.
- A style with a literal color or size fails review.
- The look is narrow on purpose: cool greys, one accent, one amber.
