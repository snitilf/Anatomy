# Release checklist

Tick every box before you tag a version.
The automated checks cover almost everything.
Some things need a person: the real folder picker, the folder bridge in a browser that CI does not run, the tab icon, the zip on a computer that did not build it, and the `anatomy` command in a real terminal and browser.

## Gates

- [ ] The latest commit on `main` has a green `check` and a green `e2e` run on GitHub.
- [ ] `npm run check`, `npm run build`, and `npm run schema` pass, and `git diff --exit-code -- schema/` shows nothing.
- [ ] The browser suite passes: `npm run test:e2e`.
- [ ] The frame-time gate holds on a quiet machine: `npx playwright test e2e/performance.spec.ts --workers=1`.
- [ ] The journey and the folder bridge pass in WebKit and Firefox: `npm run test:browsers` (CI runs them too).
  Run `npx playwright install webkit firefox` once first.
- [ ] `version` in `package.json` is the version you are about to tag, and `docs/release-notes/<version>.md` exists and is true.

## The zip

- [ ] Build the folder of the zip: `npm run build && node scripts/package-release.ts`.
  It prints the folder, `release/anatomy-<version>`.
- [ ] In that folder, `node serve.mjs` prints an address.
  Open it in Chrome, and open each built-in example.
  The map shows, and the browser console has no error.
- [ ] `README-run.txt` says what you just did.
- [ ] `release/` also holds `anatomy-<version>.tgz` and `anatomy.tgz`, the same file under two names.

## The command and the tarball

Do this with the tarball that `node scripts/package-release.ts` just made.
It needs Node.js 24 or later.

- [ ] Install the tarball into a temporary prefix, so your own install stays as it is:

  ```sh
  npm install -g --prefix /tmp/anatomy-prefix ./release/anatomy.tgz
  export PATH=/tmp/anatomy-prefix/bin:$PATH
  anatomy --version
  ```

  It prints the version you are about to tag.
- [ ] In a project folder that has a board, run `anatomy`.
  The project opens in the browser with its map, and `anatomy status` says it runs.
- [ ] In a project folder that has no board, run `anatomy`.
  The page says "<folder> has no board yet", and the folder holds no new file until you click **Copy prompt**.
- [ ] Run `anatomy` in two project folders.
  Each opens in its own tab, each tab keeps its own folder after a reload, and the address is `http://127.0.0.1:4173` in both.
- [ ] Open a project that 0.2.0 wrote, with `board.json`, `layer.json`, and `layer.backup.json`, and a browser that used 0.2.0 on `127.0.0.1:4173`.
  The notes are the same, the saved boards are in the list, and the remembered folder reopens.
  No file in the folder changes until you change something, and `layer.backup.json` is not written again.
- [ ] Add a note in two windows on one folder, and then change the board file.
  Both notes are in `layer.json`, or the note that did not fit is in `.anatomy/kept/`.
- [ ] Run both move scripts, one for the bridge in Firefox and one for the picker in Chrome.
  Every case says "kept".
- [ ] `anatomy stop` stops the server.
  Remove the prefix with `rm -rf /tmp/anatomy-prefix`.
- [ ] `npm run dev` still opens the app on port 5173, and it writes no app data folder.

## The tab icon

The icon has one color for every tab bar, so a person must check where the browser puts it.

- [ ] The tab icon reads in a normal and in a private window, in light and dark, in two browsers.

## The folder: the real picker and the bridge

The browser tests use a stand-in folder, so only a person can check the native picker.
Steps 9 to 11 check the bridge in browsers that have no picker.
Do this in Chrome, against the page that `serve.mjs` serves.
Then do steps 1 to 4 again in Edge if you have it.

Set up a scratch folder first:

```sh
mkdir /tmp/anatomy-check
cp e2e/fixtures/refund-approval.board.json /tmp/refund-board.json
```

- [ ] 1. Click **Open folder**, and pick `/tmp/anatomy-check`.
  Chrome asks for access to the folder.
  Allow it.
  The page says "anatomy-check has no board yet."
- [ ] 2. Click **Copy prompt**.
  Look in `/tmp/anatomy-check/.anatomy`: it has `README.md`, `board.schema.json`, `anatomy.mjs`, and a `guide` folder, and nothing outside `.anatomy`.
- [ ] 3. Copy `/tmp/refund-board.json` to `/tmp/anatomy-check/.anatomy/board.json`.
  The map opens within a few seconds, with no click.
- [ ] 4. Reload the page.
  The folder opens again, or the page shows **Reopen anatomy-check**, and one click opens it.
- [ ] 5. Select a part, type a note under **Add a note**, click **Add**, wait a second, and look in `.anatomy`.
  `layer.json` is there and holds the note.
- [ ] 6. Click **Send to agent**, then **Send**.
  `feedback.json` appears in `.anatomy`.
  The prompt is on the clipboard: paste it somewhere to check.
- [ ] 7. Run `node .anatomy/anatomy.mjs validate .anatomy/board.json` in the folder.
  It reports a valid board.
- [ ] 8. Click **Open folder** again and cancel the picker.
  Nothing changes and there is no error.
- [ ] 9. Open the page in a browser with no folder picker (Safari, Firefox, or Brave with default settings).
  Click **Open folder**, paste the path of /tmp/anatomy-check, and do steps 2 to 7 again.
- [ ] 10. Brave has no CI runner.
  In Brave, check: Open folder by path, a note is saved to `.anatomy/layer.json`, a new revision of the board opens, Send to agent writes `.anatomy/feedback.json`.
- [ ] 11. Stop the server, add a note, and start the server again.
  The open page says that Anatomy stopped, and says that it is back within a few seconds.
  The note is in `.anatomy/layer.json`, with no reload.

Clean up with `rm -rf /tmp/anatomy-check /tmp/refund-board.json`.

## Tag

The tag and `version` in `package.json` must match, or the release workflow stops before it builds anything.
For a new version, run `npm version <patch|minor> --no-git-tag-version`, write `docs/release-notes/<version>.md`, and merge both to `main` first.

```sh
git switch main && git pull
git tag -a v<version> -m "Anatomy <version>"
git push origin v<version>
```

- [ ] The release workflow is green, and the release has the zip `anatomy-<version>.zip`, the tarball, and the notes.
- [ ] Download that zip on another folder or computer, unzip it, run `node serve.mjs`, and open an example.
- [ ] The release has `anatomy-<version>.tgz` and `anatomy.tgz` too.
  Install the downloaded tarball, and run `anatomy --version`.
