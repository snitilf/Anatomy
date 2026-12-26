---
name: anatomy
description: Make or update an Anatomy board, the visual map of a plan, feature, or project, in `.anatomy/board.json`. Use when the user asks to see, map, or explain a project in Anatomy, when the project has a `.anatomy/` folder, or to answer their feedback on a board.
---

# Anatomy

Anatomy is a local browser app.
It shows `.anatomy/board.json` as a map that the user can explore and mark up.
You write the board, and the user sends questions back.

## Set up `.anatomy/`

If `.anatomy/README.md` exists, read it and skip to the next section.
Otherwise tell the user to run `npx @snitilf/anatomy` in the project folder and click **Copy prompt**.
Anatomy then writes `README.md` (the rules you must keep), `guide/` (topics to read when you need them), `board.schema.json`, and `anatomy.mjs` into `.anatomy/`.
`anatomy.mjs` checks and edits the board.
Run it with Node.js 24 or later, and do not read it.

Tell the user before you change their `.gitignore`.
Commit `board.json`, and ignore `.anatomy/layer.json`, `.anatomy/layer.backup.json`, `.anatomy/feedback.json`, `.anatomy/anatomy.mjs`, `.anatomy/patch.json`, and `.anatomy/board.prev.json`.
The folder `.anatomy/kept/` ignores itself.
Do not edit `layer.json` or `feedback.json`, because they hold the working state of the user.

## Write the first board

1. Read `.anatomy/guide/ask.md`, and ask the user its questions before you write.
2. Write `.anatomy/board.json` as one file, and mark what you do not know as an `unknown` or `question` item.
3. Run `node .anatomy/anatomy.mjs validate`, fix every error, and read the warnings.
   If an ID is missing or has the wrong form, run `node .anatomy/anatomy.mjs fmt --fix` first, even when other errors remain.

## Change a board that exists

Do not write the file again.
Write a short patch to `.anatomy/patch.json`, and run `node .anatomy/anatomy.mjs apply`.
Run `node .anatomy/anatomy.mjs topic revise` for the format.

- `outline` lists every part, connection, item, and scenario, and `show <id...>` prints the JSON of what you name.
- `feedback` lists the open items of the user.
  Answer each one with `apply`, as the `feedback-format` topic shows.
- If you edit the file by hand, run `node .anatomy/anatomy.mjs fmt --bump` after.

To find parts that may be out of date, list the ones that cite changed files:

```sh
git diff --name-only --no-renames -z main | node .anatomy/anatomy.mjs stale
```

Put your base branch in place of `main`.
A part that the list leaves out can still be out of date.

## Learn more

- `node .anatomy/anatomy.mjs topic` lists the topics, `schema` shows every field, and `help` lists the commands.
- [Authoring guide](https://github.com/snitilf/Anatomy/blob/main/docs/authoring-guide.md): the rules for a good board.
- [Board format](https://github.com/snitilf/Anatomy/blob/main/docs/board-format.md): every field, every check, and the patch format.
