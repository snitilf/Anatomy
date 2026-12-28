# Evaluation set

Seven small tasks check how well an agent writes a board.
Run them by hand before a release and when a change touches the agent README or the [authoring guide](../docs/authoring-guide.md).
The runner calls no AI.
It prints the prompts and scores the result, and you drive the agent.

| Task | What it tests |
| --- | --- |
| `web-app`, `cli-plugins`, `monorepo` | A first board for code. |
| `plan-only` | A first board from a written spec with no code. It must label what is decided and what is open. |
| `revision-clear` | A revision with feedback of mixed types. |
| `revision-unclear` | A revision where most feedback is unclear. The agent must ask, not guess. |
| `revision-large` | An update of a map of 13 parts, with a drawing and an arrow in the feedback. |

A task folder holds `task.md` (the prompt), `gold.json` (the facts of a good board), and `fixture/` (the material to read).
A revision task holds `board.json` and `feedback.json` instead of `fixture/`.
`revision-clear` and `revision-unclear` use the code in `web-app/fixture`, and `revision-large` has no code.

## Run a task

1. Print the prompt with `npm run eval -- web-app`. `npm run eval` alone prints every prompt.
2. Copy the `fixture/` folder of the task to a folder outside this repository.
   For `revision-clear` and `revision-unclear`, copy `web-app/fixture`. For `revision-large`, make an empty folder.
3. Run `npm run agent-files -- <folder>`, so that the folder gets the agent files of the app.
4. For a revision task, copy its `board.json` and `feedback.json` into `<folder>/.anatomy/`.
5. Start your agent in `<folder>`, give it the prompt, and let it write or revise `.anatomy/board.json`.
6. Score it with `npm run eval -- web-app --board <folder>/.anatomy/board.json`.

Keep the first file that the agent wrote and pass it with `--first`, or "valid on first write" only repeats the final result.
Pass `--usage usage.json`, a JSON file with numbers such as `tokensIn`, `tokensOut`, `toolCalls`, and `turns`, to print them with the scores.
The command exits with 1 when the board is not valid, and with 2 when a file is missing or a flag is wrong.
Agent output varies, so run each task three times and compare the spread.

## What a score means

- Valid: the board passes the check that the app uses.
- Component recall and precision: the share of gold components that the board has, and the share of board components in the gold list.
- Edge recall: the share of gold connections that the board has.
  Direction is ignored.
- Unknown or question items, and clarifying questions: at least the number in `gold.json`.
- Guarantee words such as "always", and `documented-intent` sources without a reference: the goal is zero.
  A board for a plan needs at least one `documented-intent` source.
- Feedback answered: every item has a response, the revision went up, `respondsTo` names the feedback, an adopted item lists what changed with IDs on the board, and an unclear item is never acted on.

These counts are proxies, so a person still reads the board.
`eval/score.ts` holds how a label matches a gold component.
Add an alias to `gold.json` when a good board names a part differently.

## Token sizes

`npm run tokens` prints the size of the generated agent README, each guide section and topic, each example board, and the output of the `anatomy` tool.
A test fails when SKILL.md, the agent README, a topic, or a measured output of the tool moves more than 5 percent from `tokens.baseline.json`, or passes its hard cap.
To change a size on purpose, change the baseline in the same commit.
