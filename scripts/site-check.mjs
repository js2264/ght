/**
 * The site signed in, in a real browser (SPECS §2.3).
 *
 * The unit tests run the engine on Node, whose `fetch` takes any receiver; a
 * browser's does not, and every request a tab sends to another origin must
 * pass CORS. So this opens the site's build — served as GitHub Pages serves
 * it, by `vite preview` — in Chromium, with api.github.com and the registries
 * answered by a small fake that sends GitHub's own CORS headers, and checks:
 *
 * - the page is the sign-in and nothing else, `?demo` or not: the site's
 *   build has no demo;
 * - a token GitHub refuses is said so, and nothing is kept;
 * - a token pasted signs in at once and the page opens on the board, its
 *   cards filled from "GitHub", Tree read through GraphQL, the views on
 *   their keys — with no error in the page;
 * - every request went out as a tab may send it: no user agent or API
 *   version of ght's own, every header one GitHub's preflight allows;
 * - signing out comes back to the sign-in, with nothing kept.
 *
 *   npm run build && npx vite preview --host 127.0.0.1 --port 4173
 *   node scripts/site-check.mjs            # SITE_URL to point elsewhere
 *
 * `SITE_SHOTS=<dir>` also keeps a picture of each stage.
 */

import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let chromium
try {
  ;({ chromium } = require('playwright'))
} catch {
  ;({ chromium } = require('/opt/node-tools/node_modules/playwright'))
}

const SITE = process.env.SITE_URL ?? 'http://127.0.0.1:4173/'
const SHOTS = process.env.SITE_SHOTS ?? ''
const GOOD = `ghp_${'a1'.repeat(18)}`
const BAD = `ghp_${'b2'.repeat(18)}`

// ---- a small GitHub -------------------------------------------------------

