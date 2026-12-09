# 0009. Ink on paper, and one job for each color

Status: superseded by 0014. Amends 0007.

## Context

0007 gave the app one blue accent for the agent's content in focus and amber for what the user made, on cool greys.
Blue carried actions, focus, selection, links, and the agent's content at the same time, so it did not tell the reader anything.
Amber for the user's work clashed with amber for a warning.

## Decision

- The app is a printed page that the user marks up.
  The grounds are Paper and Stone, and Graphite ink carries text, lines, borders, actions, focus, and selection.
- Every other color has one job:
  - Coral is "look here": the walkthrough path and what needs the user.
  - Sky is the user's own work: notes, drawings, links, new parts, and what is not sent yet.
  - Amber, Sage, and Crimson are states: check this, done, and delete or error.
  - Indigo, Amber, Sage, and Slate are the four group hues.
- No blue carries an action.
- The rest of 0007 stands: every value is a token, and no meaning is carried by color alone.

The jobs, the grounds, and every step of every scale are in [src/styles/tokens.css](../../src/styles/tokens.css).

## Alternatives

- Keep one blue accent.
  It would keep meaning nothing, because it marks everything.
- Keep amber for the user's work.
  A warning and the user's own note would look the same.

## Consequences

- `scripts/oldBlue.test.ts` fails on any value of the old blue.
- `src/styles/tokens.test.ts` checks that the accent is Graphite ink, that no group takes the hue of the user or of the path, and the contrast of text and marks.
- A new kind of mark takes an existing job, or it needs a decision first.
