/**
 * Assert the shape of a pinned build (`npm run build:pinned`) before it is
 * archived: every way it can go wrong is silent and late, because an archived
 * build is the one nobody opens for months.
 *
 * - its page names its assets under PINNED_BASE, not under the site's root —
 *   built for the wrong base, it is a blank page at its own address;
 * - it carries no source maps, which would be most of each copy's size;
 * - and nothing from `public/`, which nothing archived wants twenty times.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = 'dist-pinned'
const base = process.env.PINNED_BASE ?? ''
const problems = []

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

if (!existsSync(join(ROOT, 'index.html'))) {
  problems.push(`${ROOT}/index.html is missing`)
} else {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8')
  const assets = [...html.matchAll(/(?:src|href)="([^"]+\/assets\/[^"]+)"/g)].map((match) => match[1])
  if (assets.length === 0) problems.push('the page names no asset')
  for (const asset of assets) if (!asset.startsWith(base)) problems.push(`${asset} is not under ${base}`)
  const files = walk(ROOT).map((path) => relative(ROOT, path))
  for (const file of files) {
    if (file.endsWith('.map')) problems.push(`${file}: a source map in an archived copy`)
    if (!file.startsWith('assets/') && file !== 'index.html') problems.push(`${file}: not part of the page (public/ must not be copied)`)
  }
  const size = walk(ROOT).reduce((sum, path) => sum + statSync(path).size, 0)
  process.stdout.write(`check-pinned-build: ${files.length} files, ${(size / 1e6).toFixed(2)} MB, built for ${base}\n`)
}

if (problems.length > 0) {
  process.stderr.write(`check-pinned-build:\n  ${problems.join('\n  ')}\n`)
  process.exit(1)
}
