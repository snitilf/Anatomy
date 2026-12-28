import type { SpawnOptions } from 'node:child_process'
import type { PlatformPath } from 'node:path'

/** The text without control characters, so it is safe in a terminal. */
export function plain(text: string): string

/** What the user types to run the copy of the command in this folder. */
export function commandOf(folder: string, platform?: string): string

/** The message for a Node version that is too old. */
export function nodeProblem(version: string): string | undefined

export type Words = { action: 'start'; here: boolean; open: boolean } | { action: 'stop' | 'status' | 'help' | 'version' } | { problem: string }

/** What the words after `anatomy` ask for. `isFolder` says whether a word names a folder. `platform` decides how a path is quoted. */
export function readWords(words: readonly string[], isFolder: (word: string) => boolean, platform?: NodeJS.Platform): Words

export interface ProjectLook {
  /** `--here`: the current folder and none above it. */
  here: boolean
  /** The home folder. */
  user: string
  isFolder: (path: string) => boolean
  exists: (path: string) => boolean
  /** Whether this user owns a `.anatomy` or a `.git` itself, and not what a link points to. */
  isMine: (marker: string) => boolean
  paths?: PlatformPath
}

/** The project folder of a current folder, or the message that refuses it. */
export function projectFolder(cwd: string, look: ProjectLook): { path: string } | { problem: string }

/** Whether a browser of this user can open on this computer. */
export function mayOpen(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean

/** The program that opens an address in the browser, with its argument list. */
export function openerFor(platform: NodeJS.Platform, address: string): { command: string; args: string[] }

/** The program that starts the background server, with its argument list. */
export function serverSpawn(port: number, homeDir: string, env: NodeJS.ProcessEnv): { command: string; args: string[]; options: SpawnOptions }
