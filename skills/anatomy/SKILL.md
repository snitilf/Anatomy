---
name: anatomy
description: Make or update an Anatomy board, the visual map of a plan, feature, or project, in `.anatomy/board.json`. Use when the user asks to see, map, or explain a project in Anatomy, when the project has a `.anatomy/` folder, or to answer their feedback on a board.
---

# Anatomy

Anatomy is a local browser app.
It shows `.anatomy/board.json` as a map that the user can explore and mark up.
You write the board.
The user reads it and sends questions back.

## Set up `.anatomy/`

If `.anatomy/README.md` exists, read it and skip to the next section.

1. Tell the user to open their project in Anatomy (**Open folder**) and click **Copy prompt**.
2. Anatomy then writes these files into `.anatomy/`:
   - `README.md`: the rules you must keep.
     Read it first.
   - `guide/`: topics that you read when you need them.
   - `board.schema.json`: the JSON Schema of a board.
   - `anatomy.mjs`: a script that checks and edits the board.
     Run it, do not read it.
3. Tell the user before you change their `.gitignore`.
   Commit `board.json`, and ignore `.anatomy/layer.json`, `.anatomy/layer.backup.json`, `.anatomy/feedback.json`, `.anatomy/anatomy.mjs`, `.anatomy/patch.json`, and `.anatomy/board.prev.json`.
   The folder `.anatomy/kept/` ignores itself.

The script needs Node.js 24 or later.
Do not edit `layer.json` or `feedback.json`.
They hold the working state of the user.

## Write the first board

1. Read `.anatomy/guide/ask.md`.
   Ask the user its questions before you write.
2. Write `.anatomy/board.json` as one file.
   A board has 6 to 12 parts, the connections between them, open items, and walkthroughs.
3. Mark what you do not know as an `unknown` or `question` item.
   Never guess.
4. Run `node .anatomy/anatomy.mjs validate`.
   Fix every error and read the warnings.
   If an ID is missing or has the wrong form, run `node .anatomy/anatomy.mjs fmt --fix` first, even when other errors remain, then `validate` again.

## Change a board that exists

Do not write the file again.
Write a short patch to `.anatomy/patch.json`, and run `node .anatomy/anatomy.mjs apply`.
It raises `revision` by one and writes the board only when the board is valid.
The `revise` topic explains the patch format: run `node .anatomy/anatomy.mjs topic revise`.

- `node .anatomy/anatomy.mjs outline` lists every part, connection, item, and scenario, one line each.
- `node .anatomy/anatomy.mjs show <id...>` prints the full JSON of what you name.
- `node .anatomy/anatomy.mjs validate` checks the board the way the app does.
- `node .anatomy/anatomy.mjs fmt --fix` adds missing part and connection IDs and corrects IDs of the wrong form, even when other errors remain.
- If you edit the file by hand, run `node .anatomy/anatomy.mjs fmt --bump` after.

To answer the user, run `node .anatomy/anatomy.mjs feedback` for the open items.
Answer each one with `apply`.
The `feedback-format` topic shows how to answer an item.

## Find parts that are out of date

`stale` reads changed file paths from stdin, one per line or ending with a NUL, and lists the parts that cite them.
It checks the references of parts, not of connections.
A path is relative to the root of the repository.

```sh
git diff --name-only --no-renames -z main | node .anatomy/anatomy.mjs stale
```

Use your base branch, for example `main`, in the command.
It says nothing about the other parts.
A part can be out of date even when no file that it cites changed.

## Learn more

- `node .anatomy/anatomy.mjs topic` lists the topics you can read.
- `node .anatomy/anatomy.mjs schema` shows every field of a board.
- [Authoring guide](https://github.com/snitilf/Anatomy/blob/main/docs/authoring-guide.md): the rules for a good board.
- [Board format](https://github.com/snitilf/Anatomy/blob/main/docs/board-format.md): every field, every check, and the patch format.
- `node .anatomy/anatomy.mjs help` lists the commands.
