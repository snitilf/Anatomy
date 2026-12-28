<p align="center">
  <img src="public/icon-192.png" width="96" alt="Anatomy logo">
</p>

<h1 align="center">Anatomy</h1>

<p align="center"><strong>Agents write the code. You stay the architect.</strong></p>

Coding agents write code faster than you can read it.
Soon the project works, but nobody can say how it fits together.

Anatomy puts the architecture back in front of you.
Your agent lays the system out as a map: the parts, what flows between them, and why.
You explore it, question it, and mark up what should change.
Then you send it back, and the agent answers on the map.

Requires Node.js 24 or later.

```sh
npx @snitilf/anatomy
```

<p align="center">
  <img src="docs/images/anatomy-map.webp" alt="Anatomy maps how Claude Code works, with one part chosen on the map and its explanation and connections in the side panel." width="880">
</p>

## What it is for

- **Understand a codebase.** Ask your agent how something works, and follow it from part to part instead of from file to file.
- **Design a system.** Work out the parts and the connections as a drawing, while a change still costs nothing.
- **Plan a feature.** See what it adds and what it touches before your agent builds it.
- **Keep track.** The map is one file next to your code. When your agent updates it, you see what changed.

## Quick start

1. Open a terminal in your project folder and run the command:

   ```sh
   npx @snitilf/anatomy
   ```

2. Click **Copy prompt**, paste it into your agent, and finish the sentence with what you want explained.
   The map appears when the agent is done.
3. Mark up the map.
   Click **Notes**, then **Send**, and paste the prompt into your agent:

   ```text
   Answer every open item in .anatomy/feedback.json. List them with `node .anatomy/anatomy.mjs feedback`, change the board with `node .anatomy/anatomy.mjs apply`, and check it with `node .anatomy/anatomy.mjs validate`. The rules are in .anatomy/README.md.
   ```

Commit the map, `.anatomy/board.json`, with your code ([what to ignore](docs/command.md#what-to-commit)).

## What you get

- **Maps that stay readable.** The layout is automatic, and a big map folds into its groups when you zoom out.
- **A source for every claim.** Each part and connection says if you said it, a document states it, the agent explains it, or the agent only proposes it.
- **Walkthroughs.** Play a flow step by step, for example a request from the click to the database.
- **Notes, questions, a pen, and an arrow.** Point at anything on the map. Your marks stay apart from the agent's work and are [never lost](docs/command.md#if-your-notes-are-gone).
- **Local only.** No account, no cloud, no telemetry, and no AI inside. A map is data and never runs as code.

## Light on tokens

| Your agent | Tokens |
| --- | --- |
| Reads Anatomy's instructions before a first map | about 2,300 |
| Reads them before an update | about 2,100 |
| Lists an example map with `outline`, instead of reading the board file | 175 to 364, not 2,078 to 4,433 |
| Answers feedback with an `apply` patch, instead of writing the board again | 220 to 240, not 2,349 to 4,736 |

All numbers are estimates (characters / 4).
The first two rows count only Anatomy's instructions, and [a test](src/app/tokenBudget.test.ts) holds their size.

## Good to know

- Anatomy does not read your code. Your agent does, so there is no map until it writes one.
- A map holds up to 60 parts and 200 connections.
- It is made for desktop browsers, with a dark theme. Windows is best effort.
- The local server stops after 5 minutes without a request. Run the command again to go on.

## Documentation

- [The command](docs/command.md)
- [Board format](docs/board-format.md) and agent tools
- [Authoring guide](docs/authoring-guide.md)
- [Decision records](docs/adr/README.md)
- [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE)
