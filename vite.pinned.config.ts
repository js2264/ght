import { defineConfig } from 'vite'
import base from './vite.config'

/**
 * A copy of one commit's site, built to be served from beside the site rather
 * than at its root: `<base>v/<commit>/` for a push to main that the deploy
 * keeps, `<base>pr/<number>/` for the preview of a pull request
 * (docs/deploy.md, SPECS §8).
 *
 * The base is the whole of the difference, and Vite bakes it into every asset
 * URL — so it is refused rather than guessed. A copy built for the wrong base
 * is a blank page found months later, by whoever opens that version.
 *
 * No `public/`, because nothing in it is wanted twenty times over, and no
 * source maps, which would be most of each copy's size.
 */

const PINNED_BASE = process.env.PINNED_BASE ?? ''
const SHAPE = /^\/(?:[\w.-]+\/)*(?:v\/[0-9a-f]{7,40}|pr\/[1-9][0-9]{0,6})\/$/

if (!SHAPE.test(PINNED_BASE)) {
  throw new Error(
    `PINNED_BASE must look like /<site base>v/<commit>/ or /<site base>pr/<number>/ — got ${JSON.stringify(PINNED_BASE)}. ` +
      'It is the sub-path this copy will be served from, and Vite bakes it into every asset URL, so there is nothing to guess.',
  )
}

export default defineConfig({
  ...base,
  base: PINNED_BASE,
  publicDir: false,
  build: {
    ...base.build,
    outDir: 'dist-pinned',
    emptyOutDir: true,
    sourcemap: false,
  },
})
