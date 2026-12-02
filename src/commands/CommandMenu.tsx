import { Command as Cmdk } from 'cmdk'
import { Check } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { focusInstead } from '../app/drawerFocus'
import { Kbd } from '../app/Kbd'
import { useAppStore, useAppStoreApi } from '../app/store'
import { useUi, useUiApi } from '../app/ui'
import { usePhone } from '../app/usePhone'
import { formatKeys } from './keys'
import { boardCommands, COMMANDS, isEnabled, isListed } from './list'
import { useCommands } from './context'
import styles from './CommandMenu.module.css'
import { SELECTION_COMMANDS, selectionName } from './selectionSection'
import { GROUP_ORDER, type Command, type CommandContext } from './types'

function Row({
  command,
  ctx,
  onRun,
  phone,
  inContext = false,
}: {
  command: Command
  ctx: CommandContext
  onRun: (c: Command) => void
  phone: boolean
  inContext?: boolean
}) {
  const Icon = command.icon
  // A phone has no keys to press.
  const keys = phone ? undefined : command.keys?.[0]
  const checked = command.checked?.(ctx) ?? false
  return (
    <Cmdk.Item
      className={styles.item}
      value={command.id}
      keywords={[command.label, command.contextLabel ?? '', command.meta ?? '', ...(command.keywords ?? [])]}
      disabled={!isEnabled(command, ctx)}
      onSelect={() => onRun(command)}
    >
      <Icon className={styles.icon} size={16} strokeWidth={1.5} aria-hidden="true" />
      <span className={styles.label}>{inContext ? (command.contextLabel ?? command.label) : command.label}</span>
      {command.meta && (
        <span className={styles.meta} title={command.meta}>
          {command.meta}
        </span>
      )}
      {checked && (
        <>
          <Check className={styles.check} size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="sr-only">, in use</span>
        </>
      )}
      {keys && <Kbd className={styles.keys}>{formatKeys(keys)}</Kbd>}
    </Cmdk.Item>
  )
}

/** Matches on the label and keywords only, never on the internal ID that cmdk keeps as the value. */
function filter(_value: string, search: string, keywords?: string[]): number {
  const words = search.toLowerCase().trim().split(/\s+/)
  const text = (keywords ?? []).join(' ').toLowerCase()
  if (words.every((w) => text.includes(w))) return text.startsWith(words[0] ?? '') ? 1 : 0.6
  return 0
}

/** How long focus waits for the sidebar to show the chosen item, before it goes to the item on the map. */
const FOCUS_WAIT_MS = 600

/**
 * After a part or a connection is picked by name, focus goes to what now describes it: the heading of the sidebar (the
 * sheet on a phone), or the item on the map when that heading does not come on screen. A menu opened from the keyboard
 * has no control to give focus back to, so focus would otherwise fall to the page and the next Tab would start from the top.
 * The panel renders the new selection a few frames later, and a phone raises its sheet, so the heading is waited for.
 */
function focusChosen(id: string | undefined, since = performance.now()) {
  const active = document.activeElement
  if (active && active !== document.body) return
  // The sidebar is an aside on a wide screen and the sheet on a phone. Its heading counts only while it is on screen.
  const heading = document.querySelector<HTMLElement>('[aria-label="Sidebar"]:not([inert]) h2[tabindex="-1"]')
  const box = heading?.getBoundingClientRect()
  const shown = box !== undefined && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight
  const late = performance.now() - since > FOCUS_WAIT_MS
  if (shown) heading?.focus({ preventScroll: true })
  else if (late && id !== undefined)
    document
      .querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"], .react-flow__edge[data-id="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true })
  // Checked again on the next frame: the heading can be replaced as the panel renders, which drops focus to the page.
  if (performance.now() - since < FOCUS_WAIT_MS * 2) requestAnimationFrame(() => focusChosen(id, since))
}

/**
 * A menu closed with no command run gives focus back to the control that had it when it opened, as it stands now. The dialog does
 * that itself, but not for a note box that was redrawn under it, and then the focus falls to the page. When that control is gone,
 * focus goes to the same places as after Escape in the note box.
 */
