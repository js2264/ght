import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig, type UserConfig } from 'vite'

/**
 * The site build: what GitHub Pages serves at the root, on recorded data.
 *
 * Every other build — the archived copies and previews (vite.pinned.config.ts),
 * the desktop renderer (vite.desktop.config.ts), the server's page
 * (vite.server.config.ts) — spreads this one and changes only what being that
 * build means: a base, an output directory, a target. One source, read four
 * ways, never edited for one of them (SPECS §8).
 */

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version?: string
  homepage?: string
}

/**
 * Ask git one question, or give up quietly.
 *
 * A build from a source tarball has no repository to ask, and a build that
 * refused to run because it could not name its commit would be a worse trade
 * than an About dialog that says a little less. `execFileSync`, no shell.
 */
function git(args: string[]): string {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

export const VERSION = pkg.version ?? '0.0.0'
export const COMMIT = git(['rev-parse', '--short', 'HEAD'])

/**
 * Where `npm run dev` sends the page's `/api` requests, when it sends them
 * anywhere: `GHT_API=http://127.0.0.1:7337 npm run dev` drives the page off a
 * running `ght serve`, so the real engine can be developed against with Vite's
 * reload. Without it the dev page runs the demo engine, like the site.
 */
const API = process.env.GHT_API ?? ''

export function defines(target: 'web' | 'desktop' | 'server'): Record<string, string> {
  return {
    __APP_VERSION__: JSON.stringify(VERSION),
    __APP_HOMEPAGE__: JSON.stringify(pkg.homepage ?? ''),
    __APP_COMMIT__: JSON.stringify(COMMIT),
    __APP_COMMIT_DATE__: JSON.stringify(git(['log', '-1', '--format=%cs'])),
    __APP_TARGET__: JSON.stringify(target),
    __APP_API__: JSON.stringify(target === 'web' && API !== '' ? 'server' : ''),
  }
}

const config: UserConfig = {
  base: process.env.BASE_PATH ?? '/',
  define: defines('web'),
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      // The demo is the development page's only (SPECS §2.2): no build runs it, so none keeps it.
      // Its modules make their sample data at load, which Rollup would otherwise keep as side effects.
      treeshake: { moduleSideEffects: (id) => !id.includes('/src/demo/') },
    },
  },
  server: {
    proxy: API === '' ? undefined : { '/api': { target: API, changeOrigin: false } },
  },
}

export default defineConfig(config)
