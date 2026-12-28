# Architecture decision records

Each record states one decision that is costly to reverse, the reason for it, and what follows from it.
A record says what holds now.
When a decision changes, rewrite its record.
In the records, `anatomy apply` and `anatomy fmt` mean the board tool, not [the `anatomy` command](../command.md).

| Record | Decision |
| --- | --- |
| [0001](0001-board-file-is-data-never-evaluated.md) | A board file is data and is never evaluated. |
| [0002](0002-two-layers-board-and-user-layer.md) | The agent owns the board, and the user owns the layer. |
| [0003](0003-schema-versioning.md) | Formats are versioned, and the schema is the single source. |
| [0005](0005-local-only-no-ai-no-network-no-telemetry.md) | No AI calls, no network, no telemetry. |
| [0006](0006-stable-ids-and-patch-revisions.md) | IDs never change, and revisions are made by patch. |
| [0007](0007-design-tokens-and-no-color-only-meaning.md) | One dark look from tokens, and no meaning by color alone. |
| [0008](0008-a-loopback-bridge-opens-folders-without-the-picker.md) | The command and a loopback bridge open a project. |
| [0010](0010-a-tree-that-passed-is-not-tested-again-on-main.md) | A tree that passed is not tested again on main. |
| [0011](0011-one-command-starts-one-server.md) | One command starts one server, and a single-use ticket hands it a folder. |
| [0012](0012-a-layer-is-never-replaced-unseen.md) | A layer is never replaced unseen. |
| [0013](0013-safety-copies-outside-the-project.md) | Safety copies outside the project are copies only. |
| [0017](0017-what-the-user-adds.md) | The user adds drawings, arrows, and notes, and an older Anatomy keeps them. |

The shape of a record: Status, Context, Decision, Alternatives, Consequences.
