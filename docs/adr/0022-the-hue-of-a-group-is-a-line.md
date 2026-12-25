# 0022. The hue of a group is a line, and a change is a bead

Status: accepted. Amends 0014 and 0019.

## Context

0014 gave each group a wash of its hue as the ground of its box.
On a dark ground a wash needs a low lightness, and a hue at a low lightness reads as brown, olive or grey, so the boxes looked muddy beside clean neutrals.
The group hues also shared families with the user's blue and with the amber of what needs a look.
A part that a revision changed wore a tab with a word across its top edge, which covered the edge and was not there in the far view.

## Decision

- The neutrals are one cool grey, or white or black at an alpha.
- A group box has one neutral ground, a hair lighter than the canvas, whatever its hue.
  Its hue is a line around it, about 1px on screen at every zoom, in exactly the color of the group's circle in the lists and of its lit lines.
- The group hues are violet, teal, pink and lime.
  Blue is only the user, and amber is only "look here": something waits, or it changed.
- What a revision did is one bead with a glyph: a plus for new, a dot for changed, a minus for removed.
  It is the same on a card, beside a line, in the far view and in the notes.
  The word opens on hover, focus and selection, and a screen reader always hears it.

## Alternatives

- Bright solid boxes with dark cards on them.
  The boxes are the loudest thing on the screen, and the cards sink instead of stand out.
- A hue that falls from the top edge of a box and fades out.
  It is a gradient, and a tall box and a short one get different grounds.
- A bar beside a changed card, or a folded corner.
  Both say that something happened, and neither says what.

## Consequences

- `src/styles/tokens.test.ts` fails when a box ground takes a hue, when a source file fills an area with a group color, and when two group hues are too close, also as a reader with a color deficiency sees them.
- A fifth group takes the first hue again, as before, so the name on the box still tells two groups apart.
