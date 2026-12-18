# The anatomy command

`anatomy` opens your project in Anatomy.
You run it in the project folder that you and your agent work in.
It needs Node.js 24 or later.

## Install

In a clone of the repository, build the tarball and install it:

```sh
npm install
npm run build
node scripts/package-release.ts
npm install -g ./release/anatomy.tgz
```

To remove the command, run `npm uninstall -g @snitilf/anatomy`.

## Use

```sh
cd my-project
anatomy
```

| Command | What it does |
| --- | --- |
| `anatomy` | Opens the project in your browser, and gives the terminal back. |
| `anatomy status` | Says if Anatomy is running, and where its files are. |
| `anatomy stop` | Stops Anatomy. |
| `anatomy --here` | Opens the current folder, and not a project folder above it. |
| `anatomy --no-open` | Prints the address, and opens no browser. |
| `anatomy --version` | Prints the version. |
| `anatomy --help` | Prints this list. |

The command takes no folder.
Go to the folder first, then run `anatomy`.

`anatomy` is not the board tool.
The board tool is for your agent, and it stays `node .anatomy/anatomy.mjs <command>` in the project.

## Which folder it opens

1. The command starts in the current folder and goes up.
   The first folder with a `.anatomy` folder is the project.
2. If no folder has one, the project is the top folder of the git work tree.
3. If there is no git work tree, the project is the current folder.

A `.anatomy` or a `.git` that another user owns does not count in steps 1 and 2 (macOS and Linux).

If the project is not the current folder, the command prints `Using the project folder <path>.`
With `--here`, the current folder is the project.
Use it for a package in a larger repository.

The command does not open your home folder or the top of the disk, unless `.anatomy/board.json` is there.

The command writes nothing into the project.
If the project has no board, the page shows **Copy prompt**, and that button writes the files for your agent.

## Where no browser can open

The command prints the address and opens no browser:

- with `--no-open`
- over ssh
- on Linux with no display
- when `CI` is set
- when the program that opens a browser fails or is not there

Open the address within 5 minutes.
It works once.
If the page says that the link was used already or is too old, run `anatomy` again.

Over ssh, forward the port on your own computer first: `ssh -L 4173:127.0.0.1:4173 <this host>`.

If the system does not let the command open the port, for example in the sandbox of an agent, it prints `Port 4173 was blocked by the system, so Anatomy could not start. Run anatomy in your own terminal, or allow local ports in your sandbox.`
If the command cannot start the server for another reason, it prints `Anatomy could not start here. Run anatomy in your own terminal.`

## One server

One server runs for all your projects, at `http://127.0.0.1:4173`.
The command starts it when none runs, and uses it when one runs.
Your browser keeps the work of each address apart, so the port never changes by itself.
For the same reason a page at `http://localhost:4173` moves on to `http://127.0.0.1:4173`.
If your browser keeps a board at `localhost`, the page stays there, so that you can open or download it.
An example that you only looked at does not count.
A button on that page leads to `127.0.0.1`.

- If another program uses the port, the command says so and stops.
- If an Anatomy from before 0.3.0 runs there, stop it with Ctrl+C in its terminal.
- If an Anatomy runs there that the command does not know, for example one of another user, the command says so and stops.
- If another version of Anatomy runs in the background, the command stops it and starts its own version.
- If another version runs in a terminal (`node serve.mjs`), stop it there with Ctrl+C.

## Tabs

Each run of `anatomy` opens a tab.
A tab keeps its own folder, also after a reload, so you can have two projects open in two tabs.
The plain address `http://127.0.0.1:4173` opens what this browser had open last.
In a browser that does not know your project, the page says to run `anatomy` in the project folder again.
The address has a launch ticket after `#`.
The page takes it out of the address, and the server gives the folder for it once.
The browser never sends the part after `#` to a server.

The command is the only way to open a project.
The page has no button for a folder or a file.

## Work that this browser keeps

Your notes on a project are in its `.anatomy` folder, also when an older Anatomy opened that folder another way.
Run `anatomy` in the project folder, and they are there.

The browser keeps your notes on the built-in examples, and on a single board file that an older Anatomy opened.
The start page lists these boards under **Recent**.
**Open** opens one, **Download** saves the board and your notes as one file, and **Delete** removes both.

Anatomy does not open a downloaded file.
To move its notes into a project, save its `board` as `.anatomy/board.json` and its `layer` as `.anatomy/layer.json`, in a project that has neither file.

## When the server stops

The background server stops after 5 minutes without a request.
An open tab sends a request every 30 seconds, so the server runs while a tab is open.
The time counts only while the computer is awake.

A browser can freeze or discard a tab that you do not use.
Such a tab sends no request, so the server can stop.
Run `anatomy` in the project folder again.
The server starts, and a frozen tab works again.
Reload a tab that says it cannot reach the page.

A server that you start in a terminal with `node serve.mjs` runs until Ctrl+C.

## The app data folder

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Anatomy` |
| Windows | `%LOCALAPPDATA%\Anatomy` |
| Linux and others | `$XDG_STATE_HOME/anatomy`, or `~/.local/state/anatomy` |

It holds `server.json` (the server that runs), `tickets` (launch tickets), `server.log` (errors of the server), and `copies` (safety copies of your notes, as plain text).
Only your user can read it.
Your work is in the `.anatomy` folder of the project, and the safety copies are copies only.
To delete them, run `anatomy stop` and delete the `copies` folder.

If you delete the folder while Anatomy runs, the command no longer knows that server.
The command then says that another Anatomy is running.
Close the Anatomy tabs, wait 5 minutes, and run `anatomy` again.

## Windows

Windows support is best effort.

- The app data folder is protected by your user profile folder, because Windows has no file modes.
- The owner of a ticket file is not checked.
- The command is `anatomy.cmd`, which npm makes.

If the command does not work, use the zip from the release and run `node serve.mjs` in it.
