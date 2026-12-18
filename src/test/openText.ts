/** The way into the page that `PickAgain` holds, for a test that opens board text while a page is up. */
export const opener = { open: (_fileName: string, _text: string) => {} }

/** Opens the text of a bare board, as an example is opened. The page must hold `PickAgain`. */
export function openBoardText(text: string, name = 'board.json') {
  opener.open(name, text)
}
