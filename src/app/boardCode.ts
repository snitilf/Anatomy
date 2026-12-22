import type * as Script from './boardScript'

/**
 * Everything that works on an open board: the rules of a board and of the layer, the files of a folder, and the parts of the
 * screen that show only with a board. It is one script, so the start screen does not carry any of it. Its types only are imported
 * here; the script itself is loaded by `loadBoardCode`.
 */
export type BoardCode = typeof Script

/** On its own, because the build puts a chain on an import inside its preload step, where a stylesheet that fails is never seen by the chain. */
const importScript = () => import('./boardScript')

let loaded: BoardCode | undefined
let loading: Promise<BoardCode> | undefined

/**
 * Loads the board code once. After a load that failed, for example because the local server stopped, the next call tries again.
 * A board is never in the state before this has resolved, so what the screen shows with a board may call `boardCode()`.
 */
export function loadBoardCode(): Promise<BoardCode> {
  return (loading ??= importScript().then(
    (script) => (loaded = script),
    (error: unknown) => {
      loading = undefined
      throw error
    },
  ))
}

/** The board code, at once. It throws when it has not loaded, which means a board was opened before `loadBoardCode` resolved. */
export function boardCode(): BoardCode {
  if (!loaded) throw new Error('The board code has not loaded. Wait for loadBoardCode() before a board opens.')
  return loaded
}

/** The board code when it has loaded, or nothing. For a click that must do its first step before anything waits. */
export const loadedBoardCode = (): BoardCode | undefined => loaded
