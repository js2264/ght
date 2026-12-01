import { defineConfig } from 'vite'
import base, { defines } from './vite.config'

/**
 * The renderer of the desktop app: the same page, read for a window rather
 * than a site.
 *
 * `./` because the window loads it from `app://ght/` (electron/protocol.ts),
 * whose root is this directory. The target says `desktop`, which is how the
 * page knows to ask the preload's bridge for its data instead of running the
 * demo (src/engine/connect.ts).
 */
export default defineConfig({
  ...base,
  base: './',
  publicDir: false,
  define: defines('desktop'),
  build: {
    ...base.build,
    outDir: 'dist-electron/renderer',
    emptyOutDir: true,
    sourcemap: false,
  },
})
