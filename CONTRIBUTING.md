# Contributing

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
| `npm run shots` | Writes pictures of the main screens into the ignored `shots/` folder. `npm run shots -- --readme` remakes the picture in the README. |

The dev server and the preview server (`npm run preview`) listen on the loopback interface only.

## CI

CI runs the checks of `npm run check`, a production build, a schema freshness check, and the browser tests on each pull request.
A push to `main` runs CI only when no run has passed for the same tree (see [ADR 0010](docs/adr/0010-a-tree-that-passed-is-not-tested-again-on-main.md) and `.github/workflows/main.yml`).
`.github/workflows/platforms.yml` smoke tests the package on macOS and Windows after each push to `main`.

## Performance and stress

CI reports the frame-time gate but does not enforce it.
Before you merge a change that can slow the map, run `npx playwright test e2e/performance.spec.ts --workers=1`.
After a change to how the map moves or what a click does, run `STRESS=long npx playwright test e2e/stress.spec.ts --workers=1`, which mixes clicks, keys and drawing on every test board for about 40 minutes.

## Under the hood

- Layout: dagre computes the layers, and a custom orthogonal edge router draws the lines (`src/layout/autoLayout.ts`, `src/canvas/routing.ts`).
- Board format: a Zod schema (`src/board/schema.ts`).
  CI fails when the JSON Schema that is generated from it is out of date.
- No network: no request leaves `127.0.0.1` ([ADR 0005](docs/adr/0005-local-only-no-ai-no-network-no-telemetry.md)).
- State: your marks on a project go to its `.anatomy/layer.json`, and your marks on an example stay in the browser.

## Release

Follow [the release checklist](docs/release-checklist.md).
A tag `v<version>` that matches `version` in `package.json` starts the release workflow, which needs `docs/release-notes/<version>.md`.

## Third-party licenses

Anatomy is released under the [MIT License](LICENSE).
The icons are from [Phosphor](https://phosphoricons.com) (MIT), and the bundled Inter font is under the SIL Open Font License 1.1.
The build writes the license text of everything that the app ships into `dist/THIRD-PARTY-NOTICES.md`, which a release holds, and ends the board tool `anatomy.mjs` with those of the packages in it.
It takes from `scripts/licenses/` the text of a package that ships none, and fails when there is none.
