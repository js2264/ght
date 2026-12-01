/**
 * The rules of `versions.json`: which published builds the site keeps, and
 * the shape of each row (docs/deploy.md, SPECS §8). chromosomix's rules, for
 * the same reasons:
 *
 * 1. **the last 20 pushes** — the debugging window: "it worked on Tuesday" is a
 *    question about a handful of commits;
 * 2. **every tagged commit, for ever** — a release somebody wrote down must
 *    keep answering;
 * 3. **the oldest build of each distinct package.json version, for ever** —
 *    rule 2 for a release whose tag the deploy did not see yet. The *oldest*,
 *    because `npm version` bumps and tags the same commit, so the release is
 *    the first build carrying the number, never the last.
 *
 * Plus the previews of open pull requests, one row each, replaced on every
 * push and dropped when the pull request closes.
 *
 * Pure, so the rules are tested (test/versions-manifest.test.ts); the scripts
 * that move directories around use them and are not.
 */

export const KEEP_RECENT = 20

const COMMIT = /^[0-9a-f]{7,40}$/
const TAG = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/
const PULL_NUMBER = /^[1-9][0-9]{0,6}$/
export const PULL_SEGMENT = 'pr'
export const EMPTY = { latest: '', versions: [], pulls: [] }

function string(value) {
  return typeof value === 'string' ? value : ''
}

/** A tag that may name a directory: a path segment, and never spelt like a commit. */
export function isPublishableTag(tag) {
  return typeof tag === 'string' && TAG.test(tag) && !COMMIT.test(tag)
}

function pullRow(entry) {
  if (typeof entry !== 'object' || entry === null) return null
  const number = Number(entry.number)
  if (!Number.isInteger(number) || !PULL_NUMBER.test(String(number))) return null
  const commit = entry.commit
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return null
  return { number, commit, title: string(entry.title).slice(0, 200), branch: string(entry.branch).slice(0, 200), date: string(entry.date) }
}

const byNumberDesc = (a, b) => b.number - a.number

/** Read a manifest, keeping what is well formed. Anything else is an empty one. */
export function parseManifest(text) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return { ...EMPTY }
  }
  if (typeof raw !== 'object' || raw === null || !Array.isArray(raw.versions)) return { ...EMPTY }
  const pulls = []
  const numbers = new Set()
  for (const entry of Array.isArray(raw.pulls) ? raw.pulls : []) {
    const row = pullRow(entry)
    if (row === null || numbers.has(row.number)) continue
    numbers.add(row.number)
    pulls.push(row)
  }
  pulls.sort(byNumberDesc)
  const versions = []
  const seen = new Set()
  for (const entry of raw.versions) {
    if (typeof entry !== 'object' || entry === null) continue
    const commit = entry.commit
    if (typeof commit !== 'string' || !COMMIT.test(commit) || seen.has(commit)) continue
    seen.add(commit)
    versions.push({ commit, version: string(entry.version), date: string(entry.date), subject: string(entry.subject), tag: isPublishableTag(entry.tag) ? entry.tag : '' })
  }
  return { latest: typeof raw.latest === 'string' ? raw.latest : '', versions, pulls }
}

/** The manifest after publishing `build`, with the retention rules applied. */
export function nextManifest(previous, build, keepRecent = KEEP_RECENT) {
  if (typeof build.commit !== 'string' || !COMMIT.test(build.commit)) throw new Error(`not a commit hash: ${JSON.stringify(build.commit)}`)
  const merged = [
    { commit: build.commit, version: string(build.version), date: string(build.date), subject: string(build.subject), tag: isPublishableTag(build.tag) ? build.tag : '' },
    ...previous.versions.filter((entry) => entry.commit !== build.commit),
  ]
  merged.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const keep = new Set([build.commit])
  for (const entry of merged.slice(0, keepRecent)) keep.add(entry.commit)
  for (const entry of merged) if (entry.tag !== '') keep.add(entry.commit)
  const versions = new Set()
  for (let i = merged.length - 1; i >= 0; i -= 1) {
    const entry = merged[i]
    if (entry.version === '' || versions.has(entry.version)) continue
    versions.add(entry.version)
    keep.add(entry.commit)
  }
  return { latest: build.commit, versions: merged.filter((entry) => keep.has(entry.commit)), pulls: previous.pulls ?? [] }
}

export function withPull(previous, entry) {
  const row = pullRow(entry)
  if (row === null) throw new Error(`not a pull request preview: ${JSON.stringify(entry)}`)
  const pulls = [row, ...(previous.pulls ?? []).filter((held) => held.number !== row.number)]
  pulls.sort(byNumberDesc)
  return { ...previous, pulls }
}

export function withoutPull(previous, number) {
  return { ...previous, pulls: (previous.pulls ?? []).filter((held) => held.number !== number) }
}

export function pullDirectory(number) {
  return `${PULL_SEGMENT}/${number}`
}

export function droppedCommits(previous, next) {
  const kept = new Set(next.versions.map((entry) => entry.commit))
  return previous.versions.map((entry) => entry.commit).filter((commit) => !kept.has(commit))
}

export function droppedTags(previous, next) {
  const kept = new Set(next.versions.map((entry) => entry.tag).filter((tag) => tag !== ''))
  return previous.versions.map((entry) => entry.tag).filter((tag) => tag !== '' && !kept.has(tag))
}

export function tagAliases(manifest) {
  return manifest.versions.filter((entry) => entry.tag !== '').map((entry) => ({ tag: entry.tag, commit: entry.commit }))
}
