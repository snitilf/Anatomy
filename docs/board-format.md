# Board format, version 1

A board is a JSON file that explains a plan, feature, or project as parts, connections, open questions, and scenarios.
An agent or a person writes the file, and Anatomy opens it.
The file is data only: Anatomy never runs, fetches, or evaluates anything in it, and shows file paths as text.

The definition is [`schema/board.v1.schema.json`](../schema/board.v1.schema.json).
[`schema/board.v1.fields.txt`](../schema/board.v1.fields.txt) lists every field with its limit.
Three examples are in [`src/examples/`](../src/examples/), and [the authoring guide](authoring-guide.md) says how to write a good board.

## Top level

| Field | Required | Meaning |
| --- | --- | --- |
| `format` | yes | Always `"anatomy-board"`. |
| `schemaVersion` | yes | Always `1`. |
| `id` | yes | A stable ID for the board. |
| `revision` | yes | A whole number, 1 or higher. Increase it when the content changes. |
| `title` | yes | A short title. `validate` warns when it has more than 6 words. |
| `goal` | yes | What the reader must understand after reading the board. |
| `scope` | yes | `includes` and `excludes`: short statements about what the board covers. |
| `groups` | no | Named areas on the map, such as Frontend. One level only. |
| `components` | yes | The parts of the system. |
| `relationships` | no | Connections between two components. |
| `items` | no | Assumptions, unknowns, and open questions. |
| `scenarios` | no | Step-by-step walkthroughs of a journey. |
| `responses` | no | Answers to the user's feedback. See [Responses](#responses). |

## IDs

An ID uses lowercase letters, digits, and single hyphens, for example `rule-check`, and has at most 64 characters.
Every ID is unique across the whole board, and not only within its list.
Keep IDs stable across revisions, so that the notes and the card positions of the user stay attached.

## Groups

A group has an `id`, a short `label`, and an optional `description`.
A component joins it when its `group` field holds that ID.

## Components

A component has an `id`, a short `label`, a `summary` of one or two sentences, and a `source`.
It can also have an `explanation`, a `group`, the lists `inputs` and `outputs`, and a `position`, a starting place (`x`, `y`).

## Relationships

A relationship has an `id` and connects two components: `from` and `to` are component IDs.
Its `label` says in a few words what passes along the connection, and it can have an `explanation`.
Its `kind` is one of these values:

| Kind | Use it when |
| --- | --- |
| `calls` | One part asks another to do something and waits for an answer. |
| `sends-data-to` | One part passes data to another. |
| `stores-in` | One part saves data in another. |
| `reads-from` | One part reads saved data from another. |
| `depends-on` | One part needs another to exist or to work. |
| `triggers` | One part starts something in another. |
| `unknown` | The connection exists, but its meaning is not clear. |

## Sources

Every component and relationship has a `source`, and its `kind` says where the claim comes from:

| Kind | Meaning |
| --- | --- |
| `agent-explanation` | An agent describes something as it understands it. |
| `agent-proposal` | An agent suggests a design that nobody decided yet. |
| `documented-intent` | A written plan or spec says this. Needs at least one reference. |
| `user-stated` | The user told the agent this. |

A source can list `references`, each with a `label` and an optional `path` and `note`.
Anatomy does not check that a path exists.
Version 1 has no source kind for facts derived from code or observed at runtime.

## Items

An item has an `id`, a `kind`, and a `text`.
The `kind` is `assumption`, `unknown`, or `question`.
An item with an `about` field belongs to that component or relationship, and one without it belongs to the whole board.

## Scenarios

A scenario has an `id`, a `title`, a list of `steps`, and an optional `summary`.
Each step has a `caption` and a `highlight` list of component and relationship IDs.
Playing a scenario runs nothing.

## Responses

