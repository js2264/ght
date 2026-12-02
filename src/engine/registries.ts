/**
 * What the package registries say of a repository's packages (SPECS §3.5):
 * PyPI, Bioconductor and bioconda.
 *
 * Read by the engine, in Node, never by the page, and never with GitHub's
 * token: these are other services, asked as any client asks them. Every
 * request is conditional where the registry allows it (an ETag, or the date it
 * last changed), and kept: the same answer is never parsed twice.
 *
 * - **PyPI**: `pypi.org/pypi/<name>/json` — the version, when it was uploaded,
 *   the Pythons it installs on; `pypistats.org` — the downloads of the last
 *   month.
 * - **Bioconductor**: the build system's index (`meat-index.dcf`) of the
 *   release and of devel for the versions, the badges the project publishes
 *   for each package for its builds, its years in Bioconductor and its rank by
 *   downloads, and the package's own download counts by month.
 * - **bioconda**: `api.anaconda.org/package/bioconda/<name>` — the latest
 *   version and the downloads of every build.
 *
 * Each answer is read defensively, like GitHub's (src/engine/map.ts): a field
 * that is missing is a fact not drawn, never a fault.
 */

import type { BuildState, PackageInfo, PackageRef, Registry } from '../model'
import { normalizePython } from './packages'
import { unbound } from './github'

type Json = Record<string, unknown>

const obj = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface RegistryOptions {
  fetch?: typeof fetch
  now?(): number
  /** Running in a browser tab (SPECS §2.3): no conditions, and Bioconductor said to be out of reach. */
  browser?: boolean
}

interface Held {
  etag: string | null
  modified: string | null
  status: number
  body: string
}

/** A registry that does not have the package. */
class Absent extends Error {}

export class Registries {
  private readonly fetcher: typeof fetch
  private readonly now: () => number
  private readonly held = new Map<string, Held>()
  /** Bioconductor's indexes, parsed once per answer. */
  private readonly indexes = new Map<string, { body: string; versions: Map<string, string> }>()

  private readonly browser: boolean

  constructor(options: RegistryOptions = {}) {
    this.fetcher = unbound(options.fetch)
    this.now = options.now ?? Date.now
    this.browser = options.browser === true
  }

  /** What a registry says of a package, or `null` when it does not have it. */
  async read(ref: PackageRef): Promise<PackageInfo | null> {
    try {
      if (ref.registry === 'pypi') return await this.pypi(ref.name)
      // Bioconductor's pages say nothing of other origins: a browser tab may not read them.
      if (ref.registry === 'bioconductor' && this.browser) return { ...this.base(ref, `https://bioconductor.org/packages/${ref.name}`), problem: 'Bioconductor does not let a browser tab read it: its release, builds and downloads are in the desktop app and in ght serve.' }
      if (ref.registry === 'bioconductor') return await this.bioconductor(ref.name)
      return await this.bioconda(ref.name)
    } catch (error) {
      if (error instanceof Absent) return null
      throw error
    }
  }

  // ---- asking ---------------------------------------------------------------

