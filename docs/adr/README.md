# Architecture decision records

Each record states one decision that is costly to reverse, the reason for it, and what follows from it.
A record is not rewritten when the decision changes.
A new record replaces it, and the old one gets the status `superseded by` and the number of the new one.
When a new record changes only a part of an old one, the status of the old one says `Amended by` and the number.
In the records, `anatomy apply` and `anatomy fmt` mean the board tool, not [the `anatomy` command](../command.md#use).

| Record | Decision |
| --- | --- |
| [0001](0001-board-file-is-data-never-evaluated.md) | A board file is data and is never evaluated. |
| [0002](0002-two-layers-board-and-user-layer.md) | The agent owns the board, and the user owns the layer. |
| [0003](0003-schema-versioning.md) | Formats are versioned, and the schema is the single source. |
| [0004](0004-storage-in-project-folder-and-browser.md) | Work is kept in the project folder or in the browser. |
| [0005](0005-local-only-no-ai-no-network-no-telemetry.md) | No AI calls, no network, no telemetry. |
| [0006](0006-stable-ids-and-patch-revisions.md) | IDs never change, and revisions are made by patch. |
| [0007](0007-design-tokens-and-no-color-only-meaning.md) | Design tokens, and no meaning by color alone. |
| [0008](0008-a-loopback-bridge-opens-folders-without-the-picker.md) | A loopback bridge opens folders where the browser has no picker. |
| [0009](0009-ink-on-paper-and-one-job-per-color.md) | Ink on paper, and one job for each color (superseded by 0014). |
| [0010](0010-a-tree-that-passed-is-not-tested-again-on-main.md) | A tree that passed is not tested again on main. |
| [0011](0011-one-command-starts-one-server.md) | One command starts one server, and a single-use ticket hands it a folder. |
| [0012](0012-a-layer-is-never-replaced-unseen.md) | A layer is never replaced unseen. |
| [0013](0013-safety-copies-outside-the-project.md) | Safety copies outside the project are copies only. |
| [0014](0014-neutral-surfaces-and-one-value-per-job.md) | Neutral surfaces, and one value for each job of a color. |
| [0015](0015-lessons-are-removed.md) | Lessons are removed, and a board that names one still opens. |
| [0016](0016-the-command-is-the-one-way-to-open-a-project.md) | The `anatomy` command is the one way to open a project. |
| [0017](0017-a-pen-a-circle-and-notes.md) | The user draws with a pen and a circle, and notes say the rest. |
| [0018](0018-a-note-on-a-step-and-drafts.md) | A note can be on a walkthrough step, and a half-written note is a draft. |
| [0019](0019-there-is-one-theme-and-it-is-dark.md) | There is one theme, and it is dark. |
| [0020](0020-one-font-that-comes-with-the-app.md) | One font comes with the app (superseded by 0021). |
| [0021](0021-the-system-font-and-square-buttons.md) | The system font is back, and every button keeps corners of 8px. |
| [0022](0022-the-hue-of-a-group-is-a-line.md) | A group box is neutral with its hue in the line around it, and a change is a bead. |
| [0023](0023-an-arrow-is-stored-as-a-line.md) | The user draws arrows that stick to parts, and a file stores each as a line of the pen. |
| [0024](0024-a-note-on-a-box-is-stored-as-a-note-on-the-board.md) | The user writes notes on a box, and a file stores each as a note on the board. |

The shape of a record: Status, Context, Decision, Alternatives, Consequences.
