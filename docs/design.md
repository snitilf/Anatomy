# Design

Every color in Anatomy comes from a token in `src/styles/tokens.css`.
This page explains the color system, the type and the shapes: the job of each color, the ground under each surface, and the value of every token.
The decision is [ADR 0014](adr/0014-neutral-surfaces-and-one-value-per-job.md).
The rule that no color carries meaning by itself is in [ADR 0007](adr/0007-design-tokens-and-no-color-only-meaning.md).

## The job of each color

The palette is called Quartz.
Ink comes first.
Most of every screen is neutral: every surface, line and grey has the same value for red, green and blue.
Buttons, focus and selection are ink, never a hue.
Color is rare, so when it appears it carries a meaning.

| Color | Job | Tokens |
| --- | --- | --- |
| Neutral | surfaces, text, lines, and every action: buttons, focus, selection, the logo in the app | `--bg`, `--panel`, `--frame`, `--raised`, `--fg`, `--border`, `--accent`, `--accent-fill`, `--focus` |
| Coral | "look here": the walkthrough path and what needs you, and the icon of the page | `--line-strong`, `--attention` |
| Sky | your own work: notes, drawings, links, new parts, not sent | `--yours` |
| Amber | check this: possibly outdated, needs relinking | `--warning` |
| Sage | done: kept, adopted | `--success` |
| Crimson | delete, errors | `--danger` |
| Violet, golden yellow, teal, cool grey | the four groups, in turn | `--group-mark-N`, `--group-mark-tint-N`, `--group-N`, `--group-line-N` |

The dash-and-dot pattern and the glyph shapes of your work stay as well.
Color is the second signal, never the only one.

The rules:

- Coral, Sky, Sage and Amber have a darker `-text` step for words. The plain step is for dots, glyphs, lines and fills.
- Lines and arrowheads at rest are ink.
- A lit line takes the hue of the group it leads to. The path of a walkthrough is Coral.
- Coral and Sky are never a group hue. On the map, Coral always means the path, and Sky always means "yours".
- The name of a thing (a board, a place, a group, a part) is full ink, `--fg`. Grey is for descriptions, counts and section labels.

## The four group hues

Each hue has one value for each job, because one value cannot do them all.
A color that is dark enough for a thin line looks muddy when it fills a shape.

| Job | Token |
| --- | --- |
| the fill of a marker | `--group-mark-N` |
| the ground of a marker that is drawn as a tile | `--group-mark-tint-N` |
| the ink of the wash of an area, and the share it takes | `--group-N`, `--wash-N` |
| the wash where two areas of the hue overlap | `--wash-N-2` |
| a lit line and its arrowhead | `--group-line-N` |
| the outline of an area | `--group-edge`, which is the mark at `--mark-edge-share` |

`data-hue` on an element picks one of the four for everything in it: `--group-ink`, `--group-line`, `--group-mark`, `--group-mark-tint`, `--wash-share`, `--wash-share-2` and `--group-edge`.
With no `data-hue` the hue is the cool grey.

A filled shape never takes `--group-line-N` or a color made for text.
`scripts/oldBlue.test.ts` reads every style sheet for that.

## Rules every change is checked against

These rules hold for every change to the interface, not only for a new screen.
Each named test is in `src/styles/tokens.test.ts`, unless the row names another file.
A rule with no test is checked by reading the screen in light and dark.

