# 0014. Neutral surfaces, and one value for each job of a color

Status: accepted. Supersedes 0009, amends 0007. Amended by 0019, 0021 and 0022.

## Context

One color served both as a thin line and as the fill of a group marker, so the markers looked muddy and four groups looked alike.

## Decision

Every neutral is pure: red, green and blue are equal.
The shell is flat: one hairline parts two regions, and no surface at rest wears a shadow.
Each group hue has one value for each job: marker fill, marker tile ground, area wash, area outline, and lit line.
A filled shape never takes a color made for lines or text.
Ink and the other jobs of 0009 stay.
The values are in `src/styles/tokens.css`.

## Alternatives

- Change only the markers: bright marks and warm greys work against each other.
- One bright value for each hue: a bright yellow is not 3:1 as a thin line on white.

## Consequences

- `scripts/oldBlue.test.ts` and `src/styles/tokens.test.ts` hold the old values out and check contrast and hue distance.
