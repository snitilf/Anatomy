import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { putBackInHand } from '../app/inHand'
import { useAppDispatch, useAppStoreApi } from '../app/store'
import { useUiApi } from '../app/ui'
import { useWorkspace } from '../app/workspaceContext'
import { CameraSlotContext } from '../canvas/cameraContext'
import { CommandsContext } from './context'
import { editsText, isSingleKey, matches, sequenceOf, stepSequence, typedKey, type Keys } from './keys'
import { COMMANDS, commandById, isEnabled } from './list'
import { loadedBoardCode } from '../app/boardCode'
import type { Command, CommandContext, ShellActions } from './types'

/** How long the first key of a sequence waits for the second. */
const SEQUENCE_MS = 1200

/** How long a button shows that its key was pressed. */
const PRESSED_MS = 150

/** Every sequence the commands answer to. */
const SEQUENCES: readonly (readonly [Keys, Keys])[] = COMMANDS.flatMap((c) =>
  (c.keys ?? []).flatMap((k) => {
    const pair = sequenceOf(k)
    return pair ? [pair] : []
  }),
)

/** The widgets that take the single keys for themselves. A listbox of the Overview's table does not: its rows have no type-ahead,
 * so C, /, G O and the other shortcuts of the board work from a row, and the page's own keys are handled by the page. */
const OWN_KEYS = 'dialog, [role="dialog"], [role="menu"], [role="listbox"]:not([data-shortcuts]), [data-dismissible], [aria-expanded="true"][aria-haspopup]'

/** Shows a key press on the buttons that stand for its command, with `data-pressed` for a moment. */
function pressedMarks() {
  const timers = new Map<Element, number>()
  const lift = (el: Element) => {
    window.clearTimeout(timers.get(el))
    timers.delete(el)
    el.removeAttribute('data-pressed')
  }
  return {
    show(id: string) {
      for (const el of document.querySelectorAll(`[data-command="${id}"]`)) {
        if ('checkVisibility' in el && !el.checkVisibility()) continue
        window.clearTimeout(timers.get(el))
        el.setAttribute('data-pressed', '')
        timers.set(
          el,
          window.setTimeout(() => lift(el), PRESSED_MS),
        )
      }
    },
    clear: () => [...timers.keys()].forEach(lift),
  }
}

/**
 * Builds the context every command reads, and listens for every shortcut with one `keydown` listener: the one place where
 * a key is given to someone.
 * A single key does nothing while a text field, a dialog, a menu, or a popover has focus.
 * Cmd and Ctrl shortcuts leave text fields alone too, so a field's own undo wins, unless the command says otherwise.
 */
export function CommandsProvider({ shell, children }: { shell: ShellActions; children: ReactNode }) {
  const store = useAppStoreApi()
  const dispatch = useAppDispatch()
  const uiApi = useUiApi()
  const workspace = useWorkspace()
  const camera = useContext(CameraSlotContext)
  const latest = useRef({ workspace, shell })
  useLayoutEffect(() => {
    latest.current = { workspace, shell }
  })

  const context = useCallback(
    (): CommandContext => ({
      state: store.getState(),
      ui: uiApi.store.getState(),
      dispatch,
      store,
      uiApi,
      workspace: latest.current.workspace,
      shell: latest.current.shell,
      camera: camera.get(),
    }),
    [store, dispatch, uiApi, camera],
  )

  const run = useCallback(
    (command: Command) => {
      const ctx = context()
      if (isEnabled(command, ctx)) command.run(ctx)
    },
    [context],
  )

  const [pressed] = useState(pressedMarks)
  const press = useCallback(
    (id: string) => {
      pressed.show(id)
      run(commandById(id))
    },
    [pressed, run],
  )

  // A walk step keeps its trail. A selection made any other way starts the walk over.
  useEffect(
    () => store.subscribe((state, before) => (state.selection !== before.selection ? loadedBoardCode()?.noteSelection(state.selection) : undefined)),
    [store],
  )

  // The first key of a sequence such as G then O, and when it was typed.
  const armed = useRef<{ key: string; at: number } | undefined>(undefined)

  useEffect(() => {
    const take = (event: KeyboardEvent) => {
      event.preventDefault()
      // The map must not also act on the key, such as an arrow key that would move the focused card.
      event.stopPropagation()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      // A thing in hand goes back first, also while a field or a menu has focus.
      if (event.key === 'Escape' && putBackInHand()) return take(event)
      // A modal dialog owns every key, also while focus is on nothing.
      if (document.querySelector('dialog[open]')) {
        // Save must not open the browser's "Save page" either.
        if (matches('Mod+S', event)) event.preventDefault()
        return
      }
      const target = event.target as Element | null
      const inField = editsText(target)
      const inOwn = target instanceof Element && target.closest(OWN_KEYS) !== null
      const ctx = context()
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
      const waiting = armed.current
      armed.current = undefined
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey
      const typed = typedKey(event)
      if (plain && !inField && !inOwn && typed.length === 1 && ctx.state.board) {
        const waited = waiting && Date.now() - waiting.at < SEQUENCE_MS ? waiting.key : undefined
        const step = stepSequence(waited, typed, SEQUENCES)
        if (step.action !== 'pass') {
          take(event)
          // Holding the first key neither completes a sequence nor starts its wait again.
          if (event.repeat && step.action === 'arm') armed.current = waiting
          else if (step.action === 'arm') armed.current = { key: step.key, at: Date.now() }
          else if (step.action === 'run') {
            // A sequence whose view is already in front does nothing.
            const command = COMMANDS.find((c) => c.keys?.includes(step.sequence.join(' ')) && isEnabled(c, ctx))
            if (command) {
              pressed.show(command.id)
              command.run(ctx)
            }
          }
          return
        }
      }
      for (const command of COMMANDS) {
        const keys = command.keys?.find((k) => matches(k, event))
        if (!keys) continue
        if (inField && !command.inFields) continue
        if (inOwn && !command.inFields && (isSingleKey(keys) || target?.closest('dialog, [role="dialog"]'))) continue
        // Tabs and radio buttons move with the arrow keys. The letter shortcuts still work from them.
        if (event.key.startsWith('Arrow') && target?.closest('[role="tablist"], [role="radiogroup"]')) continue
        if (!isEnabled(command, ctx)) continue
        // A held key repeats only what takes one more step each time.
        if (event.repeat && !command.repeat) return take(event)
        // Escape goes on once its command has run, so an open tooltip closes with the same press.
        if (event.key === 'Escape') event.preventDefault()
        else take(event)
        pressed.show(command.id)
        command.run(ctx, event.repeat)
        return
      }
    }
    // Capture on the document: after the map's own capture on the window, which takes Escape while a card is held,
    // and before a focused card, which would move on an arrow key.
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      pressed.clear()
    }
  }, [context, pressed])

  const api = useMemo(() => ({ context, run, press }), [context, run, press])
  return <CommandsContext.Provider value={api}>{children}</CommandsContext.Provider>
}
