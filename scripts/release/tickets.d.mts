export interface TicketStore {
  /** Writes a ticket for a folder and returns its id. */
  issue: (path: string) => Promise<string>
  /** The folder of a ticket. Works once, and for 5 minutes. */
  claim: (id: string) => Promise<string | undefined>
  /** Removes the ticket files that are too old to be claimed. */
  sweep: () => Promise<void>
}

export function ticketStore(homeDir: string): TicketStore
