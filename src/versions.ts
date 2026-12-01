/**
 * The other published builds of the site: what the About dialog offers
 * (chromosomix's `src/versions.ts`, docs/deploy.md).
 *
 * Every push to main is published twice — the site at the root, and a copy at
 * `<base>v/<commit>/` — and every open pull request once, at
 * `<base>pr/<number>/`. `versions.json` at the root lists them, newest first.
 * This module reads that list, says where the build in front of the reader
 * sits in it, and builds the addresses of the others.
 *
 * Only the site has one. The desktop app and the server's page are one build
 * each, installed or served by the person running them, and have no list to
 * offer.
 */

import { TARGET } from './version'

export const ARCHIVE_SEGMENT = 'v'
export const PULL_SEGMENT = 'pr'
export const MANIFEST_FILE = 'versions.json'

const COMMIT = /^[0-9a-f]{7,40}$/
const TAG = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/
const SUBJECT_LIMIT = 120

export interface VersionEntry {
  commit: string
  version: string
  date: string
  subject: string
  tag: string
}

export interface PullEntry {
  number: number
  commit: string
  title: string
  branch: string
  date: string
}

export interface Versions {
  latest: string
  entries: VersionEntry[]
  pulls: PullEntry[]
}

/** The site's base, and the commit or pull request this build is pinned to, from the base it was built for. */
export function splitBase(base: string): { site: string; commit: string | null; pull: number | null } {
  const archived = /^(.*\/)v\/([0-9a-f]{7,40})\/$/.exec(base)
  if (archived !== null) return { site: archived[1] as string, commit: archived[2] as string, pull: null }
  const preview = /^(.*\/)pr\/([1-9][0-9]{0,6})\/$/.exec(base)
  if (preview !== null) return { site: preview[1] as string, commit: null, pull: Number(preview[2]) }
  return { site: base, commit: null, pull: null }
}

const HERE = splitBase(import.meta.env.BASE_URL)
export const SITE_BASE: string = HERE.site
export const PINNED_COMMIT: string | null = HERE.commit
export const PINNED_PULL: number | null = HERE.pull
export const IS_PINNED = PINNED_COMMIT !== null || PINNED_PULL !== null

export function versionPath(site: string, name: string | null): string {
  return name === null ? site : `${site}${ARCHIVE_SEGMENT}/${name}/`
}

export function pullPath(site: string, number: number): string {
  return `${site}${PULL_SEGMENT}/${number}/`
}

function text(value: unknown, limit: number): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return trimmed.length > limit ? `${trimmed.slice(0, limit - 1)}…` : trimmed
}

/**
 * Read a manifest, refusing what is not one.
 *
 * Untrusted, like anything fetched: a row without a commit hash, a duplicate,
 * a tag that is not a path segment, a pull request number that is not a
 * positive integer — each is dropped rather than drawn.
 */
export function parseVersions(raw: unknown): Versions | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  const latest = record['latest']
  if (typeof latest !== 'string' || !COMMIT.test(latest)) return null
  const entries: VersionEntry[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(record['versions']) ? record['versions'] : []) {
    if (typeof item !== 'object' || item === null) continue
    const row = item as Record<string, unknown>
    const commit = row['commit']
    if (typeof commit !== 'string' || !COMMIT.test(commit) || seen.has(commit)) continue
    seen.add(commit)
    const tag = row['tag']
    entries.push({
      commit,
      version: text(row['version'], 32),
      date: text(row['date'], 32),
      subject: text(row['subject'], SUBJECT_LIMIT),
      tag: typeof tag === 'string' && TAG.test(tag) && !COMMIT.test(tag) ? tag : '',
    })
  }
  if (entries.length === 0) return null
  const pulls: PullEntry[] = []
  const numbers = new Set<number>()
  for (const item of Array.isArray(record['pulls']) ? record['pulls'] : []) {
    if (typeof item !== 'object' || item === null) continue
    const row = item as Record<string, unknown>
    const number = row['number']
    const commit = row['commit']
    if (typeof number !== 'number' || !Number.isInteger(number) || number <= 0 || number > 9_999_999 || numbers.has(number)) continue
    if (typeof commit !== 'string' || !COMMIT.test(commit)) continue
    numbers.add(number)
    pulls.push({ number, commit, title: text(row['title'], SUBJECT_LIMIT), branch: text(row['branch'], 100), date: text(row['date'], 32) })
  }
  pulls.sort((a, b) => b.number - a.number)
  return { latest, entries, pulls }
}

export function versionLabel(entry: VersionEntry, latest: boolean): string {
  const parts = [entry.version, entry.commit, entry.date.slice(0, 10)].filter((part) => part !== '')
  const marks = [entry.tag === '' ? '' : `release ${entry.tag}`, latest ? 'latest' : ''].filter((mark) => mark !== '')
  return marks.length === 0 ? parts.join(' · ') : `${parts.join(' · ')} — ${marks.join(', ')}`
}

export function pullLabel(entry: PullEntry): string {
  const head = [`PR #${entry.number}`, entry.commit].join(' · ')
  return entry.title === '' ? head : `${head} — ${entry.title}`
}

/** The site's list, or `null` off the site, or when it cannot be read. */
export async function fetchVersions(): Promise<Versions | null> {
  if (TARGET !== 'web') return null
  try {
    const response = await fetch(`${SITE_BASE}${MANIFEST_FILE}`, { cache: 'no-cache' })
    if (!response.ok) return null
    return parseVersions((await response.json()) as unknown)
  } catch {
    return null
  }
}
