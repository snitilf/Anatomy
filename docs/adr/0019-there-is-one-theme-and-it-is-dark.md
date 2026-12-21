# 0019. There is one theme, and it is dark

Status: accepted. Amends 0007 and 0014. Amended by 0022.

## Context

Two themes meant that every change to the look was drawn, checked and tested twice.
The owner asked for dark only.

## Decision

There is one theme, and it is dark: each color token has one value, and the page declares `color-scheme: dark`.
The theme choice and its stored setting are removed, and a choice that a browser saved before is ignored.
Forced colors, the high contrast mode of the system, still apply.
The page icon and the install icons keep their colors, because they sit on the tab bar and the dock.

## Alternatives

- Keep the light theme, or follow the system: both need two themes.

## Consequences

- A reader who needs a light page has the high contrast mode of the system or the settings of the browser.
