import type { ExternalToast } from 'sonner'
import { toast } from './toast'
import { keepScript } from '../cli/script'
import type { WorkspaceApi } from './workspaceContext'

/** The text of the README, the guide, and the schema, which loads here and not with the first script. Empty when it cannot load. */
async function textFiles() {
  try {
    return (await import('./agentReadme')).agentFiles()
  } catch {
    return []
  }
}

/** The bundled `anatomy` tool. It loads on first use, so it never weighs on the first paint. Undefined when it cannot load. */
async function anatomyScript(): Promise<string | undefined> {
  try {
    return (await import('virtual:anatomy-cli')).default
  } catch {
    return undefined
  }
}

/**
 * Writes what an agent needs into `.anatomy/`: the README, the topics in `guide/`, the JSON Schema, and `anatomy.mjs`,
 * which checks a board the way the app does. Each file stays as it is when the user took it over. The script is
 * optional for the agent, so a failure to write it changes nothing else. It does not reject when a script cannot load.
 * It runs on Copy prompt, on Send, and in the background when a folder with a board opens.
 * True when the README, the topics, and the schema are all in the folder.
 */
export async function writeAgentFiles(write: WorkspaceApi['writeFolderFile']): Promise<boolean> {
  // When the text cannot load, its files are skipped, and the caller goes on to what it came for.
  const files = await textFiles()
  const [written] = await Promise.all([
    Promise.all(files.map((file) => write(file.name, file.text, { keep: file.keep }))),
    anatomyScript().then((text) => (text === undefined ? false : write('anatomy.mjs', text, { keep: (existing) => keepScript(existing, text) }))),
  ])
  return written.length > 0 && written.every(Boolean)
}

/**
 * Copy prompt, on the start screen and in the how-to dialog: the prompt goes to the clipboard while the agent files go
 * into the folder, and one message says what happened once both are done. It starts `copy` first, so the clipboard still
 * counts the click. Resolves to whether the prompt was copied, which the caller answers when it was not.
 */
export async function copyPromptAndFiles(copy: Promise<boolean>, write: WorkspaceApi['writeFolderFile'], options: ExternalToast = {}): Promise<boolean> {
  const [copied, written] = await Promise.all([copy, writeAgentFiles(write)])
  if (copied) {
    const same = { id: 'copy-prompt', ...options }
    if (written) {
      toast.clearError(same.id)
      toast('Prompt copied. Agent files added to .anatomy/.', same)
    } else toast.error('Prompt copied. Could not add the agent files to .anatomy/.', same)
  }
  return copied
}
