/**
 * The channels between the window and the main process, named once for both
 * sides. Five of them: the page can ask for the snapshot, ask for a refresh,
 * say which repository is selected, change the configuration (the board's
 * layout, the owners, the lists), and be told of every change. Nothing else
 * crosses.
 */
export const CHANNELS = {
  snapshot: 'ght:snapshot',
  change: 'ght:change',
  refresh: 'ght:refresh',
  focus: 'ght:focus',
  configure: 'ght:configure',
} as const
