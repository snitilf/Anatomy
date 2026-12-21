# 0007. Design tokens, and no meaning by color alone

Status: accepted. Amended by 0009, 0015 and 0019.

## Context

The map has many kinds of mark: lines of several kinds, cards the agent wrote, marks the user added, and statuses.
A reader may use a light or dark theme, a high contrast mode, or may not see color well.
Styles that each choose their own values drift apart and break contrast in one theme.

## Decision

- Every color is a token in `src/styles/tokens.css`, defined for light and dark.
  Components read colors from the tokens and do not set their own.
  The type roles, the spacing steps, the radii, the shadows, and the control sizes are tokens too.
  The lesson kit in `src/lessons/kit/` has its own palette and is the exception.
- `src/styles/tokens.test.ts` checks the contrast of text and marks on every surface they sit on.
- One blue accent marks the agent's content in focus.
  Amber marks what the user made.
  Neither carries meaning alone.
- Meaning is never carried by color alone.
  The user's marks differ from the agent's by shape and place as well as by amber, for example a link glyph.
  A planned line is dashed and every other line is solid, never a different tone.
  A status has its own glyph.
- Controls come from shared classes.
  `src/styles/controls.test.ts` counts hand-written control styles and does not let the count grow.

## Alternatives

- A component library with its own theme.
  Its values would sit outside the contrast test, and the map needs marks that no library has.
- Tell the agent's and the user's marks apart by color only.
  A reader who does not see amber, or a high contrast mode, would lose the difference.

## Consequences

- A theme or a contrast change is one edit in one file.
- A new kind of mark needs a shape, not only a new color.
- A style with a literal color fails review.
- The look is narrow on purpose: cool greys, one accent, one amber.
