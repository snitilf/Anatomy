# 0019. There is one theme, and it is dark

Status: accepted. Amends 0007 and 0014. Amended by 0022.

## Context

Anatomy had a light and a dark theme, with a choice in Settings and dark as the default.
Every color had two values, and every change to the look had to be drawn, checked and tested twice.
The owner asked for dark only.

## Decision

- There is one theme, and it is dark.
  Each color token has one value.
- The theme choice, its stored setting and the script that applied it before the first paint are removed.
  A choice that a browser saved before is ignored.
- The page declares `color-scheme: dark`, so the controls and scrollbars of the browser are dark too.
- Forced colors, the high contrast mode of the system, still apply.
- The icon of the page and the install icons keep their colors.
  They sit on the tab bar and the dock of the system, not on the page.
- The rest of 0007 and 0014 stands: every value is a token, the neutrals are pure, contrast is tested, and no meaning is carried by color alone.

## Alternatives

- Keep the light theme.
  It doubles the work on every visual change.
- Follow the system.
  That needs both themes.

## Consequences

- A visual change is drawn and checked once.
- A reader who needs a light page has the high contrast mode of the system, or the settings of the browser.
