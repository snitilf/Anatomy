# Design

Every color in Anatomy comes from a token in `src/styles/tokens.css`.
This page explains the color system: the job of each color, the ground under each surface, and every step of every scale.
The rule that no color carries meaning by itself is in [ADR 0007](adr/0007-design-tokens-and-no-color-only-meaning.md).

## The job of each color

Ink comes first.
Most of every screen is Paper, Stone and Graphite, with Slate for quiet text.
Buttons, focus and selection are Graphite ink, never a hue.
Color is rare, so when it appears it carries a meaning.

The palette has ten scales.
Each scale has one job, and no job has two scales.

| Scale | Job | Tokens |
| --- | --- | --- |
| Paper | the canvas, and the cards in dark | `--bg`, `--panel` in light, `--raised` in dark |
| Stone | the frame, and the cards in light | `--frame`, `--raised` in light |
| Graphite | text, lines, borders, the dark frame, and every action: buttons, focus, selection, the logo in the app | `--fg`, `--fg-2`, `--line`, `--border`, `--accent`, `--accent-fill`, `--on-accent`, `--focus` |
| Slate | quiet text and glyphs, and one group hue | `--fg-3`, `--fg-4`, `--fg-2` in dark, `--group-4` |
| Coral | "look here": the walkthrough path and what needs you, and the icon of the page | `--line-strong`, `--attention` |
| Sky | your own work: notes, drawings, links, new parts, not sent | `--yours` |
| Amber | check this: possibly outdated, needs relinking. Also one group hue | `--warning`, `--group-2` |
| Sage | done: kept, adopted. Also one group hue | `--success`, `--group-3` |
| Crimson | delete, errors | `--danger` |
| Indigo | a group hue only: no blue carries an action | `--group-1` |

Sky is the scale of the user's own work.
Anatomy has no other use for an information color, so Sky's whole job is the information the user added.
Sky as ink on the agent's Graphite print reads like a pen on a printed page.
The dash-and-dot pattern and the glyph shapes stay as well.
Color is the second signal, never the only one.

The rules:

- Every color token is a step of a scale, or a step with an alpha. No token is exempt.
- Coral, Sky, Sage and Amber at their bright steps do not reach 4.5:1 as text, so they are dots, glyphs, lines and fills. Each has a darker `-text` step for words.
- Lines and arrowheads at rest are Graphite ink.
- Group areas take four hues in turn as a very quiet wash: Indigo, Amber, Sage, Slate.
- A lit line takes the hue of the group it leads to. The path of a walkthrough is Coral.
- Coral and Sky are never a group hue. On the map, Coral always means the path, and Sky always means "yours".
- A group hue appears in three forms only: an area wash on the map, an 8px square swatch in a list, and a lit line. It is never the color of a glyph, of text, or of a row.

## Rules every change is checked against

These rules hold for every change to the interface, not only for a new screen.
Each named test is in `src/styles/tokens.test.ts`.
A rule with no test is checked by reading the screen in light and dark.

| Rule | How to check it |
| --- | --- |
| Ink first: buttons, focus, selection and links are Graphite. | The test "is ink: every accent token is a Graphite step". |
| At most two signal hues on one screen at rest, with nothing selected, nothing hovered and no walkthrough. The signal hues are Coral, Sky, Amber, Sage and Crimson as a glyph, a dot, a line, a fill or a word. Group washes and swatches do not count. | Look at the screen and count. |
| Coral appears only where something needs the user, or on the path of a walkthrough. | Search `src` for `attention` and for `line-strong`, and read each use. The test "never gives a group the hue of the user or of the path". |
| No gradient, no glow, no colored shadow, no halo. A selected or lit object is an edge. | The test "draws no halo". |
| No tinted border on a neutral surface. A border is `--border`, `--border-strong`, `--card-edge` or `--group-edge`, all Graphite with an alpha. | The test "keeps a group wash quiet" checks `--group-edge`. |
| No pastel badge on a row, no colored icon for decoration, no different color per list item. In a list a group shows its hue as an 8px swatch on the group bar only. | Look at the screen. |
| Shadows are Graphite 900 at a low alpha: at most 0.16 in light and 0.5 in dark. | The scales test: every `rgb()` triple in `tokens.css` is a scale step. The test "keeps every shadow low". |
| A dialog and the ground behind it fade in by opacity. A menu and the command menu open in one frame. | The tests in "surfaces that open at once". |
| A group wash is one small step from the canvas: 1.06 to 1.14 in contrast, chroma at most 0.022. | The test "keeps a group wash quiet". |
| The signal colors of one theme have one lightness, within 0.05 in OKLCH. | The test "keeps the signal colors in one lightness family per theme". |
| Dark is warm Graphite, never pure black. Layers are one quiet step apart and every edge has a border. | The tests "steps up from the frame to the shell, the canvas, and the cards, in that order" and "keeps dark theme contrast and values intact". |
| Text has four tiers with fixed jobs. | Read the table below before you pick a text token. |

