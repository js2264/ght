/**
 * Drive the real app in headless Chromium and write one PNG per step: the
 * pictures a change to what is on screen is checked by (CLAUDE.md).
 *
 *     npm run dev -- --host 127.0.0.1 --port 5173 &
 *     node scripts/ui-gallery.mjs gallery            # writes gallery/01-commits-light.png …
 *
 * The demo runs **still**, with its clock fixed (`?still&now=…`), so every
 * picture comes out the same twice and *4 min ago* is four minutes ago in all
 * of them. The demo is the development page's only (SPECS §2.2): a build has
 * none, so this runs against `npm run dev`; `GALLERY_URL` points it at another
 * dev server. The steps marked `signedOut` open the page as the site does with
 * no token kept: the sign-in.
 *
 * Every step is taken in both themes. Console errors and failed requests are
 * printed at the end, and make the run exit 1. `GALLERY_ONLY` names the
 * steps to take again, a comma between each, numbered as in the whole run.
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

/**
 * Drag a card by its grip over another card's middle, as a hand would: a first
 * small move starts the drag, the rest of the way goes in steps (Playwright's
 * own `dragTo` jumps, and Chromium starts no drag on a jump).
 */
async function dragCard(page, from, to, release) {
  const grip = await page.locator(`.repo-card[data-key="${from}"] .card-grip`).boundingBox()
  const target = await page.locator(`.repo-card[data-key="${to}"]`).boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + 30, grip.y + 10, { steps: 4 })
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 })
  await page.mouse.move(target.x + target.width / 2 + 4, target.y + target.height / 2, { steps: 2 })
  if (release) await page.mouse.up()
}

