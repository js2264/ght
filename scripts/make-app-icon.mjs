/**
 * Draw the app's icon, build/icon.png (1024 × 1024), from its mark.
 *
 *     npm run icons:app
 *
 * The mark is the one the header and the favicon carry — two lanes of a commit
 * graph, one branching off and coming back, on chromokit's dark plate — drawn
 * at the size electron-builder derives every platform's icon from. Rendered by
 * the headless Chromium Playwright brings, so it needs nothing else; the PNG is
 * committed, being a build input, and a fresh clone or a CI runner builds
 * without running this.
 */

import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'

const require = createRequire(import.meta.url)
let chromium
try {
  ;({ chromium } = require('playwright'))
} catch {
  ;({ chromium } = require('/opt/node-tools/node_modules/playwright'))
}

// The macOS icon grid: the plate is 824 of 1024, centred, with the system's
// corner radius, and a soft shadow below it.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000" flood-opacity="0.35"/>
    </filter>
    <linearGradient id="plate" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#232529"/>
      <stop offset="1" stop-color="#131416"/>
    </linearGradient>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#plate)" filter="url(#shadow)"/>
  <g transform="translate(100 100) scale(12.875)">
    <path d="M22 14v36M22 24c0 8 20 6 20 16v10" fill="none" stroke="#6ba4e8" stroke-width="5" stroke-linecap="round"/>
    <circle cx="22" cy="18" r="5" fill="#17181a" stroke="#ffffff" stroke-width="4"/>
    <circle cx="42" cy="46" r="5" fill="#17181a" stroke="#fe7ca1" stroke-width="4"/>
  </g>
</svg>`

mkdirSync('build', { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 })
await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`)
await page.locator('svg').screenshot({ path: 'build/icon.png', omitBackground: true })
await browser.close()
process.stdout.write('make-app-icon: build/icon.png\n')