/** What api.github.com answers a preflight with, and exposes on a response. */
const ALLOWED_HEADERS = ['authorization', 'content-type', 'if-match', 'if-modified-since', 'if-none-match', 'if-unmodified-since', 'accept-encoding', 'x-github-otp', 'x-requested-with', 'user-agent', 'graphql-features', 'x-github-next-global-id']
const EXPOSED = 'ETag, Link, Location, Retry-After, X-GitHub-OTP, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Used, X-RateLimit-Resource, X-RateLimit-Reset, X-OAuth-Scopes, X-Accepted-OAuth-Scopes, X-Poll-Interval, X-GitHub-Media-Type, X-GitHub-SSO, X-GitHub-Request-Id, Deprecation, Sunset'
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': EXPOSED }
const RATE = { 'x-ratelimit-resource': 'core', 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4990', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600) }

const sha = (n) => n.toString(16).padStart(40, '0')
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()
const OWNER = 'octo'
const repo = (name, minutes) => ({ name, full_name: `${OWNER}/${name}`, owner: { login: OWNER }, html_url: `https://github.com/${OWNER}/${name}`, description: `The ${name} repository`, default_branch: 'main', pushed_at: ago(minutes), fork: false, archived: false, private: false, permissions: { admin: true, push: true } })
const person = { login: 'a-user', html_url: 'https://github.com/a-user', type: 'User' }

/** src/plot.py as the fake's commits leave it, and the diff that made it. */
const PLOT = ['"""Plots of a contact map."""', '', 'from __future__ import annotations', '', 'import matplotlib.pyplot as plt', '', '', 'def plot(matrix, legend="outside"):', '    """Draw the map, its legend kept on export."""', '    figure, axes = plt.subplots()', '    axes.imshow(matrix, cmap="afmhot_r")', '    if legend:', '        figure.colorbar(axes.images[0], location="right")', '    return figure', '', '', 'def export(figure, path):', '    """Write the figure, legend and all."""', '    figure.savefig(path, bbox_inches="tight")', '    return path', ''].join('\n')
const PLOT_PATCH = ['@@ -5,16 +5,16 @@', ' import matplotlib.pyplot as plt', ' ', ' ', '-def plot(matrix, legend=True):', '-    """Draw the map and its legend."""', '+def plot(matrix, legend="outside"):', '+    """Draw the map, its legend kept on export."""', '     figure, axes = plt.subplots()', '     axes.imshow(matrix, cmap="afmhot_r")', '     if legend:', '-        figure.colorbar(axes.images[0])', '+        figure.colorbar(axes.images[0], location="right")', '     return figure', ' ', ' ', ' def export(figure, path):', '     """Write the figure, legend and all."""', '-    figure.savefig(path)', '+    figure.savefig(path, bbox_inches="tight")', '     return path'].join('\n')

function rest(path) {
  const [, , owner, name] = path.split(/[/?]/)
  const alpha = owner === OWNER && name === 'alpha'
  if (path === '/user') return { login: OWNER, name: 'Octo', type: 'User', html_url: `https://github.com/${OWNER}` }
  if (path.startsWith('/user/repos')) return [repo('alpha', 5), repo('beta', 90)]
  if (path.startsWith('/notifications')) return []
  if (path.startsWith('/search/issues')) return { total_count: 0, items: [] }
  if (/^\/repos\/[^/]+\/[^/]+$/.test(path)) return repo(name, 5)
  if (path.includes('/branches?')) return [{ name: 'main', commit: { sha: sha(alpha ? 3 : 7) } }]
  if (path.includes('/pulls?')) return []
  if (path.includes('/issues?state=open')) return alpha ? [{ number: 7, title: 'Plots lose their legend on export', state: 'open', user: person, labels: [{ name: 'bug', color: 'd73a4a' }], assignees: [], comments: 1, html_url: `https://github.com/${OWNER}/alpha/issues/7`, created_at: ago(600), updated_at: ago(30) }] : []
  if (path.includes('/issues?state=closed')) return []
  if (path.includes('/releases?')) return alpha ? [{ tag_name: 'v1.2.0', name: 'v1.2.0', published_at: ago(3000), created_at: ago(3000), html_url: `https://github.com/${OWNER}/alpha/releases/tag/v1.2.0`, prerelease: false, draft: false }] : []
  if (path.includes('/actions/runs?')) return { total_count: 1, workflow_runs: [{ id: 11, workflow_id: 21, name: 'CI', run_number: 40, status: 'completed', conclusion: 'success', head_branch: 'main', head_sha: sha(3), event: 'push', html_url: `https://github.com/${OWNER}/${name}/actions/runs/11`, created_at: ago(20), updated_at: ago(15), run_started_at: ago(20) }] }
  if (path.includes('/jobs?')) return { total_count: 0, jobs: [] }
  // A commit, in two pages as GitHub splits a large one (`Link`, rel="next"), each file with its diff.
  const one = /^\/repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})(\?page=2)?$/.exec(path)
  if (one !== null) {
    const number = parseInt(one[1], 16)
    const parents = number > 1 ? [{ sha: sha(number - 1), html_url: `https://github.com/${OWNER}/${name}/commit/${sha(number - 1)}` }] : []
    const files = one[2] === undefined ? [{ filename: 'src/plot.py', status: 'modified', additions: 4, deletions: 4, patch: PLOT_PATCH }] : [{ filename: 'docs/plot.md', status: 'added', additions: 3, deletions: 0, patch: '@@ -0,0 +1,3 @@\n+# Plots\n+\n+The legend stays on the figure when it is exported.' }]
    return { sha: one[1], html_url: `https://github.com/${OWNER}/${name}/commit/${one[1]}`, author: { login: OWNER, html_url: `https://github.com/${OWNER}`, type: 'User' }, commit: { message: 'A commit\n\nIts body.', author: { name: 'Octo', date: ago(25) }, committer: { name: 'Octo', date: ago(25) } }, parents, stats: { additions: 7, deletions: 4 }, files }
  }
  // A file as a commit left it: base64 in lines of sixty, as GitHub sends it.
  if (/^\/repos\/[^/]+\/[^/]+\/contents\/src\/plot\.py\?ref=[0-9a-f]{40}$/.test(path)) {
    const bytes = Buffer.from(PLOT)
    return { type: 'file', name: 'plot.py', path: 'src/plot.py', size: bytes.length, encoding: 'base64', content: bytes.toString('base64').replace(/.{60}/g, '$&\n') }
  }
  if (path.includes('/actions/workflows?')) return { total_count: 1, workflows: [{ id: 21, name: 'CI', path: '.github/workflows/ci.yml', state: 'active', html_url: `https://github.com/${OWNER}/${name}/actions/workflows/ci.yml` }] }
  return null
}

