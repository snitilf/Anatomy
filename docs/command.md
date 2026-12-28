# The anatomy command

The command opens your project in Anatomy.
It is the only way to open a project.
It needs Node.js 24 or later.

## Run it with no install

```sh
cd my-project
npx @snitilf/anatomy
```

`npx` downloads the command the first time and keeps it in the cache of npm.
It looks for a newer version each time.
Write the whole name, because the package `anatomy` on npm is another project.

## Install

To have the shorter command `anatomy`, install it once:

```sh
npm install -g @snitilf/anatomy
```

To remove it, run `npm uninstall -g @snitilf/anatomy`.

To install it from a clone of the repository, build the tarball first:

```sh
npm ci
npm run build
node scripts/package-release.ts
npm install -g ./release/anatomy.tgz
```

## Use

With no install, write `npx @snitilf/anatomy` in place of `anatomy`, for example `npx @snitilf/anatomy stop`.

- `anatomy` opens the project in your browser and gives the terminal back.
- `anatomy status` says if Anatomy is running, and where its files are.
- `anatomy stop` stops Anatomy, and `anatomy kill` does the same.
- `anatomy --here` opens the current folder, and not a project folder above it.
- `anatomy --no-open` prints the address and opens no browser.
- `anatomy --version` prints the version, and `anatomy --help` the commands.

The command takes no folder: go to the folder first.
The board tool is another program, for your agent: `node .anatomy/anatomy.mjs <command>`.
To give your agent the steps as a skill, copy the [`skills/anatomy`](../skills/anatomy) folder into the skills folder of your agent.

## Which folder it opens

1. The command starts in the current folder and goes up.
   The first folder with a `.anatomy` folder is the project.
2. If no folder has one, the project is the top folder of the git work tree.
3. If there is no git work tree, the project is the current folder.

A `.anatomy` or a `.git` that another user owns does not count.
Use `--here` for a package in a larger repository.
The command does not open your home folder or the top of the disk, unless `.anatomy/board.json` is there.
The command writes nothing into the project.
The page writes only into `.anatomy`: your notes and the agent files when the project has a board.
With no board, it writes the agent files only after you click **Copy prompt**.

With no board on the page, the home page shows a card for each folder that you opened lately, up to 30, with a picture of its map.
The menu under a map's title lists the last five, less the open one and any that are gone.

## What to commit

Commit `.anatomy/board.json` with the code that it explains.
Add the other files to the `.gitignore` of the project, because they hold your working state or Anatomy writes them again:
```gitignore
.anatomy/README.md
.anatomy/guide/
.anatomy/board.schema.json
.anatomy/anatomy.mjs
.anatomy/layer.json
.anatomy/layer.backup.json
.anatomy/feedback.json
.anatomy/patch.json
.anatomy/board.prev.json
```

The first four are files for your agent, which Anatomy writes when you click **Copy prompt** or **Send**, and when the page opens a project that has a board.
On a new clone, run `anatomy` before your agent needs them.
Only older versions of Anatomy wrote `layer.backup.json`.
The folder `.anatomy/kept/` ignores itself.

To keep your own version of an agent file, delete its mark: the first line, or the `$comment` key in the schema.
Then remove its line from `.gitignore` and commit the file.

If your project already commits `.anatomy/README.md`, `guide/`, or `board.schema.json`, stop tracking them with `git rm -r --cached --ignore-unmatch .anatomy/README.md .anatomy/guide .anatomy/board.schema.json`.

## Where no browser can open

With `--no-open`, over ssh, on Linux with no display, and when `CI` is set, the command prints an address and opens no browser.
Open it within 5 minutes.
It works once, so run `anatomy` again if the page says that the link was used or is too old.
Over ssh, forward the port on your own computer first: `ssh -L 4173:127.0.0.1:4173 <this host>`.
In the sandbox of an agent the system may not let the command open a port.
Then run `anatomy` in your own terminal.

## One server

One server runs for all your projects, at `http://127.0.0.1:4173`.
The command starts it when none runs, and replaces one of another version that runs in the background.
Each tab keeps its own folder, so you can have two projects open in two tabs.

If the command cannot use what it finds on the port, it says why and stops:

- Another program uses the port: stop that program.
  The command gives its name and process number where the system can tell, on macOS and on Linux with `lsof`.
  It never stops another program.
- An Anatomy from before 0.3.0, or one of another version that you started with `node serve.mjs`, runs there: stop it with Ctrl+C in its terminal.
- An Anatomy that the command does not know, for example one of another user, runs there: close its tabs, wait 5 minutes, and run `anatomy` again.

