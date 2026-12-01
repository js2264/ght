import { defineConfig } from 'vite'
import base, { defines } from './vite.config'

/**
 * The page `ght serve` hands a browser tab: the same page again, whose target
 * says `server`, so it reads its data from the server's `/api` rather than
 * from the demo.
 */
export default defineConfig({
  ...base,
  base: '/',
  publicDir: false,
  define: defines('server'),
  build: {
    ...base.build,
    outDir: 'dist-server/app',
    emptyOutDir: true,
    sourcemap: false,
  },
})
