/**
 * The window's own scheme, `app://ght/`, and what it may serve.
 *
 * A page loaded from `file://` would share an origin with every file on the
 * disk; one served from its own standard, secure scheme has an origin of its
 * own, a Content-Security-Policy, and can load nothing it was not built with.
 */

import { extname, join, normalize, sep } from 'node:path'

export const APP_SCHEME = 'app'
export const APP_ORIGIN = 'app://ght'
export const APP_INDEX = `${APP_ORIGIN}/index.html`

/** Avatars come from GitHub; everything else is the app's own. */
export const CSP = [
  "default-src 'self'",
  "img-src 'self' data: https://avatars.githubusercontent.com https://github.com",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ')

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
}

export function contentType(file: string): string {
  return TYPES[extname(file)] ?? 'application/octet-stream'
}

/** The file a path names under the root, or `null` for a path that climbs out of it. */
export function resolveInside(root: string, pathname: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const file = normalize(join(root, decoded))
  return file.startsWith(root.endsWith(sep) ? root : `${root}${sep}`) ? file : null
}