  /** A conditional GET: a 304 answers with what was kept. A 404 is {@link Absent}; anything else not 2xx throws. */
  private async get(url: string): Promise<string> {
    const held = this.held.get(url)
    const headers: Record<string, string> = { accept: 'application/json, text/plain, */*' }
    // In a tab, a condition would need a preflight the registries do not answer; the browser's own cache asks instead.
    if (!this.browser && held?.etag) headers['if-none-match'] = held.etag
    if (!this.browser && held?.modified) headers['if-modified-since'] = held.modified
    const response = await this.fetcher(url, { headers })
    if (response.status === 304 && held !== undefined) return held.body
    if (response.status === 404 || response.status === 410) throw new Absent(url)
    if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`)
    const body = await response.text()
    this.held.set(url, { etag: response.headers.get('etag'), modified: response.headers.get('last-modified'), status: response.status, body })
    return body
  }

  private async json(url: string): Promise<Json> {
    try {
      return obj(JSON.parse(await this.get(url)))
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error(`${new URL(url).host} did not answer JSON`)
      throw error
    }
  }

  private base(ref: { registry: Registry; name: string }, url: string): PackageInfo {
    return { ...ref, url, version: null, publishedAt: null, downloads: null, devel: null, build: null, rank: null, years: null, requires: null, problem: null, checkedAt: new Date(this.now()).toISOString() }
  }

  // ---- PyPI -----------------------------------------------------------------

  private async pypi(name: string): Promise<PackageInfo> {
    const data = await this.json(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`)
    const info = obj(data['info'])
    const files = Array.isArray(data['urls']) ? data['urls'].map(obj) : []
    const uploaded = files.map((file) => str(file['upload_time_iso_8601'])).filter((time) => time !== '').sort()[0] ?? null
    const out = this.base({ registry: 'pypi', name: str(info['name']) || name }, str(info['package_url']) || `https://pypi.org/project/${name}/`)
    out.version = str(info['version']) || null
    out.publishedAt = uploaded
    out.requires = str(info['requires_python']) || null
    try {
      const stats = obj((await this.json(`https://pypistats.org/api/packages/${encodeURIComponent(normalizePython(name))}/recent`))['data'])
      const month = stats['last_month']
      if (typeof month === 'number') out.downloads = { count: month, period: 'last month', label: 'in 30 days' }
    } catch (error) {
      // The downloads are a nicety: without them the version still stands.
      if (!(error instanceof Absent)) out.problem = `The downloads could not be read: ${error instanceof Error ? error.message : String(error)}`
    }
    return out
  }

  // ---- Bioconductor -----------------------------------------------------------

  /** A Bioconductor build index (`meat-index.dcf`): each package's version. */
  private async index(which: 'release' | 'devel'): Promise<Map<string, string>> {
    const url = `https://bioconductor.org/checkResults/${which}/bioc-LATEST/meat-index.dcf`
    const body = await this.get(url)
    const kept = this.indexes.get(url)
    if (kept !== undefined && kept.body === body) return kept.versions
    const versions = new Map<string, string>()
    for (const block of body.split(/\r?\n\s*\r?\n/)) {
      const name = /^Package:\s*(\S+)/m.exec(block)?.[1]
      const version = /^Version:\s*(\S+)/m.exec(block)?.[1]
      if (name !== undefined && version !== undefined) versions.set(name, version)
    }
    this.indexes.set(url, { body, versions })
    return versions
  }

  /** The words of a badge Bioconductor publishes: its label, then its value. */
  private async badge(path: string): Promise<string | null> {
    try {
      return badgeValue(await this.get(`https://bioconductor.org/shields/${path}`))
    } catch {
      return null
    }
  }

  private async bioconductor(name: string): Promise<PackageInfo> {
    const [release, devel] = await Promise.all([this.index('release'), this.index('devel')])
    const version = release.get(name) ?? null
    const develVersion = devel.get(name) ?? null
    if (version === null && develVersion === null) throw new Absent(name)
    const out = this.base({ registry: 'bioconductor', name }, `https://bioconductor.org/packages/${encodeURIComponent(name)}/`)
    out.version = version
    out.devel = develVersion
    const [built, builtDevel, years, rank] = await Promise.all([
      version === null ? Promise.resolve(null) : this.badge(`build/release/bioc/${encodeURIComponent(name)}.svg`),
      develVersion === null ? Promise.resolve(null) : this.badge(`build/devel/bioc/${encodeURIComponent(name)}.svg`),
      this.badge(`years-in-bioc/${encodeURIComponent(name)}.svg`),
      this.badge(`downloads/release/${encodeURIComponent(name)}.svg`),
    ])
    out.build = { release: buildState(built), devel: buildState(builtDevel) }
    const yearsIn = /(\d+(?:\.\d+)?)\s*years?/.exec(years ?? '')
    out.years = yearsIn === null ? null : Number(yearsIn[1])
    out.rank = rank !== null && /^\d+\s*\/\s*\d+$/.test(rank) ? rank.replace(/\s+/g, ' ') : null
    try {
      out.downloads = lastMonth(await this.get(`https://bioconductor.org/packages/stats/bioc/${encodeURIComponent(name)}/${encodeURIComponent(name)}_stats.tab`), this.now())
    } catch {
      out.downloads = null
    }
    return out
  }

  // ---- bioconda ----------------------------------------------------------------

  private async bioconda(name: string): Promise<PackageInfo> {
    const data = await this.json(`https://api.anaconda.org/package/bioconda/${encodeURIComponent(name)}`)
    const files = Array.isArray(data['files']) ? data['files'].map(obj) : []
    const latest = str(data['latest_version']) || null
    const out = this.base({ registry: 'bioconda', name: str(data['name']) || name }, `https://anaconda.org/bioconda/${encodeURIComponent(name)}`)
    out.version = latest
    const uploads = files
      .filter((file) => str(file['version']) === latest)
      .map((file) => condaTime(str(file['upload_time'])))
      .filter((time): time is string => time !== null)
      .sort()
    out.publishedAt = uploads[0] ?? null
    const count = files.reduce((sum, file) => sum + (typeof file['ndownloads'] === 'number' ? file['ndownloads'] : 0), 0)
    out.downloads = files.length === 0 ? null : { count, period: 'all time', label: 'in all' }
    return out
  }
}

/** The value of a badge (`build | ok` → `ok`): its text elements, deduplicated, after the label. */
export function badgeValue(svg: string): string | null {
  const words: string[] = []
  for (const match of svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)) {
    const word = (match[1] ?? '').replace(/&amp;/g, '&').trim()
    if (word !== '' && !words.includes(word)) words.push(word)
  }
  return words.length >= 2 ? (words[words.length - 1] ?? null) : null
}

export function buildState(word: string | null): BuildState {
  const value = (word ?? '').toLowerCase()
  if (value === 'ok') return 'ok'
  if (value.startsWith('warning')) return 'warnings'
  if (value === 'error') return 'error'
  if (value === 'timeout') return 'timeout'
  return 'unknown'
}

/**
 * The downloads of the last whole month from a Bioconductor `_stats.tab`
 * (`Year Month Nb_of_distinct_IPs Nb_of_downloads`): the month now under way
 * is not counted yet.
 */
export function lastMonth(table: string, now: number): PackageInfo['downloads'] {
  const today = new Date(now)
  const current = today.getUTCFullYear() * 12 + today.getUTCMonth()
  let best: { at: number; count: number; label: string } | null = null
  for (const line of table.split(/\r?\n/)) {
    const [year, month, , downloads] = line.split('\t')
    const index = MONTHS.indexOf(month ?? '')
    if (index < 0 || !/^\d{4}$/.test(year ?? '') || !/^\d+$/.test(downloads ?? '')) continue
    const at = Number(year) * 12 + index
    if (at >= current) continue
    if (best === null || at > best.at) best = { at, count: Number(downloads), label: `in ${month} ${year}` }
  }
  return best === null ? null : { count: best.count, period: 'last month', label: best.label }
}

/** anaconda.org's upload time (`2023-03-20 13:45:12.123000+00:00`) as ISO, or `null`. */
export function condaTime(value: string): string | null {
  if (value === '') return null
  const parsed = Date.parse(value.replace(' ', 'T'))
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
}
