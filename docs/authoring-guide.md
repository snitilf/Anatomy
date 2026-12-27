# Authoring an Anatomy board

This guide tells a coding agent how to write a valid Anatomy board file about a plan, feature, or project.
The tool `.anatomy/anatomy.mjs` needs Node.js 24 or later.
`node .anatomy/anatomy.mjs schema` prints every field with its limit, as `schema/board.v1.fields.txt` lists them.
The JSON Schema is `schema/board.v1.schema.json`, or `.anatomy/board.schema.json` in a project, and `docs/board-format.md` explains the fields for people.
A part is a `component` in the file, and a connection is a `relationship`.

## 1. What a board is for

A board turns a plan, feature, or project into 6 to 12 parts that a learner can explore.
Each part has a plain summary, and each connection says what passes between two parts.
Open questions show what is unknown, and scenarios show how a journey works.

## 2. Ask before you write

Ask until you and the user agree, because a board built on guesses teaches the wrong thing.

### The decisions

Only the user decides these. Ask in this order, as later ones can depend on earlier ones:

1. Audience and goal: who reads the board, and what must they understand?
2. Scope: what is in and out, and is it built, planned, or both?
3. Material that you may read.
4. Depth: how many parts, and how much detail.
5. Groups, for example Frontend and Backend.
6. Journeys that deserve a walkthrough.
7. What is uncertain or undecided.

Ask every question that you can ask now in one message, at most 5, then wait for the answers.
Give each a number, a short title, one plain question about one idea, and on its own line your recommendation, which starts with "Recommended:" and which "yes" accepts:

```text
Q1. Audience and goal
Is this board for a new developer who must learn how an order moves?
Recommended: Yes, with the goal "understand how an order moves".
```

Define technical words for a newcomer; give choices that help.
Never ask for a fact that the material states: find it yourself or with a helper agent, and ask the rest meanwhile.
Stop when no question is left and the user says that the understanding is shared; a decision left open becomes a `question` or `unknown` item.

## 3. Write the first board

Write `.anatomy/board.json` as one file with `revision` 1, in compact form, one line for each part, connection, item, and scenario step:

```json
{ "id": "cart-to-api", "from": "cart", "to": "api", "kind": "calls", "label": "order", "explanation": "The cart hands over the order.", "source": { "kind": "agent-explanation" } }
```

Compact means fewer line breaks, never less text.
Run `validate`, and commit `board.json` with the code that it explains.
Tell the user before you change their `.gitignore`, and add `.anatomy/layer.json`, `.anatomy/layer.backup.json`, `.anatomy/feedback.json`, `.anatomy/anatomy.mjs`, `.anatomy/patch.json`, and `.anatomy/board.prev.json` to it.
The folder `.anatomy/kept/` ignores itself.

## 4. Honesty rules

Read only the material that the user authorized.
Do not search for or open other files, even if they seem related.
If an unknown can change the result, ask the user before you write.
Record what you cannot confirm as an item of kind `unknown` or `question`, and never fill a gap with a silent assumption.

For each claim, choose the source kind that matches how you know it:

- `user-stated`: the user told you this.
- `agent-explanation`: you understood this from material that you read.
- `documented-intent`: a written plan or spec says this. It needs at least one reference.
- `agent-proposal`: a design that nobody decided yet.

Anatomy shows a reference path as "cited, not checked".
If you only cited a file, do not write that the code does something.
If the meaning of a connection is unclear, use the relationship kind `unknown`.
Mark anything that is not built yet as planned, in `scope.excludes` or in the text.
If the whole board describes a plan, one statement in `scope` is enough.
Do not promise a guarantee that the material does not state, such as "never fails" or "is secure".

## 5. Writing rules

Write plain English with short, active sentences.
Keep the board's `title` to at most 6 words, and put the detail in `goal`.
Keep each `summary` to one or two sentences.
Put each component in at most one group; groups have one level.

## 6. Scenarios

A scenario teaches one journey, and it does not run anything.
Write 1 to 4 scenarios of 3 to 6 steps, each with a clear title and an optional one-sentence `summary`.
Give each step a one-sentence `caption` and a `highlight` list of component and relationship IDs only, never an item, a group, or a scenario.
If it helps the learner, show a failure path or an edge case.

## 7. Updating a board and answering feedback

A board lives at `.anatomy/board.json`, and Anatomy opens each new revision as soon as you write it.
If a connection moves to another part, change its `from` or `to` and keep its ID.
`node .anatomy/anatomy.mjs id "Payment step"` prints a free ID.

To answer feedback:

1. Run `node .anatomy/anatomy.mjs feedback` for the open items, one line each.
   Items that the user withdrew or that the board already answers are not listed, and need no answer.
   An item comes again if the user changed it or no answer arrived.
2. Run `node .anatomy/anatomy.mjs outline`, then `node .anatomy/anatomy.mjs show <id...>` for what the items name.
   Read the whole board or `feedback.json` only if these do not answer your question.