The background server stops after 5 minutes without a request, which can happen when a browser freezes an unused tab.
The tab then says that Anatomy stopped: run `anatomy` again.

## More in the app

- Undo covers your last 100 steps, and **Send** clears that history.
- A command menu opens with Cmd+K on macOS, or Ctrl+K.
- With no agent at hand, open a built-in example from the home page.

## Work that this browser keeps

Your notes on a project are in its `.anatomy` folder.
The browser keeps your notes on the built-in examples and on a board file that an older Anatomy opened, and words that you typed but did not add.
The home page lists each of those board files under **Kept in this browser**, where you can open, download, or delete it.
An example opens with your notes from its card under **Examples**.
For each board of a folder, the browser also keeps what it saved there last, so that it can tell when something goes missing.
What the browser keeps is lost when you clear the data of the site.
To move the notes of a download into a project, save its `board` as `.anatomy/board.json` and its `layer` as `.anatomy/layer.json`, in a project that has neither file.

A page at `localhost` moves on to `127.0.0.1`, unless the browser keeps a board file, or notes on an example, at `localhost`.

## If your notes are gone

Your notes are in `.anatomy/layer.json`.
That file is not meant to be committed, so `git clean -fdx`, a new clone, or a sync service can lose it.

### Take back what went missing

When a board opens with fewer notes, drawings, or card places than this browser last saw there, and you did not delete them, a message counts them.
**Bring it back** or **Bring them back** adds them and changes nothing that is in the file.
A drawing returns over the cards it was drawn on, and no card that the file places or that you moved since goes elsewhere.
The message returns at each open until you bring them back.
**Dismiss** hides it in that tab only, and the browser keeps what is missing.
No message comes when the file is as Anatomy last saved it on this computer.
None comes either when the file holds work that this browser never saw, for example a file from another computer.
The message does not count what the offer of a safety copy, below, already holds.

### Take the offer of a safety copy

Run `anatomy` in the project folder and open the board.
The board must have the same `id` as before, so if `board.json` is gone too, restore it first.
If a safety copy has notes for the board, a message offers to add them, and it replaces nothing:

- **Bring them back**, for a copy of this folder.
  The message gives its date.
- **Copy them here**, for a copy of another folder, such as the first checkout of the project.
  The message names that folder.

The offer comes only while the board has nothing of yours on it, no note, drawing, or moved card.
If you dismissed it, run `anatomy` again, which opens a new tab.

### Put a file back by hand

Do this when no offer comes, for example when only some notes are gone.
You can use one of these files, if its `boardId` is the `id` in `board.json`:

- `.anatomy/kept/copy.<id>.json`, which Anatomy writes before it drops a text, and often names in a message.
  A file that Anatomy said it could not read, or that came from a newer version, does not help.
- `.anatomy/layer.backup.json`, from an older Anatomy.
- A safety copy, in `copies/<board id>/` in the [app data folder](#the-app-data-folder).
  Its `<key>.folder.json` files say which folder each key stands for.
  `<key>.latest.json` is the last save, and each older copy has the time of its save in its name.

Then:

1. Close every Anatomy tab, so that no tab writes over the file.
2. Run `anatomy stop`.
3. Keep the present file, if there is one: `cp .anatomy/layer.json .anatomy/layer.before.json`.
4. Copy your file over it: `cp <file> .anatomy/layer.json`.
5. Run `anatomy`.

Do not copy a `kept/parked.<board id>.json` file.
It holds the notes of a board that `board.json` does not name now, and they come back when that board does.

## The app data folder

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Anatomy` |
| Windows | `%LOCALAPPDATA%\Anatomy` |
| Linux and others | `$XDG_STATE_HOME/anatomy`, or `~/.local/state/anatomy` |

It holds `server.json` (the server that runs), `tickets`, `server.log` (errors of the server), and `copies`.
`copies` holds safety copies of your notes, as plain text: for each project folder and board, the last layer that Anatomy saved and up to 30 older ones.
On macOS and Linux, only your user can read the folder.
To delete the safety copies, run `anatomy stop` and delete the `copies` folder.
If you delete the whole folder while Anatomy runs, the command no longer knows its server: see [One server](#one-server).

## Windows

Windows support is best effort.
Your user profile folder protects the app data folder, because Windows has no file modes, and the owner of a ticket file is not checked.
If the command does not work, use the zip from the release, and run `node <path of the unzipped folder>\launch.mjs` in your project folder.
