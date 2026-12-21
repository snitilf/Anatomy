# 0001. A board file is data and is never evaluated

Status: accepted

## Context

An agent writes the board file, which can come from any repository, and its text could be made to run.

## Decision

Anatomy never runs, imports, or loads anything that a board holds.
Text fields take a small Markdown subset, which a local parser turns into React text nodes.
A reference to a file is shown as text and is never opened.

## Alternatives

- HTML with a sanitizer: one miss runs code from a file nobody reviewed.
- Links and images that the user confirms: each is a request out of the machine (0005).

## Consequences

- A board from an unknown source is safe to open, and it can hold no links or images.
- Every new field needs a type, a size limit, and a rendering path that treats it as text.