| Rule | How to check it |
| --- | --- |
| Ink first: buttons, focus, selection and links are the text color. | The test "is ink". |
| Every neutral is pure. | The test "keeps every surface, line, text and ink neutral". |
| At most two signal hues on one screen at rest, with nothing selected, nothing hovered and no walkthrough. The signal hues are Coral, Sky, Amber, Sage and Crimson as a glyph, a dot, a line, a fill or a word. Group areas and markers do not count. | Look at the screen and count. |
| Coral appears only where something needs the user, or on the path of a walkthrough. | Search `src` for `attention` and for `line-strong`, and read each use. The test "never gives a group the color of the user, of the path, of a state or of danger". |
| A filled shape never takes a color made for lines or text. | `scripts/oldBlue.test.ts`. |
| The shell is flat. A hairline parts the regions, and no surface at rest wears a shadow. | The tests "draws one flat shell" and "keeps the one shadow low". |
| No gradient, no glow, no colored shadow, no halo. A selected or lit object is an edge. | The test "draws no halo". |
| No tinted border on a neutral surface. A border is `--border`, `--border-strong` or `--card-edge`. Only the outline of a group area has a hue. | `scripts/oldBlue.test.ts`. |
| No pastel badge on a row, no colored icon for decoration, no different color per list item. In a list a group shows its hue on the marker of its row only. | Look at the screen. |
| A dialog and the ground behind it fade in by opacity. A menu and the command menu open in one frame. | The tests in "surfaces that open at once". |
| A group area is one small step from the canvas: 1.05 to 1.16 in contrast, chroma at most 0.032. | The test "keeps a group area quiet". |
| The signal colors of one theme have one lightness, within 0.08 in OKLCH. | The test "keeps the signal colors in one lightness family per theme". |
| The names of a group are full ink on the map, in the outline and in the exported file. | The test "draws the name of a group in ink". |
| Type has four sizes and two weights, and each kind of thing has one corner. | The tests in "the type and the shapes". |

## Text tiers

Text has four tiers.
Each tier has one job.

| Tier | Token | Light, on the canvas | Dark, on the canvas | Job |
| --- | --- | --- | --- | --- |
| 1 | `--fg` | 13.9:1 | 15.5:1 | titles, names, values |
| 2 | `--fg-2` | 6.3:1 | 8.7:1 | body text, summaries |
| 3 | `--fg-3` | 5.7:1 | 6.9:1 | section labels, column headers, counts, key hints |
| 4 | `--fg-4` | 3.3:1 | 4.2:1 | placeholders, disabled words, glyphs with no words |

Tiers 1 to 3 hold 4.5:1 on every surface, also with a hover fill, a press fill or the tint of a selected row on it.
Tier 4 does not, so it never carries a fact that nothing else carries.
The top bar uses tiers 1 and 2 only.

## Type

| Size | Token | Line | Use |
| --- | --- | --- | --- |
| 12px | `--text-sm` | 16px | labels, counts, summaries on a card, connection labels |
| 13px | `--text-md` | 20px | the base: rows, buttons, body text, card titles |
| 14px | `--text-lg` | 20px | the title of a panel, a dialog or a view |
| 24px | `--text-xl` | 30px | the title of a page |

The weights are regular (400) and medium (500).
The tracking is -0.15px everywhere, and 0 for code.
Icons are 14px in a control, a row or a notice, with a 1.5px stroke.

## Shapes

| Corner | Token | Use |
| --- | --- | --- |
| 4px | `--radius-xs` | small marks: a keycap, a badge, a tag |
| 8px | `--radius-sm` | rows, fields, icon buttons, quiet buttons, segments |
| 12px | `--radius-md` | cards on the map, menus, floating bars |
| 16px | `--radius-lg` | group areas, cards in a page, notices, dialogs, the command menu |
| 999px | `--radius-pill` | a button with a ground |

A card on the map has 12px corners and not 16px, because a line may end 8px from a corner.

## The surfaces

| Surface | Light | Dark |
| --- | --- | --- |
| Canvas (`--bg`) | `#fafafa` | `#161616` |
| Top bar (`--frame`) and sidebar (`--panel`) | `#ffffff` | `#1a1a1a` |
| Cards, menus, dialogs (`--raised`) | `#ffffff` | `#212121` |

In light the bar, the sidebar and the cards are one white, and the canvas is a step below.
In dark each layer is a step up from the one before it: canvas, bar and sidebar, cards.
A step between two surfaces is small, so a line always parts them.

