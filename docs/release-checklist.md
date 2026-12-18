# Release checklist

Tick every box before you tag a version.
The automated checks cover almost everything.
Some things need a person: the `anatomy` command in a real browser, a browser that CI does not run, the tab icon, and the zip on a computer that did not build it.

## The zip

- [ ] Build the folder of the zip: `npm run build && node scripts/package-release.ts`.
  It prints the folder, `release/anatomy-<version>`.
- [ ] In that folder, `node serve.mjs` prints an address.
  Open it in Chrome, and open each built-in example.
  The map shows, and the browser console has no error.
- [ ] In a project folder, `node <that folder>/launch.mjs` opens the project.
  Then `node <that folder>/launch.mjs stop` stops Anatomy.
- [ ] `README-run.txt` says what you just did.

## The command in a browser

`scripts/release/smoke.mjs` already installs the tarball into a temporary prefix, starts the command, hands over a folder, checks `anatomy status` and `anatomy stop`, and checks that no file appears in the project.
The release workflow runs it, so do not repeat those steps.
These steps need a browser or a second window, and they need Node.js 24 or later.

Set up the command first, with the tarball that `node scripts/package-release.ts` just made:

```sh
npm install -g --prefix /tmp/anatomy-prefix ./release/anatomy.tgz
export PATH=/tmp/anatomy-prefix/bin:$PATH
```

- [ ] In a project folder that has no board, run `anatomy`.
  The page says "<folder> has no board yet", and the folder holds no new file until you click **Copy prompt**.
- [ ] Run `anatomy` in two project folders.
  Each opens in its own tab, each tab keeps its own folder after a reload, and the address is `http://127.0.0.1:4173` in both.
- [ ] Open a project that 0.2.0 wrote, with `board.json`, `layer.json`, and `layer.backup.json`, and a browser that used 0.2.0 on `127.0.0.1:4173`.
  The notes are the same, the saved boards are in the list, and the remembered folder reopens.
  No file in the folder changes until you change something, and `layer.backup.json` is not written again.
- [ ] Run the move script for the bridge in Firefox.
  Every case says "kept".
- [ ] In a Chrome profile that opened a project with the folder picker of an earlier version, run `anatomy` in that project.
  Every note, mark, and card place is there.
- [ ] `anatomy stop` stops Anatomy.
- [ ] `npm run dev` still opens the app on port 5173, and it writes no app data folder.

## The tab icon

The icon has one color for every tab bar, so a person must check where the browser puts it.

- [ ] The tab icon reads in a normal and in a private window, in light and dark, in two browsers.

## The folder: a real project

The browser tests use a stand-in folder or a few browsers, so a person checks a real folder too.
Do this in Chrome, with the command that you set up above.
Then do steps 1 to 4 again in Edge if you have it.

Set up a scratch folder first:

```sh
mkdir /tmp/anatomy-check
cp e2e/fixtures/refund-approval.board.json /tmp/refund-board.json
```

- [ ] 1. In `/tmp/anatomy-check`, run `anatomy`.
  The page says "anatomy-check has no board yet."
- [ ] 2. Click **Copy prompt**.
  Look in `/tmp/anatomy-check/.anatomy`: it has `README.md`, `board.schema.json`, `anatomy.mjs`, and a `guide` folder, and nothing outside `.anatomy`.
- [ ] 3. Copy `/tmp/refund-board.json` to `/tmp/anatomy-check/.anatomy/board.json`.
  The map opens within a few seconds, with no click.
- [ ] 4. Reload the page.
  The folder opens again, with no click.
- [ ] 5. Select a part, type a note under **Add a note**, click **Add**, wait a second, and look in `.anatomy`.
  `layer.json` is there and holds the note.
- [ ] 6. Click **Send to agent**, then **Send**.
  `feedback.json` appears in `.anatomy`.
  The prompt is on the clipboard: paste it somewhere to check.
- [ ] 7. Run `node .anatomy/anatomy.mjs validate .anatomy/board.json` in the folder.
  It reports a valid board.
- [ ] 8. Run `anatomy --no-open`, open the address in Safari or Firefox, and do steps 4 to 6 again.
- [ ] 9. Brave has no CI runner.
  In Brave, check: a note is saved to `.anatomy/layer.json`, a new revision of the board opens, Send to agent writes `.anatomy/feedback.json`.
- [ ] 10. Run `anatomy stop`, add a note, and run `anatomy` again.
  The open page says that Anatomy stopped, and says that it is back within a few seconds.
  The note is in `.anatomy/layer.json`, with no reload.

Clean up with `anatomy stop` and `rm -rf /tmp/anatomy-check /tmp/refund-board.json /tmp/anatomy-prefix`.

## Tag

```sh
git switch main && git pull
git tag -a v<version> -m "Anatomy <version>"
git push origin v<version>
```

- [ ] The release workflow is green, and the release has the zip `anatomy-<version>.zip`, the tarballs, and the notes.
- [ ] Download that zip on another folder or computer, unzip it, run `node serve.mjs`, and open an example.
- [ ] Install the downloaded `anatomy.tgz` on that computer, and `anatomy --version` prints the version you tagged.
