import { toast } from './toast'

/**
 * What the menus need to list an example, kept apart from the boards. A board is about 20 kB, and the start screen
 * shows only titles, so a board loads when the user opens it (`loadExample`). `examples.test.ts` checks every entry
 * against the real board files.
 * The map outlines the start screen draws are in `ExampleMap.tsx`, a script of its own, so the first script stays small.
 */
export interface Example {
  /** A short name for the command menu and for tests. */
  id: string
  /** The title in the menus. It need not be the title of the board. */
  title: string
  description: string
  /** The file is named after the `id` field of its board. */
  fileName: string
  /** The `id` field of the board, so a board kept in the browser still reads as an example without loading the file. */
  boardId: string
  /** How many walkthroughs the board holds, so the start screen offers Play before the board loads. `examples.test.ts` checks it against the file. */
  walkthroughs: number
  /** The text of the board file. Called once the user opens the example. */
  load: () => Promise<string>
}

const LIST: readonly Omit<Example, 'fileName'>[] = [
  {
    id: 'claude-code',
    title: 'How Claude Code works',
    description: 'What happens between your prompt and a change in your project.',
    boardId: 'how-claude-code-works',
    walkthroughs: 4,
    load: () => import('../examples/how-claude-code-works.board.json?raw').then((m) => m.default),
  },
  {
    id: 'anatomy',
    title: 'How Anatomy works',
    description: 'How your agent draws a map, and answers what you ask on it.',
    boardId: 'how-anatomy-works',
    walkthroughs: 2,
    load: () => import('../examples/how-anatomy-works.board.json?raw').then((m) => m.default),
  },
  {
    id: 'llm',
    title: 'How a language model works',
    description: 'How a model turns your prompt into an answer, one word at a time.',
    boardId: 'how-language-models-work',
    walkthroughs: 3,
    load: () => import('../examples/how-language-models-work.board.json?raw').then((m) => m.default),
  },
]

export const EXAMPLES: readonly Example[] = LIST.map((e) => ({ ...e, fileName: `${e.boardId}.board.json` }))

export function loadExample(example: Example): Promise<string> {
  return example.load()
}

let latest = 0

/**
 * Loads an example and hands its text on. When it cannot load, the user is told and nothing changes. An example that
 * arrives after the user asked for another one is dropped.
 */
export async function openExample(example: Example, open: (fileName: string, text: string) => void): Promise<void> {
  const mine = ++latest
  let text: string
  try {
    text = await loadExample(example)
  } catch {
    if (mine === latest) toast.error('Could not load that example.')
    return
  }
  if (mine === latest) open(example.fileName, text)
}

/** Loads every example, so one still opens if the local server has stopped. Run it when the page is idle. */
export function preloadExamples(): void {
  for (const example of EXAMPLES) void loadExample(example).catch(() => undefined)
}

/** True when a board ID belongs to one of the examples, so a board reopened from browser storage still reads as one. */
export function isExampleBoard(boardId: string): boolean {
  return EXAMPLES.some((example) => example.boardId === boardId)
}

/** The boards that were the examples before. A browser may still keep one, with notes of the user on it. */
const PAST = ['claude-code-harness', 'anatomy-app', 'how-an-llm-works']

export const isPastExample = (boardId: string): boolean => PAST.includes(boardId)
