import { createElement, useEffect, useEffectEvent, useSyncExternalStore, type FunctionComponent } from 'react'
import type { PickerListProps } from '../inspector/PickerList'
import type { OpenMenuListsProps } from './OpenMenuLists'
import type { SendPanelProps } from './SendPanel'
import type { SettingsMenuProps } from './SettingsMenu'
import type { ShortcutsDialogProps } from './ShortcutsDialog'

/**
 * A component on its own script, kept once the script has loaded so that every later render shows it at once.
 * It is not a `lazy` component: a component that suspends shows nothing for about 300 ms even when its script is already
 * there, because React holds back what a Suspense boundary reveals after its fallback, and keys typed in that time are lost.
 */
export interface OnDemand<T extends object> {
  /** Loads the script, once. Resolves to false when the load failed, for example because the local server stopped; the next call tries again. */
  load: () => Promise<boolean>
  /** The loaded component. It renders nothing until its script has loaded. */
  Component: FunctionComponent<T>
  /** Whether the script has loaded. */
  loaded: () => boolean
  subscribe: (listener: () => void) => () => void
}

export function onDemand<T extends object>(importer: () => Promise<FunctionComponent<T>>): OnDemand<T> {
  let component: FunctionComponent<T> | undefined
  let loading: Promise<boolean> | undefined
  const listeners = new Set<() => void>()
  return {
    load: () =>
      (loading ??= importer().then(
        (loaded) => {
          component = loaded
          for (const listener of listeners) listener()
          return true
        },
        () => {
          loading = undefined
          return false
        },
      )),
    Component: (props: T) => (component ? createElement(component, props) : null),
    loaded: () => component !== undefined,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const ignore = () => () => undefined

/**
 * Whether the component can render while it is wanted, loading its script as soon as it is. `onFail` runs when that load
 * fails while the component is still wanted. A script that loads while the component is not wanted causes no render.
 */
export function useOnDemand<T extends object>(script: OnDemand<T>, wanted: boolean, onFail: () => void): boolean {
  const ready = useSyncExternalStore(wanted ? script.subscribe : ignore, () => wanted && script.loaded())
  const fail = useEffectEvent(onFail)
  useEffect(() => {
    if (!wanted || ready) return
    let live = true
    void script.load().then((loaded) => {
      if (!loaded && live) fail()
    })
    return () => {
      live = false
    }
  }, [script, wanted, ready])
  return ready
}

/** The command menu and the search library under it. */
export const commandMenuScript = onDemand<object>(() => import('../commands/CommandMenu').then((m) => m.CommandMenu))

/** The searchable list inside a picker, on the same search library. */
export const pickerListScript = onDemand<PickerListProps>(() => import('../inspector/PickerList').then((m) => m.PickerList))

/** The keyboard shortcut sheet. */
export const shortcutsScript = onDemand<ShortcutsDialogProps>(() => import('./ShortcutsDialog').then((m) => m.ShortcutsDialog))

/** The Settings menu and the menu library under it. A plain button stands in for it until it loads (`SettingsButton`). */
export const settingsMenuScript = onDemand<SettingsMenuProps>(() => import('./SettingsMenu').then((m) => m.SettingsMenu))

/** The lists of the Open menu. */
export const openMenuScript = onDemand<OpenMenuListsProps>(() => import('./OpenMenuLists').then((m) => m.OpenMenuLists))

/** What the Send popover holds. */
export const sendPanelScript = onDemand<SendPanelProps>(() => import('./SendPanel').then((m) => m.SendPanel))

/** Fetches the scripts once the page is idle, so the first Cmd+K, picker, shortcut sheet, or Settings menu shows its content in the same frame. */
export function preloadWhenIdle(): () => void {
  const load = () => {
    void commandMenuScript.load()
    void pickerListScript.load()
    void shortcutsScript.load()
    void settingsMenuScript.load()
    void openMenuScript.load()
    void sendPanelScript.load()
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(load)
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(load, 2000)
  return () => window.clearTimeout(id)
}