/** Each step: a name, a view in the hash, and what to do once the page is up. */
const STEPS = [
  { name: 'commits', hash: 'commits' },
  { name: 'pulls', hash: 'pulls' },
  {
    name: 'pulls-only-open',
    hash: 'pulls',
    async act(page) {
      await page.locator('[data-morph="toggle-open"]').click()
    },
  },
  { name: 'actions', hash: 'actions' },
  { name: 'issues', hash: 'issues' },
  { name: 'releases', hash: 'releases' },
  {
    name: 'selected-columns',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('3')
    },
  },
  {
    name: 'metarepo-selected',
    hash: 'commits/meta:chromosomix',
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
    name: 'tree-branch-shown',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('3')
      await page.locator('.panel-right-3 .graph-branch[data-branch="gh-pages"]').click()
      await page.mouse.move(60, 860)
    },
  },
  {
    name: 'repository-packages',
    hash: 'commits/js2264/HiContacts',
    async act(page) {
      await page.keyboard.press('3')
      await page.locator('.panel-right-4 .packages').scrollIntoViewIfNeeded()
    },
  },
  {
    name: 'drawer',
    hash: 'pulls/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('Backslash')
      await page.locator('.drawer-search').blur()
      await page.locator('.drawer-row[data-key="js2264/plexembler"]').click()
      await page.mouse.move(900, 600)
    },
  },
  {
    name: 'triage-health',
    hash: 'commits',
    async act(page) {
      await page.keyboard.press('1')
      await page.keyboard.press('2')
      await page.keyboard.press('4')
    },
  },
  {
    name: 'drag-into',
    hash: 'commits',
    async act(page) {
      await page.keyboard.press('4')
      await dragCard(page, 'koszullab/metaTOR', 'js2264/metacooler', false)
    },
  },
  {
    name: 'metarepo-made',
    hash: 'commits',
    async act(page) {
      await page.keyboard.press('4')
      await dragCard(page, 'koszullab/metaTOR', 'js2264/metacooler', true)
      await page.waitForSelector('.meta-rename-input')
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
    name: 'refreshing',
    hash: 'actions',
    async act(page) {
      await page.locator('.view-refresh').click()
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
    name: 'settings',
    hash: 'commits',
    async act(page) {
      await page.keyboard.press(',')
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
  {
    name: 'inbox',
    hash: 'pulls',
    async act(page) {
      await page.keyboard.press('n')
    },
  },
  {
    name: 'activity',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('f')
      await page.mouse.move(700, 300)
    },
  },
  {
    name: 'status-instant',
    hash: 'actions',
    async act(page) {
      await page.locator('.status-instant').hover()
    },
  },
  {
    name: 'checks-hover',
    hash: 'commits',
    async act(page) {
      await page.locator('.repo-card[data-key="koszullab/metaTOR"] .checks-mark[data-checks-sha]').first().hover()
      await page.waitForSelector('.checks-card:not([hidden]) .checks-card-row')
    },
  },
  {
    name: 'confirm-merge',
    hash: 'pulls',
    async act(page) {
      const row = page.locator('.repo-card .pull-row:has([data-act="merge"])').first()
      await row.hover()
      await row.locator('[data-act="merge"]').click()
      await page.waitForSelector('.modal-confirm')
    },
  },
  {
    name: 'run-workflow',
    hash: 'actions',
    async act(page) {
      const row = page.locator('.repo-card[data-key="koszullab/metaTOR"] .flow-row', { hasText: 'Release' }).first()
      await row.hover()
      await row.locator('[data-act="dispatch"]').click()
      await page.waitForSelector('.modal-confirm input[aria-label="version"]')
    },
  },
  // The full-window Tree (SPECS §6.6), on the demo's working clone of chromosomix.
  {
    name: 'tree-full',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('3')
      await page.locator('.panel-column-action').click()
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
    },
  },
  {
    name: 'tree-full-menu',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
      const row = page.locator('.tree-row', { hasText: 'Analysis: insulation boundaries' }).first()
      const box = await row.boundingBox()
      await page.mouse.click(box.x + 360, box.y + 14, { button: 'right' })
      await page.waitForSelector('.ctx-menu')
    },
  },
  {
    name: 'tree-full-conflict',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
      const row = page.locator('.tree-row', { hasText: 'Refine on zoom: read the finer rung' }).first()
      const box = await row.boundingBox()
      await page.mouse.click(box.x + 600, box.y + 14, { button: 'right' })
      await page.locator('.ctx-item', { hasText: 'Cherry-pick onto' }).click()
      await page.locator('.modal-panel .btn-primary').click()
      await page.waitForSelector('.clone-operation')
      // The notice it leaves, closed: the picture is of the window.
      for (const close of await page.locator('.toast-close').all()) await close.click()
      await page.mouse.move(700, 860)
    },
  },
  {
    name: 'tree-full-push',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
      await page.locator('.tree-bar [data-git="push"]').click()
      await page.waitForSelector('.modal-panel')
    },
  },
  {
    name: 'tree-full-no-clone',
    hash: 'commits/js2264/chromokit',
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
    },
  },
  {
    name: 'tree-full-narrow',
    hash: 'commits/js2264/chromosomix',
    viewport: { width: 900, height: 760 },
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
    },
  },
  // A commit inspected (SPECS §6.7): every file it changed, and each one's diff.
  {
    name: 'tree-inspect',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
      // A double click on the row, off its subject, which is a link to GitHub.
      await page.locator('.tree-row', { hasText: 'Analysis: insulation boundaries' }).first().locator('.tree-author').dblclick()
      await page.waitForSelector('.diff-table .hljs-keyword')
    },
  },
  {
    name: 'tree-inspect-split',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
      await page.locator('.tree-row', { hasText: 'Pairs QC: the four orientations' }).first().locator('.tree-when').click()
      await page.keyboard.press('Enter')
      await page.waitForSelector('.diff-table .hljs-keyword')
      await page.keyboard.press('s')
      // The lines between the first two hunks, twenty of them shown.
      await page.locator('.diff-gap-button', { hasText: '↓' }).first().click()
      await page.waitForFunction(() => document.querySelectorAll('.diff-gap').length > 0 && document.querySelector('.diff-gap .graph-spin') === null)
      await page.mouse.move(700, 880)
    },
  },
  {
    name: 'tree-inspect-image',
    hash: 'commits/js2264/chromosomix',
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
      await page.locator('.tree-row', { hasText: 'Deck: equal cells whatever' }).first().locator('.tree-when').click()
      await page.keyboard.press('Enter')
      await page.locator('.commit-file[data-file="docs/images/deck.png"]').click()
      await page.waitForSelector('.diff-image img')
    },
  },
  {
    name: 'tree-inspect-narrow',
    hash: 'commits/js2264/chromosomix',
    viewport: { width: 900, height: 760 },
    async act(page) {
      await page.keyboard.press('g')
      await page.waitForSelector('.tree-window:not([hidden]) .tree-row')
      await page.locator('.tree-row', { hasText: 'Analysis: insulation boundaries' }).first().locator('.tree-when').click()
      await page.keyboard.press('Enter')
      await page.waitForSelector('.diff-table .hljs-keyword')
    },
  },
  {
    name: 'settings-clones',
    hash: 'commits',
    async act(page) {
      await page.keyboard.press(',')
      await page.waitForSelector('.settings-folder')
      await page.locator('.settings-folder').scrollIntoViewIfNeeded()
    },
  },
  // The site with no token kept: the sign-in and nothing else (SPECS §2.3).
  { name: 'sign-in', signedOut: true },
  {
    name: 'sign-in-refused',
    signedOut: true,
    viewport: { width: 390, height: 760 },
    async act(page) {
      await page.fill('.gate-input', 'not a token')
      await page.press('.gate-input', 'Enter')
      await page.waitForSelector('.gate-note[data-state="problem"]')
    },
  },
  { name: 'narrow', hash: 'pulls', viewport: { width: 1024, height: 760 } },
  {
    name: 'narrow-inbox',
    hash: 'pulls',
    viewport: { width: 720, height: 760 },
    async act(page) {
      await page.keyboard.press('n')
    },
  },
]

const problems = []
const browser = await chromium.launch()
/** `GALLERY_ONLY=tree-full,settings-clones` takes those steps alone, under the numbers they have in the whole gallery. */
const only = (process.env.GALLERY_ONLY ?? '').split(',').filter((name) => name !== '')
let index = 0
for (const step of STEPS) {
  for (const theme of ['light', 'dark']) {
    index += 1
    if (only.length > 0 && !only.includes(step.name)) continue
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
    // A step signed out opens the page as the site does with no token kept; every other, the demo.
    await page.goto(step.signedOut === true ? `${base}?theme=${theme}` : `${base}?still&now=${NOW}&theme=${theme}#${step.hash}`, { waitUntil: 'networkidle' })
    await page.waitForSelector(step.signedOut === true ? '.gate-input' : '.repo-card')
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
