import type { BoardProblem } from '../board/validate'
import { must } from '../util/must.ts'

interface BoardFile {
  /** What the notice calls the file. A board in the open folder is `<folder>/.anatomy/board.json`. */
  fileName: string
  /** The name of the open repository folder, when there is one. */
  folder?: string | undefined
}

interface Input extends BoardFile {
  errors: readonly BoardProblem[]
  /** How many problems the list leaves out, when that is known. */
  omitted?: number | undefined
}

const BOARD_IN_FOLDER = '.anatomy/board.json'

/** One line of text. A board can put a line break in a key, and a file or folder can have one in its name, and each would start a new line of the list. */
const oneLine = (value: string) => value.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')

/** Whether the file is the board of the open folder, which Anatomy watches. */
const isWatched = ({ fileName, folder }: BoardFile): boolean => folder !== undefined && fileName === `${folder}/${BOARD_IN_FOLDER}`

/** The first sentence of every text for the agent: which file did not open. */
const didNotOpen = ({ fileName, folder }: BoardFile): string =>
  folder !== undefined && isWatched({ fileName, folder })
    ? `Anatomy did not open ${BOARD_IN_FOLDER} in the watched folder "${oneLine(folder)}".`
    : `Anatomy did not open ${oneLine(fileName)}.`

/** The line that counts the problems left out is not a problem. The total adds them when the check knows how many. */
export const problemCount = (errors: readonly BoardProblem[], omitted = 0): number => errors.filter((e) => e.code !== 'more-problems').length + omitted

/**
 * The problems of a board that did not open, as plain text to paste to the agent that wrote it.
 * Every problem keeps its path, so the agent can go straight to the field. The line that counts the problems left out
 * is not one of them.
 */
export function problemsForAgent({ fileName, errors, folder, omitted }: Input): string {
  const inFolder = isWatched({ fileName, folder })
  const real = errors.filter((e) => e.code !== 'more-problems')
  const left = errors.filter((e) => e.code === 'more-problems')
  // When some are left out, the line says these are the first ones, and gives the total when it knows it.
  const count =
    left.length === 0
      ? `It has ${real.length} ${real.length === 1 ? 'problem' : 'problems'}:`
      : omitted === undefined
        ? `Here are the first ${real.length} problems:`
        : `It has ${real.length + omitted} problems. Here are the first ${real.length}:`
  const lines = [
    `${didNotOpen({ fileName, folder })} ${count}`,
    '',
    ...real.map(
      (e, i) =>
        `${i + 1}. ${[e.path === '' ? '' : `${e.path}:`, e.message, e.hint]
          .filter((part) => part !== undefined && part !== '')
          .map((part) => oneLine(must(part)))
          .join(' ')}`,
    ),
    ...left.map((e) => oneLine(e.message)),
    '',
    inFolder ? 'Fix them in that file and save it. Anatomy opens the board again by itself.' : 'Fix them in the file, then open it again.',
  ]
  return lines.join('\n')
}

/** A board that changed and kept its revision, as plain text for the agent that wrote it: the one command that opens it. */
export function sameRevisionForAgent({ fileName, folder, revision }: BoardFile & { revision: number }): string {
  return [
    `${didNotOpen({ fileName, folder })} It changed, but its revision is still ${revision}, and that revision is open.`,
    '',
    `Raise its revision with \`node .anatomy/anatomy.mjs fmt --bump\`${isWatched({ fileName, folder }) ? '. Anatomy opens the board again by itself.' : ', then open it again.'}`,
  ].join('\n')
}
