<div align="center">

# Anatomy

### Your coding agent knows your code. Now you can see what it knows.

[Try it](https://snitilf.github.io/Anatomy/) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Docs](#documentation)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/map-dark.png">
  <img src="docs/images/map-light.png" alt="A map of how Claude Code works, with the agent loop and the model lit by a walkthrough step and the rest of the parts dimmed." width="860">
</picture>

</div>

Anatomy is a local web app that shows an AI coding agent's explanation of a codebase as an interactive architecture diagram.

Your agent writes a board file, `.anatomy/board.json`.
Anatomy shows it as a map.
Every part is a card, every connection says what it carries, and every guess is marked as a guess.
You walk through the map, mark it up, and send your questions back to the agent.
The map gets better each round.

Anatomy runs on your machine, in your browser.
It has no accounts, no cloud, no telemetry, and no AI inside the app.
Your agent does the thinking, and Anatomy shows it.

## How it works

1. Install the command, as the section "Install" of [the command](docs/command.md) says, then open a terminal in your project folder and run `anatomy`.
   Your project opens in your browser.

   ```sh
   npm install -g ./release/anatomy.tgz
   ```

   That line is the last of the install steps, which build the tarball first.
   If the project has no board yet, the page says so, and **Copy prompt** in the next step starts one.
   The command writes nothing into your project.
   Over ssh, no browser opens: the command prints an address, and you forward the port first with `ssh -L 4173:127.0.0.1:4173 <this host>` on your own computer.
   Anatomy keeps its server files and safety copies of your notes in the app data folder, which [the command](docs/command.md#the-app-data-folder) names for your system.
2. If you do not use the command, click **Open folder** and pick your project, or paste its path when your browser has no folder picker.
3. Click **Copy prompt**.
   Anatomy writes these files into `.anatomy/` in your project:
   - `README.md`: a short page with the rules for your agent, and topics in `guide/` that it reads when it needs them.
   - `board.schema.json`: the JSON Schema of a board.
   - `anatomy.mjs`: a script that checks a board and revises it with a short patch (see [The anatomy tool](#the-anatomy-tool)).

   Each time you open a folder that has a board, Anatomy writes the files that are missing and refreshes the ones it wrote before.
   It leaves a file alone when you removed its first line, the Anatomy marker (for the schema, the `$comment` key).
4. Paste the prompt into your coding agent and finish the sentence:

   ```text
   Read .anatomy/README.md, then write .anatomy/board.json that explains: how a refund gets approved
   ```

   The map appears as soon as the agent writes the file.
5. Mark it up with notes, questions, your own links, and drawings.
   Click **Send to agent**, then give your agent the prompt it shows:

   ```text
   Answer every open item in .anatomy/feedback.json. List them with `node .anatomy/anatomy.mjs feedback`, change the board with `node .anatomy/anatomy.mjs apply`, and check it with `node .anatomy/anatomy.mjs validate`. The rules are in .anatomy/README.md.
   ```

   Until the agent writes back, the button reads **Waiting for the agent**.
   When a new revision arrives, a banner says what came, with a **Review** button.

Commit `.anatomy/board.json` with the code it explains.
Add the other `.anatomy` files to `.gitignore`, because they hold your working state or Anatomy writes them again:
```gitignore
.anatomy/layer.json
.anatomy/layer.backup.json
.anatomy/feedback.json
.anatomy/anatomy.mjs
.anatomy/patch.json
.anatomy/board.prev.json
```

Older versions of Anatomy wrote `layer.backup.json`.
The folder `.anatomy/kept/` ignores itself, so it needs no line.

To give your agent the same steps as a skill, copy the [`skills/anatomy`](skills/anatomy) folder into the skills folder of your agent.

If you have no agent at hand, open a built-in example: How the Claude Code harness works, Anatomy itself, or How a large language model like Opus 5.5 works.

## What you get

- A map that lays itself out from left to right, wrapping a long flow into rows like lines of text, with lines that route around the cards.
- A big board that folds into its groups when you zoom out, with one bundled line for each pair of groups.
- Walkthroughs that play a journey step by step, one highlight at a time.
- Honest sources: each claim says if the user said it, the agent read it, a plan states it, or the agent proposes it and nobody decided it yet.
- An Overview page that reads from top to bottom: the goal, what waits for you, where to start, then every part, connection, open question, note of yours, and the scope.
- A whiteboard on top: pen, shapes, arrows, text, sticky notes, and parts you propose.
- Undo and redo for your last 100 steps.
- A banner that names what a new revision brought, for example "Revision 2: 5 answers, 1 new part, 1 changed part."
- A tab title that counts the answers that wait while you are in another tab, and **J** and **K** to step through them in the **Review** tab while the map follows.
- **Save as SVG** in the command menu: a standalone vector file with every part, group, line, and mark you drew.
- Light and dark themes, a command menu on <kbd>⌘</kbd> <kbd>K</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd>, and full keyboard control.

Anatomy is made for computers, not for phones.

A board file is data, never code.
Anatomy never runs a script, opens a URL, or renders HTML from a board file.

## Quick start

You need Node.js 24 or later, which includes npm.

1. Clone the repository and install the packages:

   ```sh
   git clone https://github.com/snitilf/Anatomy.git
   cd Anatomy
   npm install
   ```

2. Start the app:

   ```sh
   npm run dev
   ```

3. Open http://127.0.0.1:5173.

Anatomy opens your project folder in any browser when it runs on your computer.
Where the browser has a folder picker, Anatomy uses it.
Elsewhere you paste the path of the folder, and the local server reads and writes its `.anatomy` folder.

To try Anatomy without installing anything, open the [hosted copy](https://snitilf.github.io/Anatomy/).
It is the same app, but it has no local server: in a browser with no folder picker it opens a single board file.
The page loads only its own files, and your work stays in your browser or in your folder.
See [the hosted copy](docs/architecture.md#the-hosted-copy) for what it does.
In Chrome or Edge, use the install button in the address bar to open the hosted copy in a window of its own.

## The anatomy tool

`.anatomy/anatomy.mjs` is a command line tool for your agent.
It is not the `anatomy` command, which starts the app.
It needs Node.js 24 or later and nothing else.
In this repository, run the same tool from the source with `npm run anatomy -- <command>`.
Run `node .anatomy/anatomy.mjs help` to see every command and option.

| Command | What it does |
| --- | --- |
| `validate [file]` | Checks a board the way the app does, and prints one line per problem. |
| `fmt [file]` | Puts the keys of a valid board in schema order. `--fix` repairs missing or malformed part and connection IDs. `--bump` raises `revision` after a hand edit. |
| `apply [patch]` | Edits the board with a short list of operations, raises `revision`, and writes only a valid board. |
| `id <label>` | Prints an ID made from a label that nothing on the board uses. |
| `feedback` | Lists the open items of `.anatomy/feedback.json`. |
| `outline` | Lists every part, connection, item, and scenario, one line each. |
| `show <id...>` | Prints the full JSON of the IDs you name. |
| `stale` | Reads changed file paths from stdin and lists the parts that cite them. |
| `topic [name]` | Prints a topic of the authoring guide. |
| `schema` | Prints every field of a board with its limits. |

[Board format](docs/board-format.md#check-a-board-outside-the-app) has the details.

## Under the hood

- Layout: dagre computes the layers, and a custom orthogonal edge router draws the lines (`src/layout/autoLayout.ts`, `src/canvas/routing.ts`).
- Board format: the board is a Zod schema (`src/board/schema.ts`).
  CI fails when the checked-in JSON Schema, generated from it, is out of date.
- No network: no request leaves `127.0.0.1`.
  The built app and the hosted copy ship a Content Security Policy with `connect-src 'none'`, so the page can load only its own files.
  Only a local server with the folder bridge lets the page call that same server, and nothing else.
- State: your marks go to IndexedDB, or to `.anatomy/layer.json` when a folder is open.

## Documentation

- [Board format](docs/board-format.md): every field of a board file, and every check Anatomy runs on it.
- [Authoring guide](docs/authoring-guide.md): the rules your agent follows when it writes a board.
- [Architecture](docs/architecture.md): how the app lays out the map, stores your work, and keeps your files safe.
- [Design](docs/design.md): the color system, the job of each color, and the steps of every scale.
- [Decision records](docs/adr/README.md): the decisions that are costly to reverse, and why they were made.
- [Contributing](CONTRIBUTING.md): the coding standards that a reviewer checks.
- [Glossary](docs/GLOSSARY.md): the one word for each thing in Anatomy, and the words to avoid.

## Working on Anatomy

| Command | What it does |
| --- | --- |
| `npm ci` | Installs the exact versions in `package-lock.json`. |
| `npm run dev` | Starts the dev server on `http://127.0.0.1:5173`. |
| `npm run build` | Type-checks and builds the static app into `dist/`. |
| `npm run check` | Runs type-check, format check, lint, the unused code check, and unit tests. |
| `npm run unused` | Lists files, exports, and dependencies that nothing uses (knip, set up in `knip.json`). |
| `npm run format` | Formats the code with oxfmt. |
| `npm run test:e2e` | Builds the app in the `e2e` mode and runs the browser tests with Google Chrome. |
| `npm run test:browsers` | Runs the journey and the folder bridge tests in WebKit and Firefox. Run `npx playwright install webkit firefox` once first. |
| `npm run schema` | Writes `schema/board.v1.schema.json` and `schema/board.v1.fields.txt` from the Zod schema. Run it after a schema change. |
| `npm run outlines` | Writes the start screen previews, `src/app/exampleOutlines.generated.ts`, from `src/examples/*.board.json`. |
| `npm run tokens` | Prints the size of the agent README, each guide topic, each example board, and each output of the `anatomy` tool. |
| `npm run agent-files -- <folder>` | Writes the agent files into `<folder>/.anatomy/`, the way **Copy prompt** does. |
| `npm run eval` | Prints the evaluation tasks in `eval/` and scores a board file against them. |
| `npm run shots` | Writes pictures of the main screens, in light and dark, into the ignored `shots/` folder. Run it by hand after a visual change. |
| `npm run readme-images` | Retakes the two pictures at the top of this file with Chrome. |

The dev server and the preview server (`npm run preview`) listen on the loopback interface only.

Each pull request and each push to `main` runs type checks, lint, the unused code check, unit tests, a production build, a schema freshness check, Chrome end-to-end tests, and the folder tests in WebKit and Firefox.
CI reports the frame-time gate but does not enforce it.
Before you merge, run it locally: `npx playwright test e2e/performance.spec.ts --workers=1`.

To cut a release, follow [the release checklist](docs/release-checklist.md).
A tag that starts with `v` and matches `version` in `package.json` starts the release workflow.
The workflow runs every gate.
The workflow builds a tarball, `anatomy-<version>.tgz`, for `npm install -g`, and attaches it and a zip to the GitHub Release.
The zip holds the same folder: the built app, the server files to run it with `node serve.mjs`, `launch.mjs` for the command, and `README-run.txt`.

<details>
<summary>Stack</summary>

`.npmrc` sets `save-exact=true`, so every dependency is pinned to an exact version.

| Package | Version | Purpose |
| --- | --- | --- |
| `react`, `react-dom` | 19.3.1 | UI |
| `@xyflow/react` | 12.12.1 | Canvas for cards and connections (React Flow, MIT core) |
| `zod` | 4.6.7 | Runtime validation of board files |
| `zustand` | 5.1.0 | App state store |
| `@base-ui/react` | 1.9.0 | Accessible menus, popovers, tabs, and tooltips |
| `cmdk` | 1.1.1 | The command menu and the searchable part pickers |
| `sonner` | 2.0.8 | Short confirmations |
| `clsx` | 2.1.1 | Conditional class names |
| `lucide-react` | 1.82.0 | Icons |
| `@dagrejs/dagre` | 3.1.3 | Layered layout of the cards |
| `perfect-freehand` | 1.2.3 | Smooth outlines for pen lines on the whiteboard |
| `@fontsource-variable/inter` | 5.3.0 | Inter, bundled with the app so no font loads from the network; Apple devices use SF Pro, their system font |
| `typescript` | 7.0.2 | Type checking, strict mode |
| `vite` | 8.4.0 | Dev server and build |
| `@vitejs/plugin-react` | 6.3.0 | React support for Vite |
| `vitest` | 5.1.2 | Unit tests |
| `jsdom` | 31.0.1 | Browser environment for tests |
| `@testing-library/react` | 16.3.3 | Component tests |
| `@testing-library/jest-dom` | 8.0.0 | DOM assertions for tests |
| `oxlint` | 1.95.0 | Linting |
| `oxfmt` | 0.81.0 | Formatting |
| `knip` | 6.48.0 | Finds unused files, exports, and dependencies |
| `ajv` | 8.20.0 | Tests the exported JSON Schema with an independent validator |
| `fake-indexeddb` | 6.2.8 | IndexedDB in unit tests |
| `@playwright/test` | 1.65.1 | Browser tests |
| `@axe-core/playwright` | 4.14.1 | Accessibility checks in the browser tests |

</details>

## License

Anatomy is released under the [MIT License](LICENSE).

The approval-gate lesson uses the Anatomy kit by wheresryan22 (MIT).
Its license and source commit are in `src/lessons/kit/`.

The production dependencies use the MIT, ISC, BSD-3-Clause, and 0BSD licenses.
The Inter font is under the SIL Open Font License 1.1.
