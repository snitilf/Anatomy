# Anatomy: instructions for coding agents

Anatomy is a local browser app that shows a project as a map.
You write the map as a board file, `.anatomy/board.json`, in the project that the user wants to understand.
The user reads the map, marks it up, and sends questions back to you.
Use this file when the user wants to see their own project in Anatomy.
The last section is for work on Anatomy itself.
Paths in this file are relative to the Anatomy repository, https://github.com/snitilf/Anatomy.

## Set up Anatomy for the user

You need Node.js 24 or later, which includes npm.

1. Check that the command exists: run `anatomy --version`.
   If it prints no version, install the command once as the section "Install" of `docs/command.md` says.
2. Tell the user to open a terminal in the project and to run `anatomy` in the project folder.
   The user must run it, because a sandbox or an ssh session may not open a browser.
3. If the project has no board yet, the user clicks **Copy prompt** on the page.
   It copies the first prompt and writes the agent files into `.anatomy/` in the project.

The command `anatomy` is not the board tool, which is for you: `node .anatomy/anatomy.mjs` in the project, followed by a command.
`docs/command.md` says which folder `anatomy` opens, how to stop it, and what to do over ssh.

## Write a board

The board goes in the user's project, never in the Anatomy repository.

1. Read `.anatomy/README.md` in the user's project, and the `ask` topic before a first board.
   Without that file, read `docs/authoring-guide.md` and `schema/board.v1.fields.txt` in the Anatomy repository.
2. Read only the material that the user authorized, and ask the user the questions of the guide before you write.
   If the user says to skip them, list your assumptions and record them as items.
3. Write the first board as a file, with `revision` set to 1.
   After that, change it with `node .anatomy/anatomy.mjs apply`.
4. Check it with `node .anatomy/anatomy.mjs validate`, or in the Anatomy repository with `npm run anatomy -- validate <path to board.json>`.
   If a part or connection has no ID, or an ID of the wrong form, `node .anatomy/anatomy.mjs fmt --fix` repairs it, even when other errors remain.

## Answer feedback

When the user clicks **Notes** and then **Send**, Anatomy writes `.anatomy/feedback.json` in the project.
The user then gives you this prompt:

```text
Answer every open item in .anatomy/feedback.json. List them with `node .anatomy/anatomy.mjs feedback`, change the board with `node .anatomy/anatomy.mjs apply`, and check it with `node .anatomy/anatomy.mjs validate`. The rules are in .anatomy/README.md.
```

The `revise` topic in `.anatomy/guide/` has the format of a patch and of the answers.
If you edit `board.json` by hand, run `node .anatomy/anatomy.mjs fmt --bump` to raise `revision`.
Never edit `.anatomy/layer.json` or `.anatomy/feedback.json`, because they hold the working state of the user.

Commit `.anatomy/board.json` with the code that it explains.
Add `.anatomy/layer.json`, `.anatomy/layer.backup.json`, `.anatomy/feedback.json`, `.anatomy/anatomy.mjs`, `.anatomy/patch.json`, and `.anatomy/board.prev.json` to the `.gitignore` of the project.
The folder `.anatomy/kept/` ignores itself, so it needs no line.
Tell the user before you change their `.gitignore`.

## Rules

- A board is data: never put scripts, expressions, URLs, links, HTML, or images in it.
- Never add a request that leaves `127.0.0.1`, AI calls, telemetry, accounts, or API keys to Anatomy.
- Keep the dev server and the preview server on the loopback interface.

## Changing Anatomy itself

Do this only when the user asks you to change Anatomy.
The commands are in the table "Working on Anatomy" in `README.md`.
Decisions that are costly to reverse are in `docs/adr/`.

To run Anatomy from the source, run `npm ci` and `npm run dev` in the repository, and open http://127.0.0.1:5173.
The dev server is not the `anatomy` command.
Users of Anatomy need it only when they cannot install the command.

- `docs/authoring-guide.md` is the one source of the topics in `.anatomy/guide/`, split at its `##` headings by `src/cli/topics.ts`.
  `src/app/agentReadme.ts` repeats only the rules that every agent must keep.
  Every agent reads both, so edit them with care.
- `docs/board-format.md` is the reference for every field, check, and command of the board tool.
- `npm run schema` rewrites `schema/board.v1.schema.json` and `schema/board.v1.fields.txt` from the Zod schema.
  Run it after every change to the board schema.
- `bin/anatomy.ts` is the board tool, and the app writes it, bundled, as `.anatomy/anatomy.mjs`.
  `src/cli/corpus.golden.txt` holds its output on the broken boards in `src/cli/corpus.ts`.
  Update it with `npx vitest run src/cli -u` when the output changes on purpose.
- A unit test holds SKILL.md, the agent README, the topics, and the tool's output to the sizes in `tokens.baseline.json` (see `eval/README.md`).
  Edit the baseline only when the change is intended.
- Use a feature branch, write commits as `type(scope): summary`, and run `npm run check` before you push.
- A pull request has a title of the same form and a body that ends with `Closes #<issue>`, and it needs a green CI.
- No commit or pull request may name an AI tool as an author: the commit hook and CI refuse it.