## Text tiers

Text has four tiers.
Each tier has one job.

| Tier | Token | Light | Dark | Job |
| --- | --- | --- | --- | --- |
| 1 | `--fg` | Graphite 900, 14.8:1 | Graphite 100, 13.0:1 | titles, names, values |
| 2 | `--fg-2` | Graphite 800, 10.1:1 | Slate 200, 10.9:1 | body text, summaries |
| 3 | `--fg-3` | Slate 700, 6.9:1 | Slate 300, 8.3:1 | labels, column headers, counts, key hints |
| 4 | `--fg-4` | Slate 600, 4.5:1 on the canvas, 4.2:1 on the sidebar | Slate 400, 6.1:1 | placeholders, disabled words, glyphs with no words |

Tier 4 does not hold 4.5:1 on every ground, so it never carries a fact that nothing else carries.
The top bar sits on the frame and uses tiers 1 and 2 only.

## The backgrounds

Light comes from Paper and Stone, and dark from Graphite and Paper, in the same order: frame, sidebar, canvas, card, from darkest to lightest.
Layers are one quiet step apart, between 1.1 and 1.3 in contrast, and every edge has a border.

| Layer | Light | Dark |
| --- | --- | --- |
| Frame (`--frame`) | Stone 200 `#dad6cd` | Graphite 900 `#1f1e1c` |
| Sidebar and shell (`--panel`) | Paper 100 `#edebe6` | Graphite 900 `#1f1e1c` |
| Canvas (`--bg`) | Paper 50 `#f3f1ec` | Paper 900 `#252420` |
| Cards, menus, dialogs (`--raised`) | Stone 50 `#fbf6ed` | Paper 800 `#3c3a36` |

How far apart the layers sit:

| Pair | Light | Dark |
| --- | --- | --- |
| Frame against canvas | 1.28 | 1.07, plus a border |
| Frame against sidebar | 1.22 | the same color |
| Canvas against card | 1.05, plus a card edge at 50% ink (3:1) and a shadow | 1.37 |

The lightest steps of the scales are close to Paper 50, so in light a card is separated by its edge, which is always drawn.

The shadow follows the size of a surface.

| Surface | Shadow | Edge |
| --- | --- | --- |
| Cards and paper buttons | `--card-shadow` | `--card-edge`, `--border` |
| Tooltips | `--card-shadow` | `--border-strong`, because the shadow is small |
| Menus, popovers, dialogs, toolbars, a dragged card | `--shadow-float`, which starts with a 1px ring in dark, where a shadow does not show | `--border`, or `--border-strong` when the surface stays on screen |
| The page on the frame | `--shadow-page` in light, none in dark | `--border-strong` |
| Primary, quiet and link buttons | none | none |

## Selection, hover and focus

| State | A card on the map | A row in a list | A button |
| --- | --- | --- | --- |
| Rest | 1px edge, `--card-edge` (ink at 50%) | no fill | |
| Hover | the edge darkens and its lines light | fill `--hover` (ink at 6%, dark 5%) | filled: the fill mixed 88% with `--bg` |
| Pressed | | fill `--active` (ink at 10%, dark 7%) | filled: the fill mixed 80% with `--bg` |
| Selected | 2px ink edge: `border-color: var(--accent)` plus `box-shadow: 0 0 0 1px var(--accent)` | fill `--accent-tint` (ink at 12%, dark 9%), which replaces the hover and the press fill | |
| Related to the selection | 1px edge, ink at 85% | | |
| On the step of a walkthrough | 2px Coral edge: `--line-strong` in the same two properties | | |
| Focus (keyboard) | 2px ring `--focus` with a 2px gap: `outline: var(--ring-width) solid var(--focus); outline-offset: var(--ring-gap)` | inset 2px ring `--focus` | filled: the same ring with the gap. Others: `box-shadow: var(--ring)` |