| Surface | Edge | Shadow |
| --- | --- | --- |
| The bar and the sidebar | `--border` | none |
| A card on the map | `--card-edge`, 3:1 on the card, on the canvas and on every group area | none |
| A button with a ground, a field | `--border`, `--border-strong` | none |
| A tooltip | `--border-strong` | none |
| Menus, popovers, dialogs, toolbars, a dragged card | `--border`, or `--border-strong` when the surface stays on screen | `--shadow-float`, which starts with a 1px ring in dark, where a shadow does not show |

## Selection, hover and focus

| State | A card on the map | A row in a list | A button |
| --- | --- | --- | --- |
| Rest | 1px edge, `--card-edge` | no fill | |
| Hover | the edge darkens and its lines light | fill `--hover` (black at 3%, dark white at 4%) | filled: the fill mixed 88% with `--bg` |
| Pressed | | fill `--active` (black at 5%, dark white at 7%) | filled: the fill mixed 80% with `--bg` |
| Selected | 2px ink edge: `border-color: var(--accent)` plus `box-shadow: 0 0 0 1px var(--accent)` | fill `--accent-tint` (black at 6%, dark white at 10%), which replaces the hover and the press fill | |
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
A selected row has twice the fill of a hovered row, and a contrast of at least 1.13 with the ground.

## The tokens

Every color token is set in `src/styles/tokens.css`.

