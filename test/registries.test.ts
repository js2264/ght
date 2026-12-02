import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { graphInfo } from '../src/engine/map'
import { detectPackages, pythonName, rPackage } from '../src/engine/packages'
import { Registries, badgeValue, buildState, lastMonth } from '../src/engine/registries'
import type { Repo } from '../src/model'

const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', 'registries', name), 'utf8')
const NOW = Date.parse('2026-12-01T16:00:00Z')

/** The registries, as recorded; counts each request and answers a repeated one with a 304. */
function fakeRegistries(routes: Record<string, string | number>) {
  const asked: string[] = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    asked.push(url)
    const route = routes[url]
    if (route === undefined || typeof route === 'number') return new Response('nope', { status: typeof route === 'number' ? route : 404 })
    const etag = `"${route.length}"`
    if (new Headers(init?.headers).get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } })
    return new Response(fixture(route), { headers: { etag } })
  }) as typeof fetch
  return { fetcher, asked }
}

const BIOC = {
  'https://bioconductor.org/checkResults/release/bioc-LATEST/meat-index.dcf': 'meat-index-release.dcf',
  'https://bioconductor.org/checkResults/devel/bioc-LATEST/meat-index.dcf': 'meat-index-devel.dcf',
  'https://bioconductor.org/shields/build/release/bioc/HiContacts.svg': 'build-release-ok.svg',
  'https://bioconductor.org/shields/build/devel/bioc/HiContacts.svg': 'build-devel-error.svg',
  'https://bioconductor.org/shields/years-in-bioc/HiContacts.svg': 'years.svg',
  'https://bioconductor.org/shields/downloads/release/HiContacts.svg': 'rank.svg',
  'https://bioconductor.org/packages/stats/bioc/HiContacts/HiContacts_stats.tab': 'stats.tab',
}

describe('which packages a repository publishes', () => {
  it('reads a Python project’s name from pyproject, setup.cfg or setup.py', () => {
    const none = { pyproject: null, setupCfg: null, setupPy: null, description: null }
    expect(pythonName({ ...none, pyproject: '[build-system]\nrequires = ["hatchling"]\n\n[project]\nname = "metator"\nversion = "1.4.0"\n' })).toBe('metator')
    expect(pythonName({ ...none, pyproject: '[tool.poetry]\nname = \'hicstuff\'\n' })).toBe('hicstuff')
    expect(pythonName({ ...none, pyproject: '[tool.ruff]\nline-length = 88\n', setupCfg: '[metadata]\nname = chromosight\n' })).toBe('chromosight')
    expect(pythonName({ ...none, setupPy: 'from setuptools import setup\nsetup(\n    name="instagraal",\n    version=VERSION)' })).toBe('instagraal')
    expect(pythonName({ ...none, pyproject: '[project]\nname = "not a name!"\n' })).toBeNull()
  })

  it('reads an R package from DESCRIPTION, Bioconductor when it has biocViews', () => {
    expect(rPackage('Package: HiContacts\nTitle: Analysing cool files in R\nbiocViews: HiC, DataImport\n')).toEqual({ name: 'HiContacts', bioconductor: true })
    expect(rPackage('Package: tinyR\nVersion: 0.1\n')).toEqual({ name: 'tinyR', bioconductor: false })
  })

  it('looks for each on its registry and on bioconda, and for nothing in a fork', () => {
    const files = { pyproject: '[project]\nname = "Hi_C.tools"\n', setupCfg: null, setupPy: null, description: 'Package: HiCool\nbiocViews: HiC\n' }
    expect(detectPackages(files, { fork: false })).toEqual([
      { registry: 'pypi', name: 'Hi_C.tools' },
      { registry: 'bioconda', name: 'hi-c-tools' },
      { registry: 'bioconductor', name: 'HiCool' },
      { registry: 'bioconda', name: 'bioconductor-hicool' },
    ])
    expect(detectPackages(files, { fork: true })).toEqual([])
  })
})

describe('what GitHub says beyond the activity', () => {
  it('reads the facts, the latest release that is not a draft, and the packages', () => {
    const repo = { key: 'koszullab/metaTOR', fork: false, pushedAt: '2026-12-01T10:00:00Z' } as Repo
    const info = graphInfo(
      {
        repository: {
          homepageUrl: '',
          createdAt: '2018-03-01T00:00:00Z',
          diskUsage: 51234,
          forkCount: 9,
          licenseInfo: { spdxId: 'GPL-3.0', name: 'GNU General Public License v3.0' },
          repositoryTopics: { nodes: [{ topic: { name: 'hi-c' } }, { topic: { name: 'metagenomics' } }] },
          languages: { totalSize: 1000, edges: [{ size: 900, node: { name: 'Python' } }, { size: 100, node: { name: 'Shell' } }] },
          watchers: { totalCount: 7 },
          issues: { totalCount: 4 },
          releases: { totalCount: 31, nodes: [{ tagName: 'v1.5.0', name: '', publishedAt: null, url: 'u0', isPrerelease: false, isDraft: true }, { tagName: 'v1.4.0', name: 'metaTOR 1.4.0', publishedAt: '2026-11-17T11:50:00Z', url: 'u1', isPrerelease: false, isDraft: false }] },
          refs: { totalCount: 40 },
          defaultBranchRef: { target: { history: { totalCount: 1204 } } },
          pyproject: { text: '[project]\nname = "metator"\n' },
          setupCfg: null,
          setupPy: null,
          rDescription: null,
        },
      },
      repo,
    )
    expect(info).toMatchObject({ homepage: null, topics: ['hi-c', 'metagenomics'], licence: { spdx: 'GPL-3.0' }, watchers: 7, forks: 9, issues: 4, commits: 1204, releases: 31, tags: 40, size: 51234, pushedAt: '2026-12-01T10:00:00Z' })
    expect(info.languages).toEqual([{ name: 'Python', share: 0.9 }, { name: 'Shell', share: 0.1 }])
    expect(info.release).toEqual({ tag: 'v1.4.0', name: 'metaTOR 1.4.0', publishedAt: '2026-11-17T11:50:00Z', url: 'u1', prerelease: false, draft: false })
    expect(info.packages).toEqual([{ registry: 'pypi', name: 'metator' }, { registry: 'bioconda', name: 'metator' }])
    expect(graphInfo({}, repo)).toMatchObject({ licence: null, languages: [], commits: null, release: null, packages: [] })
  })
})

