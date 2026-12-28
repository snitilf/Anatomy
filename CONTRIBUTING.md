# Contributing

## Working on Anatomy

| Command | What it does |
| --- | --- |
| `npm ci` | Installs the exact versions in `package-lock.json`. |
| `npm run dev` | Starts the dev server on `http://127.0.0.1:5173`. |
| `npm run build` | Type-checks and builds the static app into `dist/`. |
| `npm run build:site` | Type-checks and builds the website into `dist-site/`: the page of `site/`, and the same build of the app in `demo/`. `node scripts/serve-site.ts` serves it under `/Anatomy/`. |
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
| `npm run shots` | Writes pictures of the main screens into the ignored `shots/` folder. `npm run shots -- --readme` remakes the picture in the README, and `npm run shots -- --site` the pictures of the website. |

The dev server and the preview server (`npm run preview`) listen on the loopback interface only.

## Website

The page at https://snitilf.github.io/Anatomy/ is in `site/`, and the hosted copy of the app is under it in `demo/`.
It is a build of its own, which only `.github/workflows/pages.yml` publishes: nothing of it is in the app, the npm package, or the zip.
Its pictures in `site/pictures/` and the picture of a shared link, `site/public/og.png`, come from the real app through `npm run shots -- --site`.
Run it after a change to the look of the map, the start screen, or the notes, look at the pictures, and commit them.
A link into the app at the old address, such as `#overview`, goes on to `demo/` (`site/public/start.js`), so keep that list in step with what the app reads from its address.

## CI

CI runs the checks of `npm run check`, a production build, a schema freshness check, and the browser tests on each pull request.
A push to `main` runs CI only when no run has passed for the same tree (see [ADR 0010](docs/adr/0010-a-tree-that-passed-is-not-tested-again-on-main.md) and `.github/workflows/main.yml`).
`.github/workflows/platforms.yml` and `.github/workflows/pages.yml` run on each push to `main`.

## Performance and stress

CI reports the frame-time gate but does not enforce it.
Before you merge a change that can slow the map, run `npx playwright test e2e/performance.spec.ts --workers=1`.
After a change to how the map moves or what a click does, run `STRESS=long npx playwright test e2e/stress.spec.ts --workers=1`, which mixes clicks, keys and drawing on every test board for about 40 minutes.

## Under the hood

- Layout: dagre computes the layers, and a custom orthogonal edge router draws the lines (`src/layout/autoLayout.ts`, `src/canvas/routing.ts`).
- Board format: a Zod schema (`src/board/schema.ts`).
  CI fails when the JSON Schema that is generated from it is out of date.
- No network: no request leaves `127.0.0.1`.
  The built app ships a Content Security Policy with `connect-src 'none'`.
  Only the local server with the folder bridge lets the page call that same server, and nothing else.
- State: your marks on a project go to its `.anatomy/layer.json`, and your marks on an example stay in the browser.

## Stack

- UI: `react` and `react-dom`, `@xyflow/react` for the canvas of cards and connections, `zustand` for app state, `clsx` for class names.
- Controls: `@base-ui/react` for accessible menus, popovers, tabs, and tooltips, `cmdk` for the command menu and part pickers, `sonner` for short confirmations.
- Board and map: `zod` checks board files, `@dagrejs/dagre` lays out the cards, `perfect-freehand` smooths pen lines.
- Look: `@phosphor-icons/core` icons, copied into `src/icons`. `@fontsource-variable/inter` bundles Inter, so no font loads from the network; Apple devices use SF Pro.
- Build: `typescript` in strict mode, `vite` with `@vitejs/plugin-react`.
- Unit tests: `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `fake-indexeddb`, and `ajv` for the exported JSON Schema.
- Browser tests: `@playwright/test`, with `@axe-core/playwright` for accessibility.
- Code checks: `oxlint` lints, `oxfmt` formats, `knip` finds unused files, exports, and dependencies.

`package.json` holds the versions, and `.npmrc` pins each dependency to an exact one.

## Release

Follow [the release checklist](docs/release-checklist.md).
A tag `v<version>` that matches `version` in `package.json` starts the release workflow, which needs `docs/release-notes/<version>.md`.
It runs every check, then attaches `anatomy-<version>.tgz` (the npm package), `anatomy.tgz` (the same file), and `anatomy-<version>.zip` to the GitHub Release.
The zip holds the built app, the server, the command, and their instructions.
Publish the tarball on npm by hand.

## Third-party licenses

Anatomy is released under the [MIT License](LICENSE).
The production dependencies use the MIT, ISC, BSD-3-Clause, and 0BSD licenses.
The Inter font is under the SIL Open Font License 1.1.
The icons are from [Phosphor](https://phosphoricons.com), under the MIT license.
The build writes their license texts into `dist/THIRD-PARTY-NOTICES.md`, and a release holds that file.
