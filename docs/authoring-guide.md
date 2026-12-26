# Authoring an Anatomy board

This guide tells a coding agent how to write a valid Anatomy board file about a plan, feature, or project.
`node .anatomy/anatomy.mjs schema` prints every field with its limit, as `schema/board.v1.fields.txt` lists them.
The JSON Schema is `schema/board.v1.schema.json`, or `.anatomy/board.schema.json` in a project, and `docs/board-format.md` explains the fields for people.
A part is a `component` in the file, and a connection is a `relationship`.

## 1. What a board is for

A board turns a plan, feature, or project into 6 to 12 parts that a learner can explore.
Each part has a plain summary, and each connection says what passes between two parts.
Open questions show what is unknown, and scenarios show how a journey works.

## 2. Ask before you write

A board built on guesses teaches the wrong thing, so ask the user before you write, until you both understand the same thing.

### The decisions

Only the user can make a decision about the board.
Ask in this order, because a later one can depend on an earlier one:

1. Audience and goal. Who will read the board, and what must they understand afterwards? This settles `goal`.
2. Scope. What is in, what is out, and is it what is built, a plan, or both? This settles `scope.includes` and `scope.excludes`.
3. Material. Which files and notes can you read?
4. Depth. How many parts, from 6 to 12, and how much detail? This settles the components and the length of their summaries.
5. Groups. How do the parts sort, for example Frontend and Backend? This settles `groups`.
6. Journeys. Which ones deserve a walkthrough? This settles `scenarios`.
7. Unknowns. What is already uncertain or undecided? This settles the items of kind `unknown` and `question`.

### Rounds

A round is one message with every question that you can ask now, at most 5.
Number the questions Q1, Q2, and so on, each with a short title and one plain question about one idea.
The user can be a newcomer, so define each technical word, and give choices when they help.
On its own line, write your recommended answer, which starts with "Recommended:".
Word the question so that "yes" accepts it.
Wait for the answers, then send the next round.

An example round for a made-up shop that sells plants:

```text
Q1. Audience and goal
Is this board for a new developer who must learn how an order moves through the shop?
Recommended: Yes, a new developer, with the goal "understand how an order moves through the shop".

Q2. Built or planned
Does the board describe only what is built today?
Recommended: Yes, only what is built today. I will mark anything else as planned.

Q3. Material
Can I read only the folder `lib/orders` and the file `notes/shop.md`?
Recommended: Yes, only those two.
```

Never ask the user for a fact that the authorized material states: find it yourself, or with a helper agent if you have one.
Do not wait for a lookup to ask questions that do not depend on it.

### When to stop or skip

Stop when no question is left and the user says that the understanding is shared.
Record a decision that the user leaves open as an item of kind `question` or `unknown`, never as a silent assumption.
If the user says to skip the questions, or the request already settles every decision, do not ask them.
List your assumptions in your reply, and record each one as an item on the board.
When you answer `feedback.json`, ask only about the items that are unclear.

## 3. Before writing

Read only the material that the user authorized.
Do not search for or open other files, even if they seem related.
If an unknown can change the result, ask the user before you write.
Record what you cannot confirm as items of kind `unknown` or `question`, and do not guess.

## 4. Honesty rules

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
Keep each `label` at most 60 characters.
Keep each `summary` to one or two sentences, and use the schema for every other length.
In `explanation` fields, use only paragraphs, lists, bold, italics, and inline code.
Do not use links, HTML, or images anywhere in the board.

Write each ID with lowercase letters, digits, and single hyphens, for example `rule-check`.
Everything on the board shares one set of IDs, so no two things have the same one.
Keep IDs stable across revisions, so that the notes of the user stay attached.
`revision` counts the versions of the file, so increase it when the content changes.

Put each component in at most one group, for example Frontend or Infrastructure.
Groups have one level only, and each can have a short `description`.
Give every relationship one `kind`: `calls`, `sends-data-to`, `stores-in`, `reads-from`, `depends-on`, `triggers`, or `unknown`.

## 6. Scenarios

A scenario teaches one journey, and it does not run anything.
Write 1 to 4 scenarios of 3 to 6 steps, each with a clear title and, if you like, a one-sentence `summary`.
Give each step a one-sentence `caption` and a `highlight` list of component and relationship IDs only, never an item, a group, or a scenario.
If it helps the learner, show a failure path or an edge case, and label what is not built as planned.

## 7. Updating a board and answering feedback

A board lives at `.anatomy/board.json`, and Anatomy opens each new revision as soon as you write it.

- Change a board that exists with `node .anatomy/anatomy.mjs apply`.
  If you edit the file by hand, run `node .anatomy/anatomy.mjs fmt --bump` after, to raise `revision`.
- Keep the ID of everything that stays, because the notes of the user are attached by ID.
- If a connection moves to another part, change its `from` or `to` and keep its ID.
- Give new things new IDs, never the ID of something that you removed.
  `node .anatomy/anatomy.mjs id "Payment step"` prints a free one.