3. Ask the user only about an item that is unclear.
4. Answer every item with `apply`, then run `node .anatomy/anatomy.mjs validate`, which checks that each has an answer.

What an item points at:

- A note or question on a `group` is about that box of the map and what is in it.
  One on a walkthrough step is about that step, not the whole board.
  `missing` means the target left the board, and `was` shows that it changed after they wrote.
- A `drawing` (pen) or `shape` (circle): its note says what is meant about what it encloses and touches.
- An `arrow` with no note: its two ends are all that the user says.
  Read it as "`from` goes to `to`", and answer whether the board shows that, or change it.

## 8. Revise with a patch

Write only the edits, to `.anatomy/patch.json`, and run `node .anatomy/anatomy.mjs apply`.

A patch is a JSON array of `test`, `add`, `remove`, `replace`, and `respond` operations.
Paths name list items by ID: `/components/payment/summary`, `/relationships` to add one, `/relationships/api-to-queue` to remove one.
Lists without IDs (`inputs`, `steps`) are replaced whole, and `add` takes an optional `before` ID.
An added item may leave out its `id`: `apply` makes one from its `label`, `title`, or `text`, prints it, and refuses an item with none of these.
A connection always gets its ID from its ends, such as `cart-to-api`, and still needs its `label`.
To use a new item later in the same patch, give it an `id`.

```json
[
  { "op": "replace", "path": "/components/payment/summary", "value": "Charges the card and retries twice.", "for": "note-a1b2c3d4e5f6" },
  { "op": "respond", "for": "note-a1b2c3d4e5f6", "status": "answered", "text": "It retries twice." }
]
```

`respond` takes a `status`: `adopted` (the change is on the board now), `declined` (you did not make it, and `text` says why), or `answered` (a question or note, answered in `text`).
Its `text` has at most 600 characters.
Put `for` on each edit made for an item: `apply` lists what you changed in `changed`, and Anatomy removes the mark once an adopted change is there.
`apply` raises `revision`, writes only a valid board, and keeps the old one as `.anatomy/board.prev.json`.
`--base N` (the revision you read) stops a stale patch, `--dry-run` writes nothing, and `--cascade` drops what refers to a removed part.

To find parts that may be out of date, put your base branch in place of `main`:

```text
git diff --name-only --no-renames -z main | node .anatomy/anatomy.mjs stale
```

It lists only the parts that cite changed files, not connections, so a part that the list leaves out can still be out of date.

## 9. The feedback file

This is an example of `.anatomy/feedback.json`:

```json
{
  "format": "anatomy-feedback",
  "schemaVersion": 1,
  "id": "feedback-k2m9x0q4z7ab",
  "boardId": "checkout",
  "baseRevision": 3,
  "createdAt": "2026-11-14T10:02:00.000Z",
  "items": [
    {
      "id": "note-a1b2c3d4e5f6",
      "type": "question",
      "text": "What happens when the payment call times out?",
      "about": { "type": "component", "id": "payment", "label": "Payment" },
      "snapshot": { "type": "component", "label": "Payment", "summary": "Charges the card." }
    },
    {
      "id": "note-0p9o8i7u6y5t",
      "type": "note",
      "text": "Hand charges to the queue. Do not call the card service here.",
      "about": { "type": "relationship", "id": "api-to-payment", "label": "charges", "from": "api", "to": "payment" },
      "snapshot": { "type": "relationship", "label": "charges", "kind": "calls", "from": "api", "to": "payment" }
    }
  ],
  "withdrawn": []
}
```

Each item says what the user meant in board terms, never in pixels.
The user draws arrows, and lines with a pen, to point at things, and says the rest in the `note`.
The `type` of `about` is `group`, `component`, `relationship`, `step`, or `missing` (something no longer on the board).
A `group` is a box of the map, with its `id` and `label`, and a note about it is about the box and what is in it.
A `step` is one step of a walkthrough, with the walkthrough's `id` and title in `walkthrough`, the `step` counted from 1, its `caption`, and the `parts` it lights.
Answer such a note about that step, not the whole board.

| `type` | What the user did | Fields |
| --- | --- | --- |
| `note`, `question` | Wrote a note or asked a question about the board, a group, a part, a connection, or a walkthrough step. | `text`, `about`, `snapshot` (the target as the user saw it), and `status` when the target changed or left after they wrote it. |
| `drawing` | Drew with the pen. | `note`, what it `encloses`, what it `touches`. |
| `arrow` | Drew an arrow. With no `note`, the two ends are all that the user says: read it as "`from` goes to `to`", and answer whether the board shows that, or change it. | `note`, and `from` and `to`: a `component`, a `group`, a `relationship`, or `missing` (it left the board). An end on nothing has no field. |
| `shape` | Drew a circle, which is a `shape` with `shape` set to `ellipse`. | `note`, what it `encloses`, what it `touches`. |

`withdrawn` lists items that the user deleted after an earlier send.
Do not answer them.

### The responses block

Answer every open item by its `id`; `apply` writes this block of the board from your `respond` operations:

```json
"responses": {
  "respondsTo": "feedback-k2m9x0q4z7ab",
  "items": [
    { "feedbackId": "note-a1b2c3d4e5f6", "status": "answered", "text": "It retries three times, then shows an error.", "changed": [] },
    { "feedbackId": "note-0p9o8i7u6y5t", "status": "adopted", "text": "The API now hands charges to the queue.", "changed": ["api-to-payment"] }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `respondsTo` | The `id` of the feedback file. |
| `feedbackId` | The `id` of one item in it. |
| `status` | `adopted`: the change is on the board now. `declined`: you did not make it, and `text` says why. `answered`: a question or note, answered in `text`. |
| `text` | The answer, at most 600 characters. |
| `changed` | The IDs of the components and relationships you added or changed for this item. |

To adopt a note that asks for a change, such as "add a part here", make the change and list it in `changed`.
An item comes again when the user changed it, or when no answer to it arrived.
Anatomy shows each answer next to the mark, and removes the mark once you adopted it and the IDs in `changed` are on the board.

## 10. Checklist before you hand over the file

If `.anatomy/anatomy.mjs` exists, run `node .anatomy/anatomy.mjs validate`: it checks items 1 to 3, 5, 6, 8, and 10 for you.
`node .anatomy/anatomy.mjs fmt --fix` repairs a missing or wrong part or connection ID, and every reference to it, even when other errors remain.

1. `format` is `anatomy-board`, `schemaVersion` is `1`, and `revision` is 1 or higher.
2. Every ID is lowercase letters, digits, and single hyphens, for example `rule-check`, and no ID appears twice.
3. `from` and `to` name a component, `group` a group (one level, with an optional short `description`), and `about` and `highlight` a component or relationship.
4. A real board has 6 to 12 components.
5. Every component and relationship has a `source`, and every `documented-intent` has a reference.
6. No text field is empty or over its limit. Keep each `label` at most 60 characters.
7. Everything that is not built is marked as planned.
8. The file parses as JSON and passes `schema/board.v1.schema.json`.
9. No text promises a guarantee that the material does not state.
10. If you answer feedback, `revision` is higher than before and every item has a response.
11. Every relationship has one `kind`: `calls`, `sends-data-to`, `stores-in`, `reads-from`, `depends-on`, `triggers`, or `unknown`.
12. No field holds a script, URL, link, HTML, or image, and `explanation` fields use only paragraphs, lists, bold, italics, and inline code.
13. A change keeps the ID of everything that stays, because the notes of the user are attached by ID, and never reuses the ID of something removed.
    It raises `revision` by one: `apply` does that, and `node .anatomy/anatomy.mjs fmt --bump` after an edit by hand.
14. You did not edit `.anatomy/layer.json` or `.anatomy/feedback.json`, which hold the positions, notes, drawings, and arrows of the user.
15. You skipped the questions only if the user said so or the request settled every decision, and then your reply lists your assumptions, and each is an item.

## 11. Prompt to paste into your agent

In a project that Anatomy has opened, this is enough, because `.anatomy/` holds this guide:

```text
Read .anatomy/README.md, then write .anatomy/board.json that explains: <WHAT TO EXPLAIN>.
```

Elsewhere, **How to make a board** in Anatomy gives a longer prompt and the files to attach.

After the user sends feedback, Anatomy copies this prompt:

```text
Answer every open item in .anatomy/feedback.json. List them with `node .anatomy/anatomy.mjs feedback`, change the board with `node .anatomy/anatomy.mjs apply`, and check it with `node .anatomy/anatomy.mjs validate`. The rules are in .anatomy/README.md.
```

## 12. Minimal valid example

This board passes the schema with 2 components; a real board has 6 to 12.

```json
{
  "format": "anatomy-board",
  "schemaVersion": 1,
  "id": "example-checkout",
  "revision": 1,
  "title": "Example: checkout request",
  "goal": "Understand how a checkout request reaches the payment step.",
  "scope": { "includes": ["The path from the cart to the payment step"], "excludes": ["Refund handling, which is planned but not designed"] },
  "components": [
    { "id": "cart", "label": "Cart", "summary": "Holds the items the customer chose before checkout.", "source": { "kind": "user-stated" } },
    { "id": "payment-step", "label": "Payment step", "summary": "Sends the total to the payment provider after the customer confirms.", "source": { "kind": "agent-explanation" } }
  ],
  "relationships": [
    { "id": "cart-to-payment", "from": "cart", "to": "payment-step", "kind": "sends-data-to", "label": "cart total", "source": { "kind": "agent-explanation" } }
  ],
  "items": [
    { "id": "q-timeout", "kind": "question", "text": "What happens when the payment provider times out?", "about": "payment-step" }
  ],
  "scenarios": [
    { "id": "pay-once", "title": "Pay once", "steps": [
      { "caption": "The customer confirms the cart.", "highlight": ["cart"] },
      { "caption": "The payment step sends the total.", "highlight": ["cart-to-payment", "payment-step"] }
    ] }
  ]
}
```
