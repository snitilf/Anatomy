# The anatomy command

`anatomy` opens your project in Anatomy, and it is the only way to open one.
It needs Node.js 24 or later.

## Run it with no install

```sh
cd my-project
npx @snitilf/anatomy
```

Write the whole name, because the package `anatomy` on npm is another project.

## Install

To have the shorter command `anatomy`, install it once:

```sh
npm install -g @snitilf/anatomy
```

To remove it, run `npm uninstall -g @snitilf/anatomy`.
With no install, write `npx @snitilf/anatomy` where this page says `anatomy`.

`anatomy stop` stops Anatomy, and `anatomy --help` lists the other commands and flags.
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

The folder `.anatomy/kept/` ignores itself.

The first four are files for your agent.
Anatomy writes them when you click **Copy prompt** or **Send**, and when the page opens a project that has a board.
So on a new clone, run `anatomy` before your agent needs them.
Only older versions of Anatomy wrote `layer.backup.json`.
If your project already commits the files that Anatomy writes, stop tracking them with `git rm -r --cached --ignore-unmatch .anatomy/README.md .anatomy/guide .anatomy/board.schema.json`.
To keep your own version of an agent file, delete its mark (the first line, or the `$comment` key in the schema), remove its line from `.gitignore`, and commit it.

## The server

One server runs for all your projects, at `http://127.0.0.1:4173`, and each tab keeps its own folder.
If the command cannot use what it finds on that port, it says why and what to do.
It never stops another program.

The background server stops after 5 minutes without a request, which can happen when a browser freezes an unused tab.
The tab then says that Anatomy stopped: run `anatomy` again.

With `--no-open`, over ssh, on Linux with no display, and when `CI` is set, the command prints an address and opens no browser.
The address works once, for 5 minutes.
Over ssh, forward the port on your own computer first: `ssh -L 4173:127.0.0.1:4173 <this host>`.
In the sandbox of an agent the system may not let the command open a port: run `anatomy` in your own terminal.

## Work that this browser keeps

Your notes on a project are in its `.anatomy` folder.
The browser keeps your notes on the built-in examples and on a board file that an older Anatomy opened, and words that you typed but did not add.
The home page lists each of those board files under **Kept in this browser**, where you can open, download, or delete it.
For each board of a folder, the browser also keeps what it saved there last, so that it can tell when something goes missing.
What the browser keeps is lost when you clear the data of the site.

To move the notes of a download into a project, save its `board` as `.anatomy/board.json` and its `layer` as `.anatomy/layer.json`, in a project that has neither file.
A page at `localhost` moves on to `127.0.0.1`, unless the browser keeps a board file, or notes on an example, at `localhost`.

Undo covers your last 100 steps, and **Send** clears that history.

## If your notes are gone

Your notes are in `.anatomy/layer.json`.
That file is not meant to be committed, so `git clean -fdx`, a new clone, or a sync service can lose it.

### Take back what went missing

When a board opens with fewer notes, drawings, or card places than this browser last saw there, and you did not delete them, a message counts them.
**Bring it back** or **Bring them back** adds them and changes nothing that is in the file.
A drawing returns over the cards it was drawn on, and no card that the file places or that you moved since goes elsewhere.
**Dismiss** hides the message in that tab only, and the browser keeps what is missing.
No message comes when the file is as Anatomy last saved it on this computer, or when it holds work that this browser never saw.
The message does not count what the offer of a safety copy already holds.

### Take the offer of a safety copy

Run `anatomy` in the project folder and open the board.
The board must have the same `id` as before, so if `board.json` is gone too, restore it first.
If a safety copy has notes for the board, a message offers to add them, and it replaces nothing:

- **Bring them back**, for a copy of this folder.
- **Copy them here**, for a copy of another folder, such as the first checkout of the project.

The offer comes only while the board has nothing of yours on it: no note, drawing, or moved card.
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
If you delete the whole folder while Anatomy runs, the command no longer knows its server: close its tabs, wait 5 minutes, and run `anatomy` again.

## Windows

Windows support is best effort.
Your user profile folder protects the app data folder, because Windows has no file modes, and the owner of a ticket file is not checked.
If the command does not work, use the zip from the release, and run `node <path of the unzipped folder>\launch.mjs` in your project folder.
