# Contributing to Anatomy

These are the rules a reviewer checks a change against.
Run `npm run check` before you push.
It runs the type check, the format check, lint, the unused code check, and the unit tests.
`npm install` also sets up a pre-commit hook that runs the type check, the format check on the staged files, lint, and the unit test next to each staged file.
CI runs every test on a pull request, on a tag, and on a push to main whose tree has no mark of a green run (see [ADR 0010](docs/adr/0010-a-tree-that-passed-is-not-tested-again-on-main.md)).
CI splits the browser tests by seconds, and `npm run shard-weights` prints the split.
Run it after a Playwright upgrade, and when one shard is much slower than the others, then put its line in `.github/workflows/ci.yml`.
The shard count is `shardTotal` there: change it with `shardIndex` and the line, and set `SHARDS` in `scripts/ci.test.ts`.
Set `SKIP_SIMPLE_GIT_HOOKS=1` to skip the hook for one commit.
Run `npm run format` to fix formatting ([oxfmt](https://oxc.rs/docs/guide/usage/formatter), configured in `.oxfmtrc.json`).
Markdown, JSON, HTML, and generated files are not formatted.
Run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so that `git blame` skips the commits that only reformat code.
Decisions that are costly to reverse are in [docs/adr](docs/adr/README.md).
Names for the concepts of the product are in [the glossary](docs/GLOSSARY.md).

## Types

- TypeScript runs in strict mode with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
  Do not weaken `tsconfig.app.json`.
- No `any` and no `@ts-ignore`.
  A `@ts-expect-error` belongs only in test setup, with the reason on the same line.
  Test fixtures that need loose JSON use `LooseJson` from `src/util/json.ts`.
- No `!` after a value in app code.
  Use `must(value)` from `src/util/must.ts`: it checks, and it names the problem when the value is missing.
  A test may use `!`.
- Cast only after the value is validated, or at a boundary that a schema already guards.
  Do not cast to quiet the compiler.
- Use `erasableSyntaxOnly` forms: no enums and no parameter properties.
- Lint runs with `--deny-warnings` and with types (`--type-aware`).
  Fix a warning, do not silence it.
  A disable comment ends with ` -- the reason`, and lint reports one that no longer disables anything.
  `scripts/ci.test.ts` fails when a disable comment has no reason, and when `.oxlintrc.json` drops `no-eval`, `no-new-func`, `no-explicit-any`, or `react/no-danger`.
- A promise is awaited, returned, or marked `void`.

## Data and validation

- Every boundary has a Zod schema: board files, layer files, feedback, patches, and stored data.
  Use `z.strictObject` so an unknown field is a problem.
  The one exception is the layer, which is read with tolerance on purpose ([ADR 0003](docs/adr/0003-schema-versioning.md)).
- Take types from the schema with `z.infer`.
  Do not write a second type by hand.
- After a change to the board schema, run `npm run schema` and commit `schema/`.
  CI fails when the generated files differ.
- A change to the board format needs a new `schemaVersion` or must keep every old file valid.
- Stored data is untrusted.
  Read a board through `parseBoard` and a layer through `readLayer`.
  Parse any other stored value as `unknown` and check it before use, never with a bare `JSON.parse` and a cast.

## Board files are data

- Never evaluate, import, fetch, or open anything that a board or patch holds ([ADR 0001](docs/adr/0001-board-file-is-data-never-evaluated.md)).
- Show board text only through the safe Markdown path in `src/text/markdown.tsx`.
  No `innerHTML`, no `dangerouslySetInnerHTML`.
- Never use a key from a file as a property name before you check it.

## The user layer

- The app never edits the board, and the agent never edits the layer ([ADR 0002](docs/adr/0002-two-layers-board-and-user-layer.md)).
- Change a layer only with the pure functions in `src/layer/edits.ts`.
  Build feedback only with `buildFeedback` in `src/feedback/build.ts`.
  Write the files through the workspace in `src/workspace/`, which writes only inside `.anatomy/`.
- Keep IDs stable ([ADR 0006](docs/adr/0006-stable-ids-and-patch-revisions.md)).

## Names and structure

- Use the names in the glossary in code, tests, and copy.
  Do not add a synonym.
- The board and the layer use `component` and `relationship`.
  React Flow's `node` and `edge` stay inside `src/canvas/` and `src/whiteboard/`.
  Everywhere else, say card, part, connection, or line.
- Put logic in pure functions with unit tests.
  Components read from app state and dispatch actions.
- Follow the dependency table in [docs/architecture.md](docs/architecture.md#modules).
  A lower module does not import from a higher one.

## Styles and UI

- Every color comes from `src/styles/tokens.css`.
  No literal color in a component or a style sheet.
  Use the type, spacing, radius, and shadow tokens before a literal size ([ADR 0007](docs/adr/0007-design-tokens-and-no-color-only-meaning.md)).
- Each color has one job, and each job has one value ([ADR 0014](docs/adr/0014-neutral-surfaces-and-one-value-per-job.md)).
  The jobs and the values are in [docs/design.md](docs/design.md).
- Never carry meaning by color alone.
  Add a shape, a glyph, a dash, or a word.
- Use the shared control classes in `src/app/buttons.module.css`, `rows.module.css`, and `Segmented.tsx`.
  Do not add a hand-written control style: `src/styles/controls.test.ts` counts them.
- Check a UI change in light and dark, at a wide and a middle width.
  Read the screenshots.
- Write every user-facing string plainly and shortly.
  Cut copy that restates a label or answers a worry nobody had.

## Tests

- Put a test beside the module as `name.test.ts`.
  Test through the public interface of the module, not through its private helpers.
- A test that needs a DOM is a `.test.tsx` file, or its path goes in `domTests` in `vite.config.ts`.
  A `.test.ts` file that fails with `window is not defined` needs this.
- Test behavior on many boards, not on one.
  Do not tune a rule to a single example.
- In browser tests, wait for a condition (`expect.poll`, `settleMap`, `quiet`).
  Do not add `waitForTimeout`: `scripts/ci.test.ts` caps them.
- Never raise a time limit or `FIXED_WAITS`, and never weaken `scripts/ci.test.ts`, to get a change through.
  Fix the slowness.
- A pull request must be green in 5 minutes.
- Update a golden file (`src/cli/corpus.golden.txt`) or `tokens.baseline.json` only when the change is meant.
  Say so in the pull request.

## Safety

- The app and the dev server listen on `127.0.0.1` only.
- No request leaves `127.0.0.1`: the page calls only the server that served it ([ADR 0005](docs/adr/0005-local-only-no-ai-no-network-no-telemetry.md), [ADR 0008](docs/adr/0008-a-loopback-bridge-opens-folders-without-the-picker.md)).
  No AI calls, no telemetry, no accounts, and no API keys.
- Do not read or write outside what the user opened.
- A new dependency needs a reason in the pull request.
  Pin an exact version.

## Documentation

- Write one sentence per line in Markdown.
- Use short, plain sentences and no em dash.
- Write a new ADR for a decision that is hard to reverse, surprising, and a real trade-off.
  Do not edit an old one: supersede it.
- `docs/authoring-guide.md` is the source of the guide topics that agents read.
  Change it with care, and keep `src/app/agentReadme.ts` in step.

## Commits and pull requests

- One feature branch per change, and one purpose per commit.
- Write commits as `type(scope): summary`, for example `fix(layer): keep a note when its part is renamed`.
- Do not commit to `main`.
  Open a pull request with the template, and merge only when every check is green.
- A pull request states what changed and the evidence.
  A screenshot is the best evidence, then test output, then measured numbers.
