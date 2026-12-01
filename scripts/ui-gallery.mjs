/**
 * Drive the real app in headless Chromium and write one PNG per step: the
 * pictures a change to what is on screen is checked by (CLAUDE.md).
 *
 *     npm run dev -- --host 127.0.0.1 --port 5173 &
 *     node scripts/ui-gallery.mjs gallery            # writes gallery/01-commits-light.png …
 *
 * The demo runs **still**, with its clock fixed (`?still&now=…`), so every
 * picture comes out the same twice and *4 min ago* is four minutes ago in all
 * of them. `GALLERY_URL` points it at another server — a `vite preview` of a
 * build, or a preview's address.
 *
 * Every step is taken in both themes. Console errors and failed requests are
 * printed at the end, and make the run exit 1.
 */

import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
let chromium
try {
  ;({ chromium } = require('playwright'))
} catch {
  ;({ chromium } = require('/opt/node-tools/node_modules/playwright'))
}

const out = process.argv[2] ?? 'gallery'
const base = process.env.GALLERY_URL ?? 'http://127.0.0.1:5173/'
const NOW = '2026-12-01T16:00:00Z'
mkdirSync(out, { recursive: true })

/** Each step: a name, a view in the hash, and what to do once the page is up. */
const STEPS = [
  { name: 'commits', hash: 'commits' },
  { name: 'pulls', hash: 'pulls' },
  { name: 'actions', hash: 'actions' },
  {
    name: 'selected-columns',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('3')
    },
  },
  {
    name: 'actions-selected',
    hash: 'actions/koszullab/metaTOR',
    async act(page) {
      await page.keyboard.press('3')
    },
  },
  {
    name: 'drawer',
    hash: 'pulls/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('Backslash')
      await page.locator('.drawer-search').blur()
    },
  },
  {
    name: 'reserved-columns',
    hash: 'commits',
    async act(page) {
      await page.keyboard.press('1')
      await page.keyboard.press('2')
      await page.keyboard.press('4')
    },
  },
  {
    name: 'bots-open',
    hash: 'pulls',
    async act(page) {
      await page.locator('.repo-card[data-key="js2264/metacooler"] .bot-summary').click()
    },
  },
  {
    name: 'compact',
    hash: 'actions',
    async act(page) {
      await page.locator('.view-bar button[aria-label="Compact cards"]').click()
      await page.keyboard.press('4')
    },
  },
  {
    name: 'palette',
    hash: 'commits',
    async act(page) {
      await page.keyboard.press('Control+k')
      await page.keyboard.type('meta')
    },
  },
  {
    name: 'shortcuts',
    hash: 'commits',
    async act(page) {
      await page.keyboard.press('?')
    },
  },
  {
    name: 'about',
    hash: 'commits',
    async act(page) {
      await page.locator('button[aria-label="About ght"]').click()
    },
  },
  {
    name: 'status-budget',
    hash: 'actions',
    async act(page) {
      await page.locator('.status-connection').hover()
    },
  },
  { name: 'narrow', hash: 'pulls', viewport: { width: 1024, height: 760 } },
]

const problems = []
const browser = await chromium.launch()
let index = 0
for (const step of STEPS) {
  for (const theme of ['light', 'dark']) {
    index += 1
    const context = await browser.newContext({
      viewport: step.viewport ?? { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: theme,
    })
    // Every column starts from its default, whatever the last step left.
    const page = await context.newPage()
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`${step.name}/${theme}: ${message.text()}`)
    })
    page.on('pageerror', (error) => problems.push(`${step.name}/${theme}: ${error.message}`))
    page.on('requestfailed', (request) => problems.push(`${step.name}/${theme}: ${request.url()} ${request.failure()?.errorText ?? ''}`))
    await page.goto(`${base}?still&now=${NOW}&theme=${theme}#${step.hash}`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.repo-card')
    if (step.act !== undefined) await step.act(page)
    await page.waitForTimeout(350)
    const file = join(out, `${String(index).padStart(2, '0')}-${step.name}-${theme}.png`)
    await page.screenshot({ path: file })
    process.stdout.write(`${file}\n`)
    await context.close()
  }
}
await browser.close()

if (problems.length > 0) {
  process.stderr.write(`\n${problems.length} problem(s):\n${problems.join('\n')}\n`)
  process.exit(1)
}