The agent answers each item of the user's feedback in `responses`, which `apply` writes.
Boards without it stay valid.
[The responses block](authoring-guide.md#the-responses-block) has the fields, the statuses, an example, and what Anatomy does with an answered item.
**Dismiss** takes an item off the map together with its answer, and the user can restore under **Notes** any item that left.
[The feedback file](authoring-guide.md#9-the-feedback-file) has every item type.

## Text

The `explanation` fields accept a small Markdown subset: paragraphs, lists, bold, italics, and inline code.
Anatomy shows anything else, including HTML and links, as plain text.
A text field must not be empty or only spaces.

## What Anatomy validates

Anatomy rejects a file and keeps the current board open if:

1. The file is not JSON, is larger than 1,000,000 bytes, or is not an Anatomy board.
2. The schema version is not 1.
3. A field is missing or unknown, or has the wrong type or value.
4. A text, list, or number is outside its limits.
5. An ID is badly formed or is used twice.
6. A relationship, item, group membership, or scenario step points at something that does not exist.
7. A `documented-intent` source has no reference.

One unknown field is allowed: `lesson` on a part, from older boards.
Anatomy ignores it, and `validate` warns.

While a board is open, Anatomy also keeps it when a changed `board.json` has no higher `revision`.

Anatomy lists at most 25 problems and counts the rest.
Each problem names its location, for example `relationships[2].to`, and **Copy for your agent** copies the list.
The JSON Schema validates shapes and limits only, so Anatomy can reject a file that passes it.

## The board tool

Anatomy writes `.anatomy/anatomy.mjs` into the project when you click **Copy prompt** or **Send**, and when it opens a project that has a board.
It checks a board with the code of the app, needs Node.js 24 or later, and makes no network call.
In this repository, `npm run anatomy -- <command>` runs it from the source.
Run each command as `node .anatomy/anatomy.mjs <command>`:

| Command | What it does |
| --- | --- |
| `validate [file]` | Checks the board the way Anatomy does. |
| `fmt [file]` | Puts a valid board in schema order, indented with two spaces. |
| `id <label>` | Prints an ID made from the label that nothing on the board uses. |
| `apply [patch \| -]` | Edits the board with a [patch](#revise-a-board-with-a-patch). |
| `feedback` | Lists the open items of `.anatomy/feedback.json`. |
| `outline` | Lists groups, then parts, connections, and scenarios, one line each, and item IDs by kind. |
| `show <id...>` | Prints the full JSON of what you name, at most 20 IDs. |
| `stale` | Lists the parts that [cite changed files](#find-parts-that-cite-changed-files). |
| `topic [name]` | Prints a topic of the authoring guide, or lists the topics. |
| `schema` | Prints every field with its limit. |
| `help` | Shows the commands and options. |

| Option | Effect |
| --- | --- |
| `--json` | Prints one JSON object, except for `topic`, `schema`, and `help`. A listed board problem has a `code`, one of `ProblemCode` in `src/board/validate.ts`. |
| `--strict` | Makes warnings count as problems for `validate` and `fmt`. |
| `--board <file>` | Names the board for `apply`, `id`, `feedback`, `outline`, `show`, and `stale`. `feedback` reads the `feedback.json` next to it. |
| `--bump` | With `fmt`, raises `revision` by one. Use it after you edit the file by hand. |
| `--fix` | With `fmt`, [repairs IDs](#fix-ids). |
| `--dry-run` | With `fmt` or `apply`, prints what it would do and writes nothing. |
| `--base N`, `--cascade` | For `apply`. |

The board is `.anatomy/board.json` unless you name another.
The exit code is 0 for success.
It is 1 for a problem in the board, a refused patch, an unknown ID given to `show`, or a warning with `--strict`.
It is 2 for a file that cannot be read or written, or a wrong command.
The tool writes only the board, and `apply` also keeps the old one as `board.prev.json` next to it.
A valid board can still get warnings, which do not stop it from opening.
They cover, for example, a part with no connection, a connection with no explanation, and feedback with no answer.

## Fix IDs

`fmt --fix` repairs the IDs of parts and connections, removes `lesson` fields, and formats the board:

- A part or connection with no `id` gets one made from its name: `Fraud check` becomes `fraud-check`, and a connection from `api` to `fraud-check` becomes `api-to-fraud-check`.
  If the board already uses that ID, the new one gets a number: `payment-2`.
- An ID of the wrong form, such as `Fraud Check`, becomes `fraud-check`, in every reference to it too.

It writes the repairs even when other errors remain, and lists those, which can be more than before.
It raises `revision` only with `--bump`, and only when the board is valid.
It makes no repair that could mean two things, and says why next to the error.
It does not repair the ID of a group, item, or scenario, and reports each one that is wrong.

## Find parts that cite changed files

`stale` reads changed file paths from stdin and lists the parts whose references name one of them, or a folder that holds it.

```text
git diff --name-only --no-renames -z main | node .anatomy/anatomy.mjs stale
```

Use `--no-renames`, or git prints only the new name of a moved file, and the part that cites the old name is missed.
Use `-z`, or git puts quotes around names with unusual characters.
A path is relative to the root of the repository, such as `lib/api/order.ts` or `lib/api/`.
A reference may end with a line number (`:42`) or an anchor (`#L10`).
It checks the references of parts, not of connections.
It says nothing about the other parts, because a part can be out of date even when no file that it cites changed.

## Revise a board with a patch

`apply [patch.json | -]` reads a JSON array of operations from a file or from stdin, and `patch.json` next to the board when you name none.
A patch holds at most 500 operations and 1,000,000 bytes.

```json
[
  { "op": "test", "path": "/revision", "value": 3 },
  { "op": "replace", "path": "/components/payment/summary", "value": "Charges the card and retries twice.", "for": "note-a1b2c3d4e5f6" },
  { "op": "add", "path": "/relationships", "value": { "id": "api-to-queue", "from": "api", "to": "queue", "kind": "sends-data-to", "label": "charge jobs", "source": { "kind": "agent-explanation" } }, "for": "note-0p9o8i7u6y5t" },
  { "op": "remove", "path": "/relationships/api-to-payment" },
  { "op": "respond", "for": "note-a1b2c3d4e5f6", "status": "answered", "text": "It retries twice." },
  { "op": "respond", "for": "note-0p9o8i7u6y5t", "status": "adopted", "text": "The API now hands charges to the queue." }
]
```

### Paths

A path starts with `/` and names a field, such as `/title`.
In `groups`, `components`, `relationships`, `items`, and `scenarios`, it names an item by its ID: `/components/payment/summary`.
Every other list has no IDs (`inputs`, `outputs`, `scope.includes`, `steps`, `highlight`, `references`), so a patch edits it only as a whole, for example `/scenarios/checkout/steps`.
To name a wrong ID that holds `/` or `~`, write `~1` for `/` and `~0` for `~`.

### Operations

| `op` | Path | What it does |
| --- | --- | --- |
| `test` | any | Stops the patch unless the value there equals `value`. |
| `add` | a list such as `/components` | Appends `value`, an item with a new `id`, or puts it before the item that `before` names. |
| `add` | a field such as `/components/payment/explanation` | Sets the field. |
| `replace` | an item, a field, or a whole list | Replaces what is there. The new item keeps its `id`. |
| `remove` | an item or a field | Removes it. A whole list of items with IDs, such as `/components`, cannot be removed. |
| `respond` | none; it takes `for`, `status`, and `text` | Answers one feedback item. |

Operations run in order, each on the result of the one before.
`format`, `schemaVersion`, `id`, `revision`, and `responses` cannot be edited, and no `id` ever changes.

### Feedback

`for` on an edit names an item of `.anatomy/feedback.json`.
The parts and connections that the edit touches go into `changed` of the answer to that item.
Every `for` needs a `respond` for the same item, in the patch or from an earlier `apply` of the same feedback.
Answers to older feedback are dropped when new feedback is answered.

### The revision and the result

`apply` raises `revision` by exactly one, and prints the IDs it made.
An added item with no `id` gets one made from its `label`, `title`, or `text`, never one that was on the board before the patch.
A connection gets its ID from its ends, such as `cart-to-api`, and still needs its `label`.
`--base N`, or a `test` on `/revision`, with the revision you read, stops the patch when the board is at another revision.

The result must validate, so a patch can also repair a board that does not.
A patch that changes nothing is refused.
When a patch cannot be applied, nothing changes on disk, and the output lists each operation that cannot apply.
With `--json`, each patch error has a `code`, listed as `OpCode` in `src/cli/apply.ts`.
`apply` prints one line for each change (`+` added, `-` removed, `~` changed).
The text output counts the answers that `respond` writes in one line, and `--json` lists each of them.

### Removing a part

Removing a component, a relationship, or a group that something still refers to is an error (`dangling-reference`).
With `--cascade`, the tool also drops the relationships of a removed component, the items about a removed part, and the highlights that name it, and takes a removed group off its components.
