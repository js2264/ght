/**
 * Assert the shape of the desktop build before anything packs it.
 *
 * Every way it goes wrong is silent until a .dmg is opened: a renderer built
 * for the site's absolute base is a blank window, a preload that requires a
 * file is a window with no data, and a bundle left without its main entry is
 * an app that does not start. So the shape is checked here, by name.
 */

import { existsSync, readFileSync } from 'node:fs'

const problems = []
const need = ['dist-electron/main/main.cjs', 'dist-electron/main/preload.cjs', 'dist-electron/renderer/index.html']
for (const file of need) if (!existsSync(file)) problems.push(`missing ${file}`)

if (existsSync('dist-electron/renderer/index.html')) {
  const html = readFileSync('dist-electron/renderer/index.html', 'utf8')
  if (/(src|href)="\/assets\//.test(html)) problems.push('the renderer names its assets from the root (/assets/…): it was built for the site, not for app://ght/')
  if (!/(src|href)="\.\/assets\//.test(html)) problems.push('the renderer names no ./assets/ file')
}

if (existsSync('dist-electron/main/preload.cjs')) {
  const preload = readFileSync('dist-electron/main/preload.cjs', 'utf8')
  const required = [...preload.matchAll(/require\(["']([^"']+)["']\)/g)].map((match) => match[1])
  const other = required.filter((name) => name !== 'electron')
  if (other.length > 0) problems.push(`the preload requires ${other.join(', ')}: a sandboxed preload can require electron alone`)
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
if (pkg.main !== 'dist-electron/main/main.cjs') problems.push(`package.json's main is ${pkg.main}, not dist-electron/main/main.cjs`)

if (problems.length > 0) {
  process.stderr.write(`check-desktop-build:\n  ${problems.join('\n  ')}\n`)
  process.exit(1)
}
process.stdout.write('check-desktop-build: the main process, the preload and the renderer are in place\n')