function graphql(body) {
  const { query, variables } = JSON.parse(body)
  const name = String(variables?.name ?? '')
  const alpha = name === 'alpha'
  const head = sha(alpha ? 3 : 7)
  const commit = (oid, headline, minutes, parents) => ({ oid, messageHeadline: headline, committedDate: ago(minutes), url: `https://github.com/${OWNER}/${name}/commit/${oid}`, author: { name: 'Octo', user: { login: OWNER } }, parents: { nodes: parents.map((p) => ({ oid: p })) }, statusCheckRollup: { state: 'SUCCESS', contexts: { totalCount: 2, checkRunCountsByState: [{ state: 'SUCCESS', count: 2 }], statusContextCountsByState: [] } } })
  const history = alpha
    ? [commit(sha(3), 'Keep the legend when a plot is exported', 25, [sha(2)]), commit(sha(2), 'Read the bins once', 300, [sha(1)]), commit(sha(1), 'First light', 5000, [])]
    : [commit(sha(7), 'Bump the toolchain', 100, [sha(6)]), commit(sha(6), 'A start', 6000, [])]
  if (query.includes('query Refs')) return { repository: { parent: null, defaultBranchRef: { name: 'main' }, refs: { nodes: [{ name: 'main', compare: { aheadBy: 0, behindBy: 0 }, target: { oid: head, committedDate: history[0].committedDate, history: { nodes: history } } }] } } }
  if (query.includes('query Pulls')) return { repository: { pullRequests: { nodes: [] }, closed: { nodes: [] } } }
  if (query.includes('query Info')) return { repository: { description: `The ${name} repository`, stargazerCount: alpha ? 12 : 3, forkCount: 1, watchers: { totalCount: 2 }, issues: { totalCount: alpha ? 1 : 0 }, pullRequests: { totalCount: 0 }, licenseInfo: { spdxId: 'MIT', name: 'MIT License' }, releases: { totalCount: alpha ? 1 : 0, nodes: [] }, pyproject: alpha ? { text: '[project]\nname = "alpha"\n' } : null } }
  if (query.includes('query Unreleased')) return { repository: { ref: { compare: { aheadBy: 2 } } } }
  if (query.includes('query RemoteRefs')) return { repository: { defaultBranchRef: { name: 'main' }, branches: { nodes: [{ name: 'main', target: { oid: head, committedDate: history[0].committedDate, author: { name: 'Octo' } } }] }, tags: { nodes: [] }, pullRequests: { nodes: [] } } }
  if (query.includes('query RemoteHistory')) return { repository: { c0: { history: { pageInfo: { hasNextPage: false }, nodes: history } } } }
  if (query.includes('query CommitChecks')) return { repository: { object: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/', checkSuite: { workflowRun: { workflow: { name: 'CI' } } } }] } } } } }
  return null
}

// ---- the run --------------------------------------------------------------

const asked = []
const unknown = new Set()
const refusedHeaders = []
const outside = new Set()

async function answer(route) {
  const request = route.request()
  const url = new URL(request.url())
  if (url.href.startsWith(SITE)) return route.continue()
  const method = request.method()
  if (url.host === 'api.github.com') {
    if (method === 'OPTIONS') {
      const wanted = (request.headers()['access-control-request-headers'] ?? '').split(',').map((each) => each.trim().toLowerCase()).filter(Boolean)
      for (const header of wanted) if (!ALLOWED_HEADERS.includes(header)) refusedHeaders.push(header)
      return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': ALLOWED_HEADERS.join(', '), 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE', 'access-control-max-age': '86400' } })
    }
    const headers = request.headers()
    asked.push({ method, path: `${url.pathname}${url.search}`, headers })
    for (const header of Object.keys(headers)) {
      const safelisted = ['accept', 'accept-language', 'content-language', 'user-agent', 'referer', 'origin', 'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform']
      if (!safelisted.includes(header) && !header.startsWith('sec-') && !ALLOWED_HEADERS.includes(header)) refusedHeaders.push(header)
    }
    if (headers['authorization'] !== `Bearer ${GOOD}`) return route.fulfill({ status: 401, headers: { ...CORS, ...RATE, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'Bad credentials' }) })
    if (url.pathname === '/graphql') {
      const data = graphql(request.postData() ?? '{}')
      if (data === null) unknown.add(`graphql ${String(JSON.parse(request.postData() ?? '{}').query).match(/query \w+/)?.[0]}`)
      return route.fulfill({ status: 200, headers: { ...CORS, ...RATE, 'x-ratelimit-resource': 'graphql', 'content-type': 'application/json' }, body: JSON.stringify({ data }) })
    }
    const data = rest(`${url.pathname}${url.search}`)
    if (data === null) {
      unknown.add(`${url.pathname}${url.search}`)
      return route.fulfill({ status: 404, headers: { ...CORS, ...RATE, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'Not Found' }) })
    }
    const etag = `"${createHash('sha1').update(`${url.pathname}${url.search}`).digest('hex').slice(0, 16)}"`
    if (headers['if-none-match'] === etag) return route.fulfill({ status: 304, headers: { ...CORS, ...RATE, etag } })
    const link = /\/commits\/[0-9a-f]{40}$/.test(url.pathname) && url.search === '' ? { link: `<${url.origin}${url.pathname}?page=2>; rel="next", <${url.origin}${url.pathname}?page=2>; rel="last"` } : {}
    return route.fulfill({ status: 200, headers: { ...CORS, ...RATE, etag, ...link, 'content-type': 'application/json' }, body: JSON.stringify(data) })
  }
  if (url.host === 'pypi.org' && url.pathname === '/pypi/alpha/json') {
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ info: { name: 'alpha', version: '1.2.0', package_url: 'https://pypi.org/project/alpha/', requires_python: '>=3.10' }, urls: [{ upload_time_iso_8601: ago(3000) }] }) })
  }
  if (['pypi.org', 'pypistats.org', 'api.anaconda.org', 'conda.anaconda.org', 'bioconductor.org'].includes(url.host)) {
    return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'not here' })
  }
  outside.add(url.host)
  return route.abort()
}