When the user sends feedback, Anatomy writes `.anatomy/feedback.json`, and the user asks you to answer it:

1. Run `node .anatomy/anatomy.mjs feedback`.
   It prints one line per open item: its `id`, its `type`, what it is about, and the text of the user.
   It leaves out the items that the user withdrew and the items that the board already answers, and says how many.
2. Run `node .anatomy/anatomy.mjs outline` for every part and connection with its ID, then `node .anatomy/anatomy.mjs show <id...>` for the ones that the items name.
   Read the whole board or the raw `feedback.json` only when these do not answer your question.
3. If an item is unclear, ask the user about that item only.
4. Make the changes and answer every item with `apply`.
   The topic `feedback-format` has the rules for the answers.
5. Run `node .anatomy/anatomy.mjs validate`, which also checks that every item has an answer.

Do not edit `.anatomy/layer.json` or `.anatomy/feedback.json`.

## 8. Revise with a patch

Once a board exists, write only the edits, to `.anatomy/patch.json`, and run `node .anatomy/anatomy.mjs apply`.
The script needs Node.js 24 or later.

A patch is a JSON array of `test`, `add`, `remove`, `replace`, and `respond` operations.
Paths name list items by ID: `/components/payment/summary`, `/relationships` to add one, `/relationships/api-to-queue` to remove one.
Lists without IDs (`inputs`, `steps`) are replaced whole, and `add` takes an optional `before` ID.
`for` ties an edit to a feedback item, and `respond` answers it: the script writes `responses` and `changed`.
The script raises `revision` by one, writes only a valid board, and keeps the old one as `.anatomy/board.prev.json`.
An added item may leave out its `id`: the script makes one from its `label`, `title`, or `text`, and prints it as `ops[0] ID: payment-step`.
A connection always gets its ID from its ends, such as `cart-to-api`, and still needs its `label`.
An item with nothing to make an ID from is refused.
To use an item later in the same patch, give it an `id` yourself.

```json
[
  { "op": "replace", "path": "/components/payment/summary", "value": "Charges the card and retries twice.", "for": "note-a1b2c3d4e5f6" },
  { "op": "respond", "for": "note-a1b2c3d4e5f6", "status": "answered", "text": "It retries twice." }
]
```

`--base N` (the revision you read) stops a stale patch, `--dry-run` writes nothing, and `--cascade` drops what refers to a removed part.
A first board has nothing to patch, so write it as a file, then run `validate`.
If a part or connection has no ID, or an ID of the wrong form, `node .anatomy/anatomy.mjs fmt --fix` repairs it and every reference to it, even when other errors remain.

To see which parts cite files that changed, pipe the changed paths to `stale`:

```text
git diff --name-only --no-renames -z main | node .anatomy/anatomy.mjs stale
```

It lists only the parts that cite those files, not connections, and says nothing about the others.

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

1. `format` is `anatomy-board`, `schemaVersion` is `1`, and `revision` is 1 or higher.
2. Every ID is lowercase and hyphenated, and no ID appears twice.
3. `from` and `to` name a component, `group` a group, and `about` and `highlight` a component or relationship.
4. A real board has 6 to 12 components.
5. Every component and relationship has a `source`, and every `documented-intent` has a reference.
6. No text field is empty or over its limit.
7. Everything that is not built is marked as planned.
8. The file parses as JSON and passes `schema/board.v1.schema.json`.
9. No text promises a guarantee that the material does not state.
10. If you answer feedback, `revision` is higher than before and every item has a response.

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
  "scope": {
    "includes": ["The path from the cart to the payment step"],
    "excludes": ["Refund handling, which is planned but not designed"]
  },
  "components": [
    {
      "id": "cart",
      "label": "Cart",
      "summary": "Holds the items the customer chose before checkout.",
      "source": { "kind": "user-stated" }
    },
    {
      "id": "payment-step",
      "label": "Payment step",
      "summary": "Sends the total to the payment provider after the customer confirms.",
      "source": { "kind": "agent-explanation" }
    }
  ],
  "relationships": [
    {
      "id": "cart-to-payment",
      "from": "cart",
      "to": "payment-step",
      "kind": "sends-data-to",
      "label": "cart total",
      "source": { "kind": "agent-explanation" }
    }
  ],
  "items": [
    {
      "id": "q-timeout",
      "kind": "question",
      "text": "What happens when the payment provider times out?",
      "about": "payment-step"
    }
  ],
  "scenarios": [
    {
      "id": "pay-once",
      "title": "Pay once",
      "steps": [
        { "caption": "The customer confirms the cart.", "highlight": ["cart"] },
        { "caption": "The payment step sends the total.", "highlight": ["cart-to-payment", "payment-step"] }
      ]
    }
  ]
}
```
