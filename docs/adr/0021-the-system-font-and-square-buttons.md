# 0021. The system font, and square buttons

Status: accepted. Supersedes 0020, amends 0014.

## Context

In the real app, Paper Mono read less well than the system font, and its wider letters left labels of the map out of their first view.

## Decision

Text is set in the system font again: SF Pro on Apple devices, and Inter, which comes with the app, on the others.
Code and paths keep their monospaced font.
There are three weights: 400 for text, 500 for names and controls, and 600 for a title only.
Every button keeps the corners of 8px from 0020.
The layout measures text as it did before 0020.

## Alternatives

- Keep Paper Mono: the owner did not like it in use.
- Use 600 for every name: rows of a list then compete with the titles.

## Consequences

- A new weight or a new size is a new record, and a new test.
