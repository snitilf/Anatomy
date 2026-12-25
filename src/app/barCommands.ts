/**
 * The command that each control of the bar runs, so that the keys it shows, the command menu and the control are one thing.
 * The command menu is the one command that is not listed inside itself.
 */
export const BAR_COMMANDS = {
  search: 'menu',
  map: 'view.map',
  overview: 'view.overview',
  notes: 'goto.notes',
  sidebar: 'sidebar.toggle',
} as const
