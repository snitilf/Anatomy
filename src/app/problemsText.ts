import type { BoardProblem } from '../board/validate'
import { must } from '../util/must.ts'

interface Input {
  /** What the notice calls the file. A board in the open folder is `<folder>/.anatomy/board.json`. */
  fileName: string
  errors: readonly BoardProblem[]
  /** The name of the open repository folder, when there is one. */
  folder?: string | undefined
  /** How many problems the list leaves out, when that is known. */
  omitted?: number | undefined
}

const BOARD_IN_FOLDER = '.anatomy/board.json'

/** One line of text. A board can put a line break in a key, and a file or folder can have one in its name, and each would start a new line of the list. */
const oneLine = (value: string) => value.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')

/**
 * The problems of a board that did not open, as plain text to paste to the agent that wrote it.
 * Every problem keeps its path, so the agent can go straight to the field. The line that counts the problems left out
 * is not one of them.
 */
export function problemsForAgent({ fileName, errors, folder, omitted }: Input): string {
  const inFolder = folder !== undefined && fileName === `${folder}/${BOARD_IN_FOLDER}`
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
    inFolder
      ? `Anatomy did not open ${BOARD_IN_FOLDER} in the watched folder "${oneLine(folder)}". ${count}`
      : `Anatomy did not open ${oneLine(fileName)}. ${count}`,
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