Selection is an edge or a fill with no gap.
In the far view a tile has no text and a 2px edge is under one pixel on screen, so a state is a fill.
A tile on a step of a walkthrough is filled Coral (`--line-strong`), a selected tile is filled ink (`--accent`), and a tile that is both is Coral: the path wins.
A lit line takes the hue of the group at the end it leads to, seen from the selected part, and the arrowhead takes the same hue.
The line of a connection that is selected, hovered or focused takes the hue of its target.
A line on the step of a walkthrough is Coral, and a line of the user stays Sky with its dash and dot.
Focus is a ring, with a gap wherever the thing under it is ink.
A selected row has twice the fill of a hovered row, a contrast of 1.13 in light and 1.12 in dark.

## The tokens

Every token below is set in `src/styles/tokens.css`.
A value is a step of one scale, or a step with an alpha.
The Step column names the scale and the step.

Light, on `:root, :root[data-theme='light']`:

| Token | Value | Step |
| --- | --- | --- |
| `--bg` | `#f3f1ec` | Paper 50 |
| `--panel` | `#edebe6` | Paper 100 |
| `--frame` | `#dad6cd` | Stone 200 |
| `--raised` | `#fbf6ed` | Stone 50 |
| `--hover`, `--active` | `rgb(31 30 28 / 0.06)`, `rgb(31 30 28 / 0.1)` | Graphite 900 |
| `--border`, `--border-strong` | `rgb(31 30 28 / 0.14)`, `rgb(31 30 28 / 0.24)` | Graphite 900 |
| `--card-edge` | `rgb(31 30 28 / 0.5)` | Graphite 900 |
| `--group-edge` | `rgb(31 30 28 / 0.14)` | Graphite 900: neutral, never the hue of the group |
| `--card-shadow` | `0 1px 2px rgb(31 30 28 / 0.08)` | |
| `--faded-label`, `--fade-line` | `92%`, `0.62` | |
| `--spot-line`, `--spot-label`, `--spot-card` | `0.16`, `0.32`, `0.5` | |
| `--line` | `color-mix(in srgb, var(--fg) 60%, transparent)` | Graphite ink |
| `--line-strong` | `#8d2e1a` | Coral 700 (7.33:1 on the canvas): the walkthrough path |
| `--wash-share`, `--wash-share-2` | `8%`, `15.36%` | a wash is 1.08 to 1.09 from the canvas |
| `--group-1` to `--group-4` | `#5b78fa`, `#b27901`, `#6e8a6a`, `#82868e` | the 500 steps of Indigo, Amber, Sage, Slate |
| `--group-line-1` to `--group-line-4` | `#3a4fd1`, `#906102`, `#5b7457`, `#4f5359` | Indigo 600, Amber 600, Sage 600, Slate 700 |
| `--sticky-mix` | `22%` | |
| `--fg`, `--fg-2` | `#1f1e1c`, `#3b3a38` | Graphite 900, 800 |
| `--fg-3` | `#4f5359` | Slate 700 |
| `--fg-4`, `--icon` | `#6b6f76`, `var(--fg-4)` | Slate 600 |
| `--accent` | `#1f1e1c` | Graphite 900: selection edge |
| `--accent-fill` | `#1f1e1c` | Graphite 900: the fill of a primary button |
| `--on-accent` | `#f8f7f4` | Graphite 50 (15.55:1 on the fill, 10.6:1 hovered, 7.3:1 pressed) |
| `--accent-text` | `#1f1e1c` | Graphite 900: a link, with an underline |
| `--accent-tint` | `rgb(31 30 28 / 0.12)` | Graphite 900: the fill of a selected row |
| `--focus` | `#1f1e1c` | Graphite 900 |
| `--guide` | `rgb(48 113 161 / 0.7)` | Sky 600 |
| `--yours`, `--yours-ink` | `#3071a1` | Sky 600 (4.65:1 on the canvas, 4.87:1 on a card) |
| `--yours-text` | `#0a3e60` | Sky 800 (9.94:1) |
| `--yours-tint` | `rgb(76 147 201 / 0.14)` | Sky 500 |
| `--danger`, `--danger-fill` | `#912727`, `#c23b3b` | Crimson 700, 600 |
| `--on-danger` | `#f8f7f4` | Graphite 50 |
| `--danger-tint` | `rgb(194 59 59 / 0.08)` | Crimson 600 |
| `--attention`, `--attention-text` | `#b1432c`, `#8d2e1a` | Coral 600, 700 |
| `--attention-tint` | `rgb(226 102 75 / 0.12)` | Coral 500 |
| `--success`, `--success-text` | `#5b7457`, `#445941` | Sage 600, 700 |
| `--warning`, `--warning-text` | `#906102`, `#6f4a03` | Amber 600 (4.77:1), 700 |
| `--scrim` | `rgb(31 30 28 / 0.2)` | Graphite 900 |
| `--shadow-float` | `0 1px 2px rgb(31 30 28 / 0.06), 0 4px 10px -2px rgb(31 30 28 / 0.08), 0 16px 36px -8px rgb(31 30 28 / 0.16)` | |
| `--shadow-page` | `0 1px 2px rgb(31 30 28 / 0.08), 0 8px 24px -6px rgb(31 30 28 / 0.14)` | |

