import { parseBoard } from '../board/validate'
import { LESSON_IDS } from '../lessons/catalog'
import { openTooLargeMessage, parseOpenedFile } from '../layer/files'
import type { Action } from './state'

/** Turns the text of a file into the action that opens it, or the action that reports why it could not open. */
export function openFromText(fileName: string, text: string): Action {
  const opened = parseOpenedFile(text)
  if (!opened.ok) return { type: 'openFailed', fileName, errors: opened.errors, ...(opened.omitted === undefined ? {} : { omitted: opened.omitted }) }
  // The file parser does not know which lessons this app has. Re-run the board check that does.
  const checked = parseBoard(JSON.stringify(opened.board), { knownLessons: LESSON_IDS })
  const warnings = checked.ok ? checked.warnings : opened.warnings
  return opened.kind === 'export'
    ? { type: 'boardOpened', board: opened.board, layer: opened.layer, warnings }
    : { type: 'boardOpened', board: opened.board, warnings }
}

export async function readFileText(file: File): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  // The size is known without reading, so a huge file is refused before its content is loaded.
  const tooLarge = openTooLargeMessage(file.size)
  if (tooLarge) return { ok: false, message: tooLarge }
  try {
    return { ok: true, text: await file.text() }
  } catch {
    return { ok: false, message: 'The file could not be read.' }
  }
}