describe('the registries', () => {
  it('reads PyPI: the version, when it was uploaded, the Pythons, the downloads', async () => {
    const { fetcher } = fakeRegistries({ 'https://pypi.org/pypi/metator/json': 'pypi-metator.json', 'https://pypistats.org/api/packages/metator/recent': 'pypistats-metator.json' })
    const info = await new Registries({ fetch: fetcher, now: () => NOW }).read({ registry: 'pypi', name: 'metator' })
    expect(info).toMatchObject({ registry: 'pypi', name: 'metator', version: '1.4.0', publishedAt: '2026-11-17T11:52:55.066376Z', requires: '>=3.10', url: 'https://pypi.org/project/metator/', downloads: { count: 1543, period: 'last month' }, problem: null })
  })

  it('keeps PyPI’s version when its downloads cannot be read', async () => {
    const { fetcher } = fakeRegistries({ 'https://pypi.org/pypi/metator/json': 'pypi-metator.json', 'https://pypistats.org/api/packages/metator/recent': 503 })
    const info = await new Registries({ fetch: fetcher, now: () => NOW }).read({ registry: 'pypi', name: 'metator' })
    expect(info?.version).toBe('1.4.0')
    expect(info?.downloads).toBeNull()
    expect(info?.problem).toMatch(/downloads could not be read/)
  })

  it('reads Bioconductor: release and devel, their builds, the years, the rank, last month’s downloads', async () => {
    const { fetcher } = fakeRegistries(BIOC)
    const info = await new Registries({ fetch: fetcher, now: () => NOW }).read({ registry: 'bioconductor', name: 'HiContacts' })
    expect(info).toMatchObject({ version: '1.16.0', devel: '1.17.0', build: { release: 'ok', devel: 'error' }, years: 4, rank: '1005 / 2521', downloads: { count: 719, period: 'last month', label: 'in Nov 2026' }, url: 'https://bioconductor.org/packages/HiContacts/' })
  })

  it('reads bioconda: the latest version, its first upload, every build’s downloads', async () => {
    const { fetcher } = fakeRegistries({ 'https://api.anaconda.org/package/bioconda/metator': 'anaconda-metator.json' })
    const info = await new Registries({ fetch: fetcher, now: () => NOW }).read({ registry: 'bioconda', name: 'metator' })
    expect(info).toMatchObject({ version: '1.3.9', publishedAt: '2026-10-02T08:11:03.211Z', downloads: { count: 1565, period: 'all time', label: 'in all' }, url: 'https://anaconda.org/bioconda/metator' })
  })

  it('answers nothing for a package a registry does not have, and asks again conditionally', async () => {
    const { fetcher, asked } = fakeRegistries(BIOC)
    const registries = new Registries({ fetch: fetcher, now: () => NOW })
    expect(await registries.read({ registry: 'bioconda', name: 'bioconductor-hicontacts' })).toBeNull()
    expect(await registries.read({ registry: 'bioconductor', name: 'NotAPackage' })).toBeNull()
    const first = await registries.read({ registry: 'bioconductor', name: 'HiContacts' })
    const again = await registries.read({ registry: 'bioconductor', name: 'HiContacts' })
    expect(again?.version).toBe(first?.version)
    expect(asked.filter((url) => url.endsWith('meat-index.dcf')).length).toBe(6)
  })

  it('reads a badge’s value, a build’s word and a month’s downloads', () => {
    expect(badgeValue(fixture('build-release-ok.svg'))).toBe('ok')
    expect(badgeValue(fixture('build-devel-error.svg'))).toBe('error')
    expect(badgeValue(fixture('years.svg'))).toMatch(/^4 years?$|in Bioc/)
    expect(buildState('WARNINGS')).toBe('warnings')
    expect(buildState(null)).toBe('unknown')
    expect(lastMonth(fixture('stats.tab'), Date.parse('2026-08-15T00:00:00Z'))).toEqual({ count: 613, period: 'last month', label: 'in Jul 2026' })
  })
})