| Token | Light | Dark |
| --- | --- | --- |
| `--bg` | `#fafafa` | `#161616` |
| `--panel` | `#ffffff` | `#1a1a1a` |
| `--frame` | `#ffffff` | `#1a1a1a` |
| `--raised` | `#ffffff` | `#212121` |
| `--hover` | `rgb(0 0 0 / 0.03)` | `rgb(255 255 255 / 0.04)` |
| `--active` | `rgb(0 0 0 / 0.05)` | `rgb(255 255 255 / 0.07)` |
| `--border` | `#ebebeb` | `#2a2a2a` |
| `--border-strong` | `#dddddd` | `#383838` |
| `--card-edge` | `#8a8a8a` | `#707070` |
| `--faded-label` | `93%` | `78%` |
| `--fade-line` | `0.62` | `0.54` |
| `--spot-line` | `0.16` | `0.22` |
| `--spot-label` | `0.32` | `0.38` |
| `--spot-card` | `0.5` | `0.45` |
| `--line` | `color-mix(in srgb, var(--fg) 60%, transparent)` | `color-mix(in srgb, var(--fg) 52%, transparent)` |
| `--group-mark-1` | `#6a5cf5` | `#8a7dff` |
| `--group-mark-2` | `#f2ab13` | `#f3cc52` |
| `--group-mark-3` | `#1cb394` | `#55dcc5` |
| `--group-mark-4` | `#7c99b8` | `#b4b9ca` |
| `--group-mark-tint-1` | `#d6d0fe` | `#272439` |
| `--group-mark-tint-2` | `#fee09c` | `#2b2718` |
| `--group-mark-tint-3` | `#b4ebdc` | `#1a2d29` |
| `--group-mark-tint-4` | `#cadcee` | `#282a31` |
| `--group-1` | `#6a5cf5` | `#8a7dff` |
| `--group-2` | `#f2ab13` | `#f3cc52` |
| `--group-3` | `#1cb394` | `#4fd6be` |
| `--group-4` | `#7b99b2` | `#adb3c6` |
| `--group-line-1` | `#5441d4` | `#9a8dff` |
| `--group-line-2` | `#8f5d06` | `#ecc650` |
| `--group-line-3` | `#0f6f5c` | `#5ddac4` |
| `--group-line-4` | `#4b5d7a` | `#bac0d2` |
| `--wash-1` | `7%` | `8%` |
| `--wash-1-2` | `13.51%` | `15.36%` |
| `--wash-2` | `8%` | `4%` |
| `--wash-2-2` | `15.36%` | `7.84%` |
| `--wash-3` | `8%` | `8%` |
| `--wash-3-2` | `15.36%` | `15.36%` |
| `--wash-4` | `8%` | `8%` |
| `--wash-4-2` | `15.36%` | `15.36%` |
| `--mark-edge-share` | `80%` | `78%` |
| `--sticky-mix` | `22%` | `18%` |
| `--fg` | `#292929` | `#ededed` |
| `--fg-2` | `#5d5d5d` | `#b4b4b4` |
| `--fg-3` | `#646464` | `#a0a0a0` |
| `--fg-4` | `#8a8a8a` | `#7a7a7a` |
| `--icon` | `#666666` | `#a0a0a0` |
| `--accent` | `#292929` | `#ededed` |
| `--accent-fill` | `#292929` | `#ededed` |
| `--accent-text` | `#292929` | `#ededed` |
| `--line-strong` | `#cf3f27` | `#ff7357` |
| `--accent-tint` | `rgb(0 0 0 / 0.06)` | `rgb(255 255 255 / 0.1)` |
| `--on-accent` | `#ffffff` | `#1a1a1a` |
| `--guide` | `rgb(207 63 39 / 0.85)` | `rgb(255 107 79 / 0.85)` |
| `--yours` | `#0a74c0` | `#4cb3f5` |
| `--yours-text` | `#075a98` | `#8fd0ff` |
| `--yours-ink` | `#0a74c0` | `#4cb3f5` |
| `--yours-tint` | `rgb(10 127 209 / 0.1)` | `rgb(76 179 245 / 0.14)` |
| `--danger` | `#bb2040` | `#ff738b` |
| `--danger-tint` | `rgb(187 32 64 / 0.07)` | `rgb(255 115 139 / 0.1)` |
| `--danger-fill` | `#c9263f` | `#c9263f` |
| `--on-danger` | `#ffffff` | `#ffffff` |
| `--attention` | `#c23a22` | `#ff6b4f` |
| `--attention-text` | `#b0351f` | `#ff8f78` |
| `--attention-tint` | `rgb(223 75 50 / 0.1)` | `rgb(255 107 79 / 0.14)` |
| `--success` | `#2a8554` | `#4cc38a` |
| `--success-text` | `#1f6e43` | `#7ad8a8` |
| `--warning` | `#b4771e` | `#e3a032` |
| `--warning-text` | `#84570b` | `#f2c06a` |
| `--focus` | `#292929` | `#ededed` |
| `--scrim` | `rgb(0 0 0 / 0.2)` | `rgb(0 0 0 / 0.6)` |
| `--shadow-float` | `0 1px 2px rgb(0 0 0 / 0.05), 0 4px 12px -2px rgb(0 0 0 / 0.07), 0 12px 28px -8px rgb(0 0 0 / 0.1)` | `0 0 0 1px rgb(0 0 0 / 0.5), 0 2px 4px rgb(0 0 0 / 0.3), 0 16px 36px -8px rgb(0 0 0 / 0.5)` |

## Changing a role

Each role is a small block, so a change of mind is a swap of values and nothing else:

| To change | Swap these tokens |
| --- | --- |
| the path of a walkthrough | `--line-strong` (one token per theme) |
| the lit lines of a selection | `--group-line-1` to `--group-line-4`. Set all four to the value of `--fg` to get one lit color back. |
| the markers of the groups | `--group-mark-1` to `--group-mark-4`, and `--group-mark-tint-1` to `--group-mark-tint-4` |
| the color of actions | `--accent-fill`, `--on-accent` |
| selection and focus | `--accent`, `--accent-text`, `--accent-tint`, `--focus` |
| the user's own work | `--yours`, `--yours-ink`, `--yours-text`, `--yours-tint` |
| how strong a group area is | `--wash-N`, and `--wash-N-2` as `1 - (1 - share)^2` |

A new value must also go into the table `QUARTZ` in `src/styles/tokens.test.ts`, which lists every color of the app.
