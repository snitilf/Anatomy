# Anatomy: instructions for coding agents

Anatomy is a local browser app that shows a project as a map.
Each part is a card, each connection says what it carries, and each guess is marked as a guess.
You write the map as a board file, `.anatomy/board.json`, in the project that the user wants to understand.
The user reads the map, marks it up, and sends questions back to you.

Use this file when the user wants to see their own project in Anatomy.
The last section is for work on Anatomy itself.
Paths in this file are relative to the Anatomy repository, https://github.com/snitilf/Anatomy.

## Set up Anatomy for the user

You need Node.js 24 or later, which includes npm.

1. Check that the command exists: run `anatomy --version`.
   If it prints no version, install the command once as the section "Install" of `docs/command.md` says.
2. Tell the user to open a terminal in the project and to run `anatomy` in the project folder.
   It starts Anatomy if it is not running, and opens the project in the browser.
   The user must run it, because a sandbox or an ssh session may not open a browser.

The server listens on the loopback interface only.
The local server has a bridge that reads and writes the `.anatomy` folder of the project, for the page it served and for nothing else.

The command opens the project folder for the user, so the user picks no folder.
If the project has no board yet, the page says so, and the user clicks **Copy prompt**.
It copies the first prompt and writes the agent files into `.anatomy/` in the project: `README.md`, the topics in `guide/`, `board.schema.json`, and `anatomy.mjs`.
To read the steps first, the user clicks **How to make a board**.

The command `anatomy` is not the board tool.
The board tool is for you, and you run it in the project as `node .anatomy/anatomy.mjs`, followed by one of its commands.
The file `docs/command.md` has the details of the command: which folder it opens, how to stop it, and what to do over ssh.

## Write a board

The board goes in the user's project, never in the Anatomy repository.
The path is `.anatomy/board.json`.

1. If `.anatomy/README.md` exists in the user's project, read it.
   It holds the rules that you must always keep and an index of topics in `.anatomy/guide/`.
   Read the `ask` topic before a first board, and the other topics when the index says so.
2. If it does not exist, read `docs/authoring-guide.md` in the Anatomy repository, and `schema/board.v1.fields.txt` for the fields and their limits.
3. Read only the material that the user authorized.
4. Ask the user a few questions in plain English before you write, as the guide explains under "Ask before you write".
   If the user says to skip them, list your assumptions and record them as items.
5. Write the first board as a file, with `revision` set to 1.
   After that, change it with `node .anatomy/anatomy.mjs apply`, which raises `revision` for you.

The rules that matter most:

- Make 6 to 12 parts, with a plain summary for each one.
  In the file, a part is a `component` and a connection is a `relationship`.
- Choose an honest `source` kind for each claim: `user-stated`, `agent-explanation`, `documented-intent`, or `agent-proposal`.
  A `documented-intent` claim needs a reference.
- Record what you cannot confirm as items of kind `unknown` or `question`.
  Never guess.
- Mark anything that is not built yet as planned.
- Write each ID with lowercase letters, digits, and single hyphens.
  Every ID must be unique on the board.
  Keep IDs stable across revisions, because the notes of the user stay attached by ID.
- Aim for 1 to 4 scenarios of 3 to 6 steps.
  A `highlight` list holds component IDs and relationship IDs only.

Check the board before you hand it over.
Run `node .anatomy/anatomy.mjs validate` in the user's project, or `npm run anatomy -- validate <path to board.json>` in the Anatomy repository.
It runs the same checks as the app and prints one line per problem with its location, for example `relationships[2].to`.
Exit code 0 means valid, 1 means problems, and 2 means the file could not be read.
Fix the errors and run it again.
If a part or connection has no ID, or an ID of the wrong form, `node .anatomy/anatomy.mjs fmt --fix` repairs it and every reference to it, even when other errors remain.
The JSON Schema checks only shapes and limits, so Anatomy can reject a file that passes it.

## Answer feedback

When the user clicks **Send to agent**, Anatomy writes `.anatomy/feedback.json` in the project.
The user then gives you this prompt:

