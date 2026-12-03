/**
 * The command that each control of the bar runs, so that the keys it shows, the command menu and the control are one thing.
 * Settings holds the themes. The command menu is the one command that is not listed inside itself.
 */
export const BAR_COMMANDS = {
  search: 'menu',
  map: 'view.map',
  overview: 'view.overview',
  send: 'send',
  sidebar: 'sidebar.toggle',
  shortcuts: 'shortcuts',
  themes: ['theme.system', 'theme.light', 'theme.dark'],
} as const
