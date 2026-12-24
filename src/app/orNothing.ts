import { lazy, type ComponentType } from 'react'

/**
 * `lazy` for a script the page does without, such as the drawing on a card: when the script fails, it shows nothing.
 * A reload or a move to another page cuts a load off, and a `lazy` load that rejects is logged as an error of the app.
 * A script the user asked for is not one of these: its failure is shown to the user.
 */
export function lazyOrNothing<P extends object>(load: () => Promise<ComponentType<P>>) {
  return lazy(async () => ({ default: await load().catch((): ComponentType<P> => () => null) }))
}