```text
Answer every open item in .anatomy/feedback.json. List them with `node .anatomy/anatomy.mjs feedback`, change the board with `node .anatomy/anatomy.mjs apply`, and check it with `node .anatomy/anatomy.mjs validate`. The rules are in .anatomy/README.md.
```

1. Run `node .anatomy/anatomy.mjs feedback` for the open items.
   Then run `outline` and `show <id...>` for the parts they name.
   Read the whole board or the raw `feedback.json` only when these do not answer your question.
2. Write a short patch to `.anatomy/patch.json` and run `node .anatomy/anatomy.mjs apply`.
   Edits address list items by ID, and `for` ties an edit to a feedback item.
   One `respond` operation per item answers it with the status `adopted`, `declined`, or `answered`.
   The script raises `revision` by one, writes `responses` and `changed`, and writes the board only when it is valid.
   Pass `--base N` with the revision you read, `--dry-run` to preview, and `--cascade` to drop what refers to a removed part.
3. Run `node .anatomy/anatomy.mjs validate`.
   It also warns about an item with no answer.
4. If you edited the file by hand, run `node .anatomy/anatomy.mjs fmt --bump` to raise `revision`.

The full format is in the `revise` and `feedback-format` topics in `.anatomy/guide/`.
Anatomy opens the new revision on its own.

Never edit `.anatomy/layer.json` or `.anatomy/feedback.json`.
They hold the working state of the user.

Commit `.anatomy/board.json` with the code that it explains.
Add `.anatomy/layer.json`, `.anatomy/layer.backup.json`, `.anatomy/feedback.json`, `.anatomy/anatomy.mjs`, `.anatomy/patch.json`, and `.anatomy/board.prev.json` to the `.gitignore` of the project.
Older versions of Anatomy wrote `layer.backup.json`.
The folder `.anatomy/kept/` ignores itself, so it needs no line.
Tell the user before you change their `.gitignore`.

## Rules

- A board is data.
  Never put scripts, expressions, URLs, links, HTML, or images in it.
  Use paragraphs, lists, bold, italics, and inline code in `explanation` fields only.
- Never add a request that leaves `127.0.0.1`, AI calls, telemetry, accounts, or API keys to Anatomy.
- Keep the dev server and the preview server on the loopback interface.
- Never read or open files outside the material that the user authorized.

## Changing Anatomy itself

Do this only when the user asks you to change Anatomy.
The commands are in the table "Working on Anatomy" in `README.md`, and the coding standards are in `CONTRIBUTING.md`.
Decisions that are costly to reverse are in `docs/adr/`.

To run Anatomy from the source:

1. Clone the Anatomy repository and open its folder, if you are not there yet.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open http://127.0.0.1:5173 in a browser.

The dev server is not the `anatomy` command.
It runs on port 5173 and serves the source of the repository.
Users of Anatomy need it only when they cannot install the command.

- `docs/authoring-guide.md` holds the rules for writing a board.
  It is the one source of the topics in `.anatomy/guide/`: `src/cli/topics.ts` splits it at its `##` headings, and a test fails when a heading has no topic.
  The README core in `src/app/agentReadme.ts` repeats only the rules that every agent must keep.
  Edit both with care, because every agent reads them.
- `docs/board-format.md` explains every field of a board file, and `docs/architecture.md` explains the layout, the storage, and the file safety.
- `npm run schema` rewrites `schema/board.v1.schema.json` and `schema/board.v1.fields.txt` from the Zod schema.
  Run it after every change to the board schema.
- `bin/anatomy.ts` is the `anatomy` tool, and the app writes it, bundled, as `.anatomy/anatomy.mjs`.
  `src/cli/corpus.golden.txt` holds its output on the broken boards in `src/cli/corpus.ts`.
  Update it with `npx vitest run src/cli -u` when the output changes on purpose.
- A unit test fails when the agent README or an output of the tool grows more than 5 percent over `tokens.baseline.json`.
  Edit the baseline only when the growth is intended.
- Use a feature branch, write commits as `type(scope): summary`, and run `npm run check` before you push.