Dark, on `:root[data-theme='dark']`:

| Token | Value | Step |
| --- | --- | --- |
| `--bg` | `#252420` | Paper 900 |
| `--panel`, `--frame` | `#1f1e1c` | Graphite 900 |
| `--raised` | `#3c3a36` | Paper 800 |
| `--hover`, `--active` | `rgb(236 235 232 / 0.05)`, `rgb(236 235 232 / 0.07)` | Graphite 100 |
| `--border`, `--border-strong` | `rgb(236 235 232 / 0.09)`, `rgb(236 235 232 / 0.16)` | Graphite 100 |
| `--card-edge` | `rgb(236 235 232 / 0.44)` | Graphite 100 |
| `--group-edge` | `rgb(236 235 232 / 0.12)` | Graphite 100 |
| `--card-shadow` | `0 1px 2px rgb(31 30 28 / 0.3)` | |
| `--faded-label`, `--fade-line` | `75%`, `0.54` | |
| `--spot-line`, `--spot-label`, `--spot-card` | `0.22`, `0.38`, `0.45` | |
| `--line` | `color-mix(in srgb, var(--fg) 52%, transparent)` | |
| `--line-strong` | `#ffa28c` | Coral 300 (7.99:1) |
| `--wash-share`, `--wash-share-2` | `7%`, `13.51%` | a wash is 1.11 to 1.13 from the canvas |
| `--group-1` to `--group-4` | `#7e9aff`, `#e0a23a`, `#90aa8d`, `#9da2a9` | the 400 steps of Indigo, Amber, Sage, Slate |
| `--group-line-1` to `--group-line-4` | `#7e9aff`, `#e0a23a`, `#90aa8d`, `#b9bec6` | Indigo 400, Amber 400, Sage 400, Slate 300 |
| `--sticky-mix` | `18%` | |
| `--fg`, `--fg-2`, `--fg-3` | `#ecebe8`, `#d3d8e0`, `#b9bec6` | Graphite 100, Slate 200, Slate 300 |
| `--fg-4` | `#9da2a9` | Slate 400 |
| `--accent`, `--accent-fill`, `--accent-text`, `--focus` | `#ecebe8` | Graphite 100 |
| `--on-accent` | `#1f1e1c` | Graphite 900 (13.97:1 on the fill) |
| `--accent-tint` | `rgb(236 235 232 / 0.09)` | Graphite 100 |
| `--guide` | `rgb(107 168 217 / 0.6)` | Sky 400 |
| `--yours`, `--yours-ink` | `#6ba8d9` | Sky 400 (6.09:1 on the canvas, 4.45:1 on a card. A glyph needs 3:1.) |
| `--yours-text` | `#b5ddff` | Sky 200 (7.97:1 on a card) |
| `--yours-tint` | `rgb(107 168 217 / 0.14)` | Sky 400 |
| `--danger`, `--danger-fill` | `#ffa099`, `#c23b3b` | Crimson 300, 600 |
| `--on-danger` | `#f8f7f4` | Graphite 50 |
| `--danger-tint` | `rgb(241 119 113 / 0.1)` | Crimson 400 |
| `--attention`, `--attention-text` | `#ec7e65`, `#ffa28c` | Coral 400, 300 |
| `--attention-tint` | `rgb(236 126 101 / 0.14)` | Coral 400 |
| `--success`, `--success-text` | `#90aa8d`, `#aec5ab` | Sage 400, 300 |
| `--warning`, `--warning-text` | `#e0a23a`, `#fcd090` | Amber 400, 200 |
| `--scrim` | `rgb(31 30 28 / 0.6)` | Graphite 900 |
| `--shadow-float` | `0 0 0 1px rgb(31 30 28 / 0.5), 0 2px 4px rgb(31 30 28 / 0.3), 0 16px 36px -8px rgb(31 30 28 / 0.5)` | |
| `--shadow-page` | `none` | |

