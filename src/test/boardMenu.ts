/** The name of the board in the top bar, which opens the board menu. Its hint says where the board comes from: a folder, a file or an example. */
export function boardMenu(): HTMLElement {
  const button = document.querySelector<HTMLElement>('[data-top-bar] [data-board-menu]')
  if (!button) throw new Error('The top bar has no board name.')
  return button
}
