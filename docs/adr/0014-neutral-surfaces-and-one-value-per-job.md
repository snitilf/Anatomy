# 0014. Neutral surfaces, and one value for each job of a color

Status: accepted. Supersedes 0009, amends 0007. Amended by 0019, 0021 and 0022.

## Context

0009 drew the app as ink on warm paper, with a frame around the page, and gave each group hue one color that did every job.
A color that is dark enough for a thin line was also the fill of the group markers, so the markers looked muddy and four groups looked alike.
Warm greys next to the four hues made the hues look dull.

## Decision

- Every neutral is pure: red, green and blue are equal.
  Light is white and near-white, and dark is near-black.
- The shell is flat.
  One hairline parts two regions, a quiet fill marks the current thing, and no surface at rest wears a shadow.
- Ink carries text, lines, actions, focus and selection, as in 0009.
- Each group hue has one value for each job: the fill of a marker, the ground of a marker tile, the wash of an area, the outline of an area, and a lit line.
  A filled shape never takes a color made for lines or text.
- The group hues are violet, golden yellow, teal and a cool grey.
- Coral, Sky, Amber, Sage and Crimson keep the jobs that 0009 gave them.
- The name of a thing is full ink.
  Grey is for descriptions, counts and section labels.
- Type has four sizes and two weights.
  Corners are 4, 8, 12 and 16px, and a button with a ground is a pill.
- The rest of 0007 stands: every value is a token, and no meaning is carried by color alone.

The values, the surfaces and the rules are in [src/styles/tokens.css](../../src/styles/tokens.css).

## Alternatives

- Keep the paper and change only the markers.
  The bright marks of four groups and the warm greys work against each other.
- One bright value for each hue.
  A bright yellow or teal is not 3:1 as a thin line on white.
- A shadow and a margin around the page.
  They take room from the map and say nothing that a hairline does not.

## Consequences

- `scripts/oldBlue.test.ts` fails on any value of the old paper or of the old blue, and on a fill that takes a color made for lines or text.
- `src/styles/tokens.test.ts` lists every color of the app, and checks neutrals, contrast, the distance between the hues, type and corners.
- A new kind of mark takes an existing job, or it needs a decision first.
