# Release checklist

Tick every box before you tag a version.
This list holds only what a person must check: real browsers, a real project folder, the tab icon, and the zip on another computer.
CI and the release workflow cover the rest, including `scripts/release/smoke.mjs`, which installs the tarball and runs `anatomy`, `anatomy status`, and `anatomy stop`.

## Version and release notes

Merge these changes into `main` before you tag.
The release workflow refuses a tag that is not `v` and the `version` in `package.json`, or that has no release notes.

- [ ] Run `npm version <version> --no-git-tag-version`, which changes `package.json` and `package-lock.json`.
- [ ] Put the same version in `scripts/release.test.ts`, which pins it.
- [ ] Write `docs/release-notes/<version>.md`, which the release shows as its notes.
  Follow the last one: a title, what Anatomy is, "Run it" with `npx @snitilf/anatomy` and `node serve.mjs`, "What is new", "From <last version>", and "Known limits".

## Build

```sh
npm run build && node scripts/package-release.ts
npm install -g --prefix /tmp/anatomy-prefix ./release/anatomy.tgz
export PATH=/tmp/anatomy-prefix/bin:$PATH
```

- [ ] `node serve.mjs` in the folder `release/anatomy-<version>` prints an address.
  Open it in Chrome, and open each built-in example.
  The map shows, and the browser console has no error.
  `README-run.txt` says what you just did.
  Then stop it with Ctrl+C.

## Older projects

- [ ] Open a project that 0.2.0 wrote, with `board.json`, `layer.json`, and `layer.backup.json`, in a browser that used 0.2.0 on `127.0.0.1:4173`.
  The notes are the same, and the boards that the browser saved are under **Kept in this browser** on the home page.
  `layer.json` is saved in the new format, `.anatomy/kept/` holds a copy of the old one, and `layer.backup.json` does not change.
- [ ] In a Chrome profile that opened a project with the folder picker of an earlier version, run `anatomy` in that project.
  Every note, mark, and card place is there.

## The folder: a real project

No browser test runs the installed `anatomy` command, so check it on a real folder.
Do these steps in Chrome, then steps 1 to 4 again in Edge if you have it.

```sh
mkdir /tmp/anatomy-check
cp e2e/fixtures/refund-approval.board.json /tmp/refund-board.json
```

- [ ] 1. In `/tmp/anatomy-check`, run `anatomy`.
  The page says "anatomy-check has no board yet.", and the folder gets no new file.
- [ ] 2. Click **Copy prompt**.
  `.anatomy` gets `README.md`, `board.schema.json`, `anatomy.mjs`, and `guide`, and nothing else is written.
- [ ] 3. Copy `/tmp/refund-board.json` to `.anatomy/board.json`.
  The map opens within a few seconds, with no click.
- [ ] 4. Reload the page.
  The folder opens again, with no click.
- [ ] 5. Select a part, type a note under **Add a note**, click **Add**, and wait a second.
  `.anatomy/layer.json` holds the note.
- [ ] 6. Click **Notes**, then **Send 1 to agent**.
  `feedback.json` appears, and the prompt is on the clipboard.
- [ ] 7. `node .anatomy/anatomy.mjs validate .anatomy/board.json` reports a valid board.
- [ ] 8. Run `anatomy --no-open`, open the address in Safari or Firefox, and do steps 4 to 6 again.
- [ ] 9. In Brave, which has no CI runner, check that a note is saved, that a new revision of the board opens, and that Send writes `feedback.json`.
- [ ] 10. Run `anatomy stop`, add a note, and run `anatomy` again.
  The open page says that Anatomy stopped, and within a few seconds that it is back.
  The note is in `layer.json`, with no reload.
- [ ] 11. Run `anatomy` in a second project folder.
  It opens in its own tab at the same address, `http://127.0.0.1:4173`, and each tab keeps its folder after a reload.
- [ ] 12. `npm run dev` serves the app on port 5173 and writes no app data folder.

Clean up with `anatomy stop` and `rm -rf /tmp/anatomy-check /tmp/refund-board.json /tmp/anatomy-prefix`.

## The tab icon

- [ ] The tab icon reads in a normal and a private window, on a light and a dark tab bar, in two browsers.

## Tag

```sh
git switch main && git pull
git tag -a v<version> -m "Anatomy <version>"
git push origin v<version>
```

- [ ] The release workflow is green, and the release has the zip `anatomy-<version>.zip`, the tarballs, and the notes.
- [ ] On another computer, unzip the zip, run `node serve.mjs`, and open an example.
  Install the downloaded `anatomy.tgz`: `anatomy --version` prints the tagged version.

## Website

The merge into `main` publishes the website through `.github/workflows/pages.yml`.

- [ ] Open https://snitilf.github.io/Anatomy/ and https://snitilf.github.io/Anatomy/demo/.
  Click **Copy** by the command on the first one, and paste: it is `npx @snitilf/anatomy`.

## npm

The release workflow does not publish on npm.
Publish the tarball of the release, so that npm holds the file that the workflow tested.

```sh
gh release download v<version> --repo snitilf/Anatomy --pattern anatomy-<version>.tgz --dir /tmp/anatomy-npm
npm publish /tmp/anatomy-npm/anatomy-<version>.tgz
```

- [ ] `npx @snitilf/anatomy@latest --version`, in a folder outside the repository, prints the version.
- [ ] The page https://www.npmjs.com/package/@snitilf/anatomy shows the README with its picture, and its links work.
