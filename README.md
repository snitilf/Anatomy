# Anatomy

**See the plan before your agent builds it.**

Anatomy is a local browser app.
Your coding agent lays out a plan, feature, or whole project as a map.
You mark up what should change and send it back.

Requires Node.js 24 or later.

```sh
npx @snitilf/anatomy
```

<img src="docs/images/anatomy-map.webp" alt="Anatomy maps how Claude Code works, with the Claude model chosen on the map and its explanation and three connections in the side panel." width="880">

## Quick start

1. Open a terminal in your project folder and run the command:

   ```sh
   npx @snitilf/anatomy
   ```

2. Click **Copy prompt**, paste it into your agent, and finish the sentence with what you want explained. The map then appears.
3. Mark up the map.
   Click **Notes**, then **Send**; paste the prompt into your agent:

   ```text
   Answer every open item in .anatomy/feedback.json. List them with `node .anatomy/anatomy.mjs feedback`, change the board with `node .anatomy/anatomy.mjs apply`, and check it with `node .anatomy/anatomy.mjs validate`. The rules are in .anatomy/README.md.
   ```

The agent answers and changes the board.
The map updates itself, and a banner counts new answers and changes.
Anatomy keeps [safety copies of your notes](docs/command.md#if-your-notes-are-gone).

Commit the map file, `.anatomy/board.json`, with your code ([what to ignore](docs/command.md#what-to-commit)).

## What you get

- Parts and connections lay themselves out. A big map folds into its groups when you zoom out.
- Each part and connection says its source: you said it, the agent's explanation, a document, or the agent's proposal.
- Step-through walkthroughs and a written Overview.
- Notes and questions on parts, connections, groups, and walkthrough steps, plus pen and arrow.
- Your notes stay apart from the agent's board.
- Local only: no account, no telemetry, no AI inside. A board is data, never code.

## Light on tokens

The first two rows count only Anatomy's instructions, not your project or board; the last two use built-in examples. All are characters / 4 estimates; [a test](src/app/tokenBudget.test.ts) holds instruction size.

| Your agent | Tokens |
| --- | --- |
| Reads Anatomy's instructions before a first map | about 2,300 |
| Reads them before an update | about 2,100 |
| Lists an example map with `outline`, instead of reading the board file | 175 to 364, not 2,078 to 4,433 |
| Answers feedback with an `apply` patch, instead of writing the board again | 220 to 240, not 2,349 to 4,736 |

## Known limits

- No map until your agent writes one. Anatomy does not read your code.
- A map holds up to 60 parts and 200 connections.
- You cannot edit or delete the agent's parts and connections. Mark them up and ask.
- Desktop browsers, dark theme only. Windows is best effort.
- The local server (port 4173) stops after 5 minutes without a request: rerun it.

## More

- [Live demo](https://snitilf.github.io/Anatomy/demo/): built-in examples, not your project.
- [The command](docs/command.md)
- [Board format](docs/board-format.md) and agent tools
- [Authoring guide](docs/authoring-guide.md)
- [Decision records](docs/adr/README.md)
- [Contributing](CONTRIBUTING.md)
- [MIT License](LICENSE)