const problems = []
const fail = (line) => problems.push(line)

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(SITE).origin })
await context.route('**/*', answer)
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(String(error)))
const shot = async (name) => {
  if (SHOTS !== '') await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

try {
  // The sign-in, and nothing else: no board, no demo, whatever the address asks.
  for (const address of [SITE, `${SITE}?demo`, `${SITE}?still`]) {
    await page.goto(address, { waitUntil: 'networkidle' })
    if ((await page.locator('.gate-input').count()) !== 1) fail(`${address}: no sign-in`)
    if ((await page.locator('.app, .repo-card').count()) !== 0) fail(`${address}: the board is drawn before a sign-in`)
    if (/sample data/i.test(await page.locator('body').innerText())) fail(`${address}: sample data is shown`)
  }
  await shot('1-sign-in')

  // A token GitHub refuses: said so, and nothing kept.
  await page.fill('.gate-input', BAD)
  await page.press('.gate-input', 'Enter')
  await page.waitForFunction(() => document.querySelector('.gate-note')?.getAttribute('data-state') === 'problem', null, { timeout: 10_000 }).catch(() => fail('a refused token: no answer'))
  const refusal = await page.locator('.gate-note').innerText()
  if (!/refused/i.test(refusal)) fail(`a refused token reads: ${refusal}`)
  if ((await page.evaluate(() => window.localStorage.getItem('ght:web:token'))) !== null) fail('a refused token was kept')
  await shot('2-refused')

  // A token pasted: signed in at once, and the board after the page opens again.
  await page.fill('.gate-input', '')
  await page.evaluate((token) => navigator.clipboard.writeText(token), GOOD)
  await page.focus('.gate-input')
  await Promise.all([page.waitForEvent('load', { timeout: 15_000 }).catch(() => fail('a pasted token did not sign in')), page.keyboard.press('ControlOrMeta+V')])
  if (!(await page.waitForSelector('.app', { timeout: 15_000 }).then(() => true, () => false))) throw new Error('no board after signing in')
  await page.waitForSelector('.repo-card[data-key="octo/alpha"]', { timeout: 20_000 }).catch(() => fail('no card for octo/alpha'))
  await page.getByText('Keep the legend when a plot is exported').first().waitFor({ timeout: 20_000 }).catch(() => fail('the commits of octo/alpha are not drawn'))
  await shot('3-board')

  // Tree, opened on 3 and read through GraphQL in the tab.
  await page.locator('.repo-card[data-key="octo/alpha"]').click({ position: { x: 40, y: 12 } })
  await page.keyboard.press('3')
  // Only a side panel says how many commits it drew: the card's rows are not counted.
  const tree = () => [...document.querySelectorAll('.panel-column-body')].some((body) => /3 commits/.test(body.textContent ?? '') && /First light/.test(body.textContent ?? ''))
  await page.waitForFunction(tree, null, { timeout: 20_000 }).catch(() => fail('Tree did not read the history'))
  await shot('4-selected')

  // The full window: the history across it, and no working clone in a tab (SPECS §3.9).
  await page.keyboard.press('g')
  if (!(await page.waitForSelector('.tree-window:not([hidden]) .tree-row', { timeout: 10_000 }).then(() => true, () => false))) fail('the full-window Tree did not open')
  const note = await page.locator('.tree-bar-note').innerText().catch(() => '')
  if (!/No working clones here/.test(note)) fail(`the full-window Tree in a tab says: ${note || 'nothing about working clones'}`)
  await shot('5-full-window')

  // A commit inspected through GitHub's API (SPECS §3.10, §6.7): both pages of its files, a diff
  // coloured by the chunk the build split off, and the lines before its hunk read from the file.
  await page.locator('.tree-row', { hasText: 'Keep the legend when a plot is exported' }).first().locator('.tree-when').click()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('.commit-file').length === 2, null, { timeout: 10_000 }).catch(() => fail('the commit inspected does not list the files of both pages'))
  await page.locator('.commit-file[data-file="src/plot.py"]').click()
  await page.waitForSelector('.diff-table .hljs-keyword', { timeout: 10_000 }).catch(() => fail('the diff is not drawn, or not coloured'))
  const marked = await page.locator('.diff-line.is-add mark.diff-word').count()
  if (marked === 0) fail('the diff marks no word that changed')
  await page.locator('.diff-gap-button', { hasText: 'all' }).first().click()
  await page.waitForFunction(() => document.querySelector('.diff-line .diff-num:nth-child(2)')?.textContent === '1', null, { timeout: 10_000 }).catch(() => fail('the lines before the hunk were not read from the file'))
  const first = await page.locator('.diff-line .diff-text').first().innerText()
  if (first !== '"""Plots of a contact map."""') fail(`the file's first line reads: ${first}`)
  await shot('6-commit-inspected')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // The views on their keys, with the issue and the release.
  await page.keyboard.press('Escape')
  await page.keyboard.press('r')
  await page.getByText('Plots lose their legend on export').first().waitFor({ timeout: 15_000 }).catch(() => fail('the Issues view lacks the open issue'))
  await page.keyboard.press('t')
  await page.getByText('v1.2.0').first().waitFor({ timeout: 15_000 }).catch(() => fail('the Releases view lacks v1.2.0'))
  await shot('7-releases')

  // Signing out: the sign-in again, nothing kept.
  await page.click('button[title="About ght"], button[aria-label="About ght"]')
  await Promise.all([page.waitForEvent('load', { timeout: 10_000 }).catch(() => fail('sign out did not open the page again')), page.getByRole('button', { name: 'sign out' }).click()])
  await page.waitForSelector('.gate-input', { timeout: 10_000 }).catch(() => fail('no sign-in after signing out'))
  const kept = await page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith('ght:web:')))
  if (kept.length > 0) fail(`kept after signing out: ${kept.join(', ')}`)
} catch (error) {
  // A stage that could not go on: what was found so far is still said.
  fail(`stopped: ${String(error instanceof Error ? error.message : error).split('\n')[0]}`)
}

// What went out.
if (asked.length === 0) fail('nothing was asked of GitHub')
if (asked.some((each) => each.headers['x-github-api-version'] !== undefined)) fail('a request carried x-github-api-version')
if (asked.some((each) => each.headers['user-agent'] === 'ght')) fail('a request set its own user agent')
for (const header of new Set(refusedHeaders)) fail(`a header GitHub's preflight does not allow: ${header}`)
for (const each of unknown) fail(`the fake GitHub was asked what it does not know: ${each}`)
for (const host of outside) fail(`a request left for ${host}`)
for (const error of errors) fail(`page error: ${error}`)

await browser.close()
const paths = new Set(asked.map((each) => `${each.method} ${each.path.replace(/\?.*/, '')}`))
console.log(`site-check: ${asked.length} requests to GitHub (${paths.size} distinct), ${errors.length} page errors`)
if (problems.length > 0) {
  for (const line of problems) console.error(`site-check: ${line}`)
  process.exit(1)
}
console.log('site-check: signed in, drew the board, Tree, a commit inspected, Issues and Releases, signed out')
