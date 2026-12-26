<div align="center">

# Anatomy

### Your coding agent knows your code. Now you can see what it knows.

[Live demo](https://snitilf.github.io/Anatomy/) · [Quick start](#quick-start) · [Docs](#documentation)

</div>

Requires Node 24+. Run this in your project folder:

```sh
npx @snitilf/anatomy
```

<div align="center">

<img src="docs/images/anatomy-demo.avif" alt="Anatomy maps how Claude Code works, shows where a part's claim comes from, and takes a question that the agent answers in the next revision." width="880">

</div>

Anatomy is a local web app that shows an AI coding agent's explanation of a codebase as an interactive architecture diagram.
It runs on your machine, in your browser.
It has no accounts, no cloud, no telemetry, and no AI inside.
Your agent does the thinking, and Anatomy shows it.

## How it works

Your agent writes a board file, `.anatomy/board.json`, and Anatomy draws it as a map.
Each part is a card, each connection says what it carries, and each guess is marked as a guess.
You mark up the map and send your questions back.
The agent answers with a patch, and the map gets better each round.

What you get:

- A map that lays itself out from left to right, with lines that route around the cards.
  A big board folds into its groups when you zoom out.
- Walkthroughs that play a flow step by step.
- Honest sources: each claim says if you said it, the agent read it in the code, a plan states it, or the agent only proposes it.
- An Overview page in words: the goal, what waits for you, what the project is made of, and every walkthrough, open question, and file it names.
- A pen and an arrow to point at things on the map, and notes and questions on any part.
- Your notes stay apart from what the agent wrote, and a banner says what each new revision changed.
- Undo for your last 100 steps, a command menu on <kbd>⌘</kbd> <kbd>K</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd>, and full keyboard control.

A board file is data and never code: Anatomy never runs a script, opens a URL, or renders HTML from it.

## Quick start

1. Open a terminal in your project folder and run the command:

   ```sh
   npx @snitilf/anatomy
   ```

   Your project opens in your browser.
   Over ssh, the command prints an address instead.
   Forward the port on your own computer first: `ssh -L 4173:127.0.0.1:4173 <this host>`.
2. Click **Copy prompt**, paste it into your coding agent, and finish the sentence:

   ```text
   Read .anatomy/README.md, then write .anatomy/board.json that explains: how a refund gets approved
   ```

   The button also writes the files for your agent into `.anatomy/`: the rules in `README.md` and `guide/`, `board.schema.json`, and the `anatomy.mjs` tool.
   The map appears as soon as the agent writes the board.
3. Mark up the map with notes and questions.
   Click **Notes**, then **Send** at the foot, and paste the prompt that it copies into your agent:

   ```text
   Answer every open item in .anatomy/feedback.json. List them with `node .anatomy/anatomy.mjs feedback`, change the board with `node .anatomy/anatomy.mjs apply`, and check it with `node .anatomy/anatomy.mjs validate`. The rules are in .anatomy/README.md.
   ```

Commit `.anatomy/board.json` with the code that it explains.
Add the other files to `.gitignore`, because they hold your working state or Anatomy writes them again:
```gitignore
.anatomy/layer.json
.anatomy/layer.backup.json
.anatomy/feedback.json
.anatomy/anatomy.mjs
.anatomy/patch.json
.anatomy/board.prev.json
```

Only older versions of Anatomy wrote `layer.backup.json`.
The folder `.anatomy/kept/` ignores itself, so it needs no line.

[The command](docs/command.md) explains which folder it opens, how to stop it, how to install it as `anatomy`, and where it keeps its files.
To give your agent the steps as a skill, copy the [`skills/anatomy`](skills/anatomy) folder into the skills folder of your agent.
With no agent at hand, open one of the built-in examples on the home page.

The [live demo](https://snitilf.github.io/Anatomy/) is the same app without the local server, so it shows the built-in examples and cannot open your project.

## Known limits

- Anatomy does not read your code: a new project has no map until your agent has written one.
- A map holds up to 60 parts and 200 connections.
- It is for desktop browsers, and Windows support is best effort.
- The local server uses port 4173 and stops after 5 minutes without an open tab.
  Run the command again, and the page goes on.

## The anatomy tool

`.anatomy/anatomy.mjs` is the command line tool for your agent, and not the `anatomy` command.
It needs only Node.js 24 or later.
In this repository, run it from the source with `npm run anatomy -- <command>`.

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

`node .anatomy/anatomy.mjs help` lists every option.

## Under the hood

- Layout: dagre computes the layers, and a custom orthogonal edge router draws the lines (`src/layout/autoLayout.ts`, `src/canvas/routing.ts`).
- Board format: a Zod schema (`src/board/schema.ts`).
  CI fails when the JSON Schema that is generated from it is out of date.
- No network: no request leaves `127.0.0.1`.
  The built app ships a Content Security Policy with `connect-src 'none'`.
  Only the local server with the folder bridge lets the page call that same server, and nothing else.
- State: your marks on a project go to its `.anatomy/layer.json`, and your marks on an example stay in the browser.

## Documentation

- [The command](docs/command.md): use it, install it, and stop it.
- [Board format](docs/board-format.md): every field of a board file, and every check Anatomy runs on it.
- [Authoring guide](docs/authoring-guide.md): the rules your agent follows when it writes a board.
- [Decision records](docs/adr/README.md): the decisions that are costly to reverse, and why.

## Working on Anatomy

| Command | What it does |
| --- | --- |
| `npm ci` | Installs the exact versions in `package-lock.json`. |
| `npm run dev` | Starts the dev server on `http://127.0.0.1:5173`. |
| `npm run build` | Type-checks and builds the static app into `dist/`. |
| `npm run check` | Runs type-check, format check, lint, the unused code check, and unit tests. |
| `npm run unused` | Lists files, exports, and dependencies that nothing uses, and exports of the product that only tests use (knip, set up in `knip.json` and `knip.production.json`). |
| `npm run format` | Formats the code with oxfmt. |
| `npm run test:e2e` | Builds the app in the `e2e` mode and runs the browser tests with Google Chrome, one browser at a time; `-- --workers=N` runs more. |
| `npm run test:browsers` | Runs the journey and the folder bridge tests in WebKit and Firefox. Run `npx playwright install webkit firefox` once first. |
| `npm run schema` | Writes `schema/board.v1.schema.json` and `schema/board.v1.fields.txt` from the Zod schema. Run it after a schema change. |
| `npm run outlines` | Writes the start screen previews, `src/app/exampleOutlines.generated.ts`, from `src/examples/*.board.json`. |
| `npm run icons` | Writes the icon paths, `src/icons/paths.generated.ts`, for the icons that `src/icons/icons.tsx` draws. |
| `npm run tokens` | Prints the size of the agent README, each guide topic, each example board, and each output of the `anatomy` tool. |
| `npm run agent-files -- <folder>` | Writes the agent files into `<folder>/.anatomy/`, the way **Copy prompt** does. |
| `npm run eval` | Prints the evaluation tasks in `eval/` and scores a board file against them. |
| `npm run shots` | Writes pictures of the main screens into the ignored `shots/` folder. |

The dev server and the preview server (`npm run preview`) listen on the loopback interface only.

CI runs `npm run check`, a production build, a schema freshness check, and the browser tests on each pull request and each push to `main`.
It reports the frame-time gate but does not enforce it.
Before you merge a change that can slow the map, run `npx playwright test e2e/performance.spec.ts --workers=1`.
After a change to how the map moves or what a click does, run `STRESS=long npx playwright test e2e/stress.spec.ts --workers=1`, which mixes clicks, keys and drawing on every test board for about 40 minutes.

To cut a release, follow [the release checklist](docs/release-checklist.md).
A tag `v<version>` that matches `version` in `package.json` starts the release workflow.
It runs every check, then attaches `anatomy-<version>.tgz` (the npm package) and a zip to the GitHub Release.
The tarball is then published on npm by hand.
The zip holds the built app, `serve.mjs` to run it with Node, `launch.mjs` for the command, and `README-run.txt`.

<details>
<summary>Stack</summary>

`.npmrc` sets `save-exact=true`, so every dependency is pinned to an exact version.

| Package | Version | Purpose |
| --- | --- | --- |
| `react`, `react-dom` | 19.3.1 | UI |
| `@xyflow/react` | 13.1.0 | Canvas for cards and connections (React Flow, MIT core) |
| `zod` | 4.6.7 | Runtime validation of board files |
| `zustand` | 5.1.0 | App state store |
| `@base-ui/react` | 1.10.0 | Accessible menus, popovers, tabs, and tooltips |
| `cmdk` | 1.1.1 | The command menu and the searchable part pickers |
| `sonner` | 2.0.8 | Short confirmations |
| `clsx` | 2.1.1 | Conditional class names |
| `@phosphor-icons/core` | 2.1.1 | Icons: the paths the app draws, copied into `src/icons` |
| `@dagrejs/dagre` | 3.1.3 | Layered layout of the cards |
| `perfect-freehand` | 1.2.3 | Smooth outlines for pen lines on the whiteboard |
| `@fontsource-variable/inter` | 5.3.2 | Inter, bundled with the app so no font loads from the network; Apple devices use SF Pro, their system font |
| `typescript` | 7.1.2 | Type checking, strict mode |
| `vite` | 8.4.4 | Dev server and build |
| `@vitejs/plugin-react` | 6.3.1 | React support for Vite |
| `vitest` | 5.1.2 | Unit tests |
| `jsdom` | 31.3.0 | Browser environment for tests |
| `@testing-library/react` | 16.3.3 | Component tests |
| `@testing-library/jest-dom` | 8.0.0 | DOM assertions for tests |
| `oxlint` | 1.98.0 | Linting |
| `oxfmt` | 0.83.0 | Formatting |
| `knip` | 6.56.2 | Finds unused files, exports, and dependencies |
| `ajv` | 8.20.0 | Tests the exported JSON Schema with an independent validator |
| `fake-indexeddb` | 6.2.9 | IndexedDB in unit tests |
| `@playwright/test` | 1.66.1 | Browser tests |
| `@axe-core/playwright` | 4.14.1 | Accessibility checks in the browser tests |

</details>

## License

Anatomy is released under the [MIT License](LICENSE).

The production dependencies use the MIT, ISC, BSD-3-Clause, and 0BSD licenses.
The Inter font is under the SIL Open Font License 1.1.
The icons are from [Phosphor](https://phosphoricons.com), under the MIT license.
The build writes their license texts into `dist/THIRD-PARTY-NOTICES.md`, and a release holds that file.
