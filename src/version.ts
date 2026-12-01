/**
 * What this build is: three facts baked in by vite.config.ts.
 *
 * The version from package.json, the short commit and that commit's date —
 * the *commit's* date, not the build's, so rebuilding the same source never
 * makes a bundle that claims to be newer than the one beside it. They are in
 * About and on the status bar, and the commit is how the version picker finds
 * which published build is the one running (src/versions.ts).
 */

declare const __APP_VERSION__: string
declare const __APP_HOMEPAGE__: string
declare const __APP_COMMIT__: string
declare const __APP_COMMIT_DATE__: string
declare const __APP_TARGET__: string
declare const __APP_API__: string

export const VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0-dev'
export const COMMIT: string = typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : ''
export const COMMIT_DATE: string = typeof __APP_COMMIT_DATE__ === 'string' ? __APP_COMMIT_DATE__ : ''
export const HOMEPAGE: string = typeof __APP_HOMEPAGE__ === 'string' ? __APP_HOMEPAGE__ : ''

/**
 * Which build this is: `web` for the site, its archived copies and its
 * previews; `desktop` for the Electron window; `server` for the page
 * `ght serve` hands a browser.
 */
export const TARGET: 'web' | 'desktop' | 'server' =
  typeof __APP_TARGET__ === 'string' && (__APP_TARGET__ === 'desktop' || __APP_TARGET__ === 'server') ? __APP_TARGET__ : 'web'

/** `server` when `npm run dev` was started with `GHT_API`, so the dev page reads a running `ght serve`. */
export const DEV_API: string = typeof __APP_API__ === 'string' ? __APP_API__ : ''

export const REPO_URL = 'https://github.com/js2264/ght'

/** One line: `0.1.0 · a1b2c3d · 2026-12-01 · desktop`. */
export function buildLine(): string {
  return [VERSION, COMMIT, COMMIT_DATE, TARGET === 'web' ? '' : TARGET].filter((part) => part !== '').join(' · ')
}
