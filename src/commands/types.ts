import type { IconComponent } from '../icons/Icon'
import type { AppState } from '../app/state'
import type { AppStore, Dispatch } from '../app/store'
import type { UiApi, UiState } from '../app/ui'
import type { WorkspaceApi } from '../app/workspaceContext'
import type { Camera } from '../canvas/cameraContext'
import type { Keys } from './keys'

/** What the shell does itself, because it moves focus or opens a native picker. */
export interface ShellActions {
  /** Back to the board overview. Focus returns to the map element that had it. */
  toBoard(): void
  /** Focus returns to whatever started the walkthrough. */
  closeWalkthrough(): void
  /**
   * Focus returns to whatever started it on Close. `next` plays it from the last step of another walkthrough, so Close
   * gives focus back to whatever started that one. The panel shows the walkthrough, unless it is to `stay` as it is.
   */
  playWalkthrough(id: string, options?: { next?: boolean; stay?: boolean }): void
  /** Plays the first walkthrough of this board as soon as it opens, on the map. */
  playFirstWalkthroughOf(boardId: string): void
  /** Whether the prompt was copied. */
  copyPrompt(): Promise<boolean>
  /** After the place that held focus has gone: focus goes to the target once the panel has changed, or to the panel heading when the target is gone too. */
  keepFocus(target: () => HTMLElement | null | undefined): void
}

/** Everything a command may read or do. `state` and `ui` are the latest, read when the command is asked. */
export interface CommandContext {
  state: AppState
  ui: UiState
  dispatch: Dispatch
  /** The app store, for what must follow the state after the command, such as a toast that closes once history moves on. */
  store?: AppStore
  uiApi: UiApi
  workspace: WorkspaceApi
  shell: ShellActions
  camera: Camera | undefined
}

export type Group = 'Board' | 'Go to' | 'Walkthrough' | 'Selection' | 'Tools' | 'View' | 'Help'

export const GROUP_ORDER: readonly Group[] = ['Board', 'Go to', 'Walkthrough', 'Selection', 'Tools', 'View', 'Help']

export interface Command {
  id: string
  group: Group
  label: string
  /** The label under the heading that names the selection, where the selection is already said. */
  contextLabel?: string
  icon: IconComponent
  /** The first is shown in tooltips and in the menu. Every one of them runs the command. */
  keys?: readonly Keys[]
  /** Other words that find it in the menu. */
  keywords?: readonly string[]
  /** A quiet figure at the row's right, after the label, such as the two parts a connection joins. */
  meta?: string
  /** Hidden commands still answer their keys, but the menu does not list them. */
  visible?(ctx: CommandContext): boolean
  enabled?(ctx: CommandContext): boolean
  /** Whether the command would do anything now. The menu does not list one that would not, but its keys are still taken. */
  available?(ctx: CommandContext): boolean
  /** A check in the menu, such as the tool in use. */
  checked?(ctx: CommandContext): boolean
  /** Not listed in the menu at all, such as the key that opens the menu. */
  unlisted?: boolean
  /** Left out of the shortcut sheet, such as the Escape commands that the sheet shows as one row. */
  sheet?: false
  /** The keys the shortcut sheet prints, when they differ by platform or another listener has one of them. By default it prints `keys`. */
  sheetKeys?(mac: boolean): readonly Keys[]
  /** Listed only once something is typed, such as every part of the board. */
  searchOnly?: boolean
  /** The keys work in a text field too. */
  inFields?: boolean
  /** Holding the key runs it again and again. Only what takes one more step does. */
  repeat?: boolean
  /** `held` says that the key that runs it is held down, and this is one of its repeats. */
  run(ctx: CommandContext, held?: boolean): void
}