`--group-ink` lives in the shared `:root`.
It is `var(--group-4)` by default, and `[data-hue='1']` to `[data-hue='4']` pick one of the four group hues.

## Changing a role

Each role is a small block, so a change of mind is a swap of values and nothing else:

| To change | Swap these tokens |
| --- | --- |
| the path of a walkthrough | `--line-strong` (one token per theme) |
| the lit lines of a selection | `--group-line-1` to `--group-line-4`. Set all four to the value of `--fg` to get one lit color back. |
| the color of actions | `--accent-fill`, `--on-accent` |
| selection and focus | `--accent`, `--accent-text`, `--accent-tint`, `--focus` |
| the user's own work | `--yours`, `--yours-ink`, `--yours-text`, `--yours-tint` |
| how strong a group area is | `--wash-share`, and `--wash-share-2` as `1 - (1 - share)^2` |

## The scales

The palette has ten scales of ten steps each.
Every color in the app is one of these steps, alone or with an alpha.

| Scale | 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Paper | #F3F1EC | #EDEBE6 | #D9D7D2 | #BFBDB9 | #A3A19D | #888681 | #6D6C67 | #54524E | #3C3A36 | #252420 |
| Stone | #FBF6ED | #EFEBE2 | #DAD6CD | #C1BDB5 | #A5A199 | #89867E | #6F6B63 | #56524B | #3D3A33 | #27241D |
| Slate | #F3F7FE | #E7EBF3 | #D3D8E0 | #B9BEC6 | #9DA2A9 | #82868E | #6B6F76 | #4F5359 | #373B41 | #21242A |
| Graphite | #F8F7F4 | #ECEBE8 | #D9D7D4 | #BFBDBB | #A3A19F | #878683 | #6D6C69 | #535250 | #3B3A38 | #1F1E1C |
| Indigo | #F4F7FF | #E4EBFE | #C9D6FE | #A5BBFF | #7E9AFF | #5B78FA | #3A4FD1 | #3245AC | #202E84 | #10175F |
| Sky | #F0F8FE | #DBEEFE | #B5DDFF | #8EC4F1 | #6BA8D9 | #4C93C9 | #3071A1 | #1E5780 | #0A3E60 | #01263F |
| Coral | #FFF4F1 | #FFE4DE | #FEC9BD | #FFA28C | #EC7E65 | #E2664B | #B1432C | #8D2E1A | #6A1A08 | #470A01 |
| Amber | #FFF5E8 | #FFE7C7 | #FCD090 | #E5B46C | #E0A23A | #B27901 | #906102 | #6F4A03 | #503400 | #332001 |
| Sage | #EBFDE8 | #DEF2DB | #CADFC6 | #AEC5AB | #90AA8D | #6E8A6A | #5B7457 | #445941 | #2E402C | #1A2818 |
| Crimson | #FEF4F3 | #FFE4E1 | #FFC8C3 | #FFA099 | #F17771 | #D95450 | #C23B3B | #912727 | #6D1216 | #4A0107 |