function useReturnFocus(ran: { current: boolean }) {
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))
  useEffect(
    () => () => {
      if (ran.current) return
      // After the dialog has given focus back, so only focus that is still lost is moved.
      setTimeout(() => {
        const active = document.activeElement
        if (active && active !== document.body) return
        if (opener?.isConnected && !opener.closest('[inert]')) opener.focus({ preventScroll: true })
        else focusInstead({ fromDrawer: Boolean(opener?.closest('[aria-label="Sidebar"]')) })
      }, 0)
    },
    [opener, ran],
  )
}

function MenuBody({ onClose }: { onClose: () => void }) {
  const ran = useRef(false)
  useReturnFocus(ran)
  const { context, run } = useCommands()
  const store = useAppStoreApi()
  const [search, setSearch] = useState('')
  // Read here, once for the menu, so a resize across phone width while it is open lists the commands again.
  const phone = usePhone()
  // The menu reads the state as it opens, and again when it changes under it, such as a command that was run a frame ago.
  const state = useAppStore((s) => s)
  const ctx = useMemo(() => ({ ...context(), state }), [context, state])
  const all = useMemo(() => [...COMMANDS.filter((c) => !c.unlisted), ...boardCommands(ctx)], [ctx])
  const typing = search.trim() !== ''
  const name = selectionName(ctx)
  // What can be done with the selection comes first, once. The rest of the menu leaves those commands out.
  const here = name === undefined ? [] : SELECTION_COMMANDS.flatMap((id) => all.filter((c) => c.id === id && isEnabled(c, ctx) && isListed(c, ctx)))
  const shown = all.filter(
    (c) => isListed(c, ctx) && (typing || !c.searchOnly) && !(name !== undefined && (SELECTION_COMMANDS as readonly string[]).includes(c.id)),
  )
  const go = (command: Command) => {
    ran.current = true
    onClose()
    // After the dialog has given focus back, so a command that moves focus keeps it.
    requestAnimationFrame(() => {
      run(command)
      if (command.group === 'Go to') {
        const chosen = store.getState().selection
        // A frame later, once the panel shows the chosen item rather than what was there before.
        requestAnimationFrame(() => focusChosen(chosen && chosen.type !== 'board' ? chosen.id : undefined))
      }
    })
  }
  return (
    <>
      <Cmdk.Input className={styles.input} name="command-search" value={search} onValueChange={setSearch} placeholder="Type a command or search parts" />
      <Cmdk.List className={styles.list}>
        <Cmdk.Empty className={styles.empty}>Nothing matches "{search.trim()}".</Cmdk.Empty>
        {name !== undefined && here.length > 0 && (
          <Cmdk.Group heading={name} className={styles.group} data-selection="">
            {here.map((c) => (
              <Row key={c.id} command={c} ctx={ctx} onRun={go} phone={phone} inContext />
            ))}
          </Cmdk.Group>
        )}
        {GROUP_ORDER.map((group) => {
          const rows = shown.filter((c) => c.group === group)
          if (rows.length === 0) return null
          return (
            <Cmdk.Group key={group} heading={group} className={styles.group}>
              {rows.map((c) => (
                <Row key={c.id} command={c} ctx={ctx} onRun={go} phone={phone} />
              ))}
            </Cmdk.Group>
          )
        })}
      </Cmdk.List>
    </>
  )
}

/** Every command, and every part and connection by name. It opens with no motion: it is used many times a day. */
export function CommandMenu() {
  const open = useUi((u) => u.menuOpen)
  const ui = useUiApi()
  return (
    <Cmdk.Dialog
      open={open}
      onOpenChange={ui.setMenuOpen}
      label="Command menu"
      filter={filter}
      loop
      overlayClassName={styles.overlay ?? ''}
      contentClassName={styles.dialog ?? ''}
      className={styles.root}
    >
      {open && <MenuBody onClose={() => ui.setMenuOpen(false)} />}
    </Cmdk.Dialog>
  )
}
