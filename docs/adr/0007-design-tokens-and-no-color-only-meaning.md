# 0007. Design tokens, and no meaning by color alone

Status: accepted. Amended by 0009, 0014, 0015 and 0019.

## Context

A reader may use a high contrast mode or may not see color well, and styles that choose their own values drift apart and break contrast.

## Decision

Every color is a token (`src/styles/tokens.css`), and a test checks the contrast of text and marks on every surface.
Meaning is never carried by color alone: marks of the user differ from marks of the agent by shape and place, a planned line is dashed, and a status has its own glyph.

## Alternatives

- A component library with its own theme: its values sit outside the contrast test.
- Marks told apart by color only: a reader who does not see the color loses the difference.

## Consequences

- A new kind of mark needs a shape, not only a color.
