/**
 * The channels between the window and the main process, named once for both
 * sides. Four of them: the page can ask for the snapshot, ask for a refresh,
 * say which repository is selected, and be told of every change. Nothing else
 * crosses.
 */
export const CHANNELS = {
  snapshot: 'ght:snapshot',
  change: 'ght:change',
  refresh: 'ght:refresh',
  focus: 'ght:focus',
} as const
