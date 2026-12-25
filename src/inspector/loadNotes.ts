import { onDemand } from '../app/onDemand'

/**
 * The page of the notes and its foot are a script of their own. The button in the bar asks for it, so the first open has it
 * ready. They are not `lazy` components, which stay empty for a third of a second also when their script is there.
 */
export const notesScript = onDemand<object>(() => import('./NotesPage').then((m) => m.NotesPage))
export const sendFootScript = onDemand<object>(() => import('../app/SendFoot').then((m) => m.SendFoot))
