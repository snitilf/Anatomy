---
name: anatomy
description: Make or update an Anatomy board, the visual map of a plan, feature, or project, in `.anatomy/board.json`. Use when the user asks to see, map, or explain a project in Anatomy, when the project has a `.anatomy/` folder, or to answer their feedback on a board.
---

# Anatomy

## Set up `.anatomy/`

If `.anatomy/README.md` exists, read it and skip to the next section.
Otherwise tell the user to run `npx @snitilf/anatomy` in the project folder and click **Copy prompt**.
Anatomy then writes `README.md` (the rules you must keep), `guide/` (topics to read when you need them), `board.schema.json`, and `anatomy.mjs` into `.anatomy/`.

## Work on the board

Follow `.anatomy/README.md`.
Check with `node .anatomy/anatomy.mjs validate`, repair IDs with `fmt --fix`, and change an existing board with `apply`.
