/**
 * The channels between the window and the main process, named once for both
 * sides. Seven of them: the page can ask for the snapshot, ask for a
 * refresh, say which repository is selected, change the configuration (the
 * board's layout, the owners, the lists, the folder for working clones), ask
 * for an action (SPECS §3.8, §3.9, answered with what happened), ask the
 * reader to choose a folder (the system's own dialog, answered with its path
 * or nothing), and be told of every change. Nothing else crosses.
 */
export const CHANNELS = {
  snapshot: 'ght:snapshot',
  change: 'ght:change',
  refresh: 'ght:refresh',
  focus: 'ght:focus',
  configure: 'ght:configure',
  act: 'ght:act',
  chooseFolder: 'ght:choose-folder',
} as const
