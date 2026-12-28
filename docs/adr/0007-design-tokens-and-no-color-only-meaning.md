# 0007. One dark look from tokens, and no meaning by color alone

Status: accepted

## Context

A reader may use a high contrast mode or may not see color well, and styles that choose their own values drift apart and break contrast.
Two themes meant that every change to the look was drawn, checked, and tested twice, and the owner asked for dark only.

## Decision

- There is one theme, and it is dark.
  Forced colors, the high contrast mode of the system, still apply.
- Every color, size, and radius is a token (`src/styles/tokens.css`), and tests check the contrast of text and marks on every surface.
- Meaning is never carried by color alone: marks of the user differ from marks of the agent by shape and place, a planned line is dashed, and a status has its own glyph.
- The neutrals are one cool grey, and each color has one job: blue is only the user, amber is only "look here", green is done, and red is danger.
- The shell is flat: a hairline parts two regions, and no surface at rest wears a shadow.
- A group box has one neutral ground, and its hue (violet, teal, pink, or lime) is a line around it.
- What a revision did is one bead with a glyph: a plus for new, a dot for changed, a minus for removed.
- Text is in the system font, SF Pro on Apple devices and Inter, which comes with the app, on the others.
  There are three weights: 400 for text, 500 for names and controls, and 600 for a title only.

## Alternatives

- A component library with its own theme: its values sit outside the contrast test.
- A light theme beside the dark one: two looks to draw and test.
- A wash of the group hue as the ground of a box: on a dark ground it reads as brown, olive, or grey.
- One bundled font on every system: a monospaced one read less well in the real app, and its wider letters left labels out of the first view of the map.

## Consequences

- A new kind of mark needs a shape, not only a color.
- A fifth group takes the first hue again, and the name on the box tells the two apart.
- `src/styles/tokens.test.ts` and `scripts/oldBlue.test.ts` hold the contrast, the hue distance, and the old values out.
