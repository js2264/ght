/**
 * The demo's facts and packages (SPECS §2.2): what the Repository column
 * shows for the demo's repositories. Made up like the rest of the demo —
 * the versions, the downloads, the builds are sample numbers on real public
 * names — and fixed, so a picture comes out the same twice.
 */

import type { BuildState, PackageInfo, Registry, RepoInfo, RepoState } from '../model'

const DAY = 24 * 60 * 60 * 1000

interface PackageSeed {
  registry: Registry
  name: string
  version: string
  /** Days since that version was published. */
  days: number
  downloads?: number
  devel?: string
  build?: [BuildState, BuildState]
  rank?: string
  years?: number
  requires?: string
}

interface FactSeed {
  topics: string[]
  licence?: [string | null, string] | null
  languages?: Array<[string, number]>
  homepage?: string
  /** The latest release: its tag, and days since. */
  release?: [string, number]
  releases?: number
  packages?: PackageSeed[]
}

const GPL3: [string, string] = ['GPL-3.0', 'GNU General Public License v3.0']
const MIT: [string, string] = ['MIT', 'MIT License']
const ARTISTIC: [string, string] = ['Artistic-2.0', 'Artistic License 2.0']

const SEEDS: Record<string, FactSeed> = {
  'js2264/chromosomix': { topics: ['hi-c', 'genome-browser', 'webgl', 'typescript'], licence: null, languages: [['TypeScript', 0.86], ['CSS', 0.09], ['HTML', 0.03], ['Shell', 0.02]], release: ['v0.9.0', 6], releases: 14 },
  'koszullab/metaTOR': {
    topics: ['metagenomics', 'hi-c', 'binning', 'python'],
    licence: GPL3,
    languages: [['Python', 0.93], ['Shell', 0.05], ['Dockerfile', 0.02]],
    release: ['v1.4.0', 14],
    releases: 31,
    packages: [
      { registry: 'pypi', name: 'metator', version: '1.4.0', days: 14, downloads: 1543, requires: '>=3.10' },
      { registry: 'bioconda', name: 'metator', version: '1.3.9', days: 60, downloads: 18_210 },
    ],
  },
  'js2264/chromokit': { topics: ['design-system', 'css', 'hugo', 'quarto', 'pkgdown'], licence: null, languages: [['CSS', 0.52], ['JavaScript', 0.31], ['Python', 0.11], ['R', 0.06]], release: ['v0.2.1', 2], releases: 4 },
  'js2264/metacooler': {
    topics: ['hi-c', 'cooler', 'metagenomics'],
    licence: MIT,
    languages: [['Python', 0.97], ['Shell', 0.03]],
    release: ['v0.4.1', 3],
    releases: 9,
    packages: [
      { registry: 'pypi', name: 'metacooler', version: '0.4.1', days: 3, downloads: 212, requires: '>=3.11' },
      { registry: 'bioconda', name: 'metacooler', version: '0.4.1', days: 2, downloads: 640 },
    ],
  },
  'js2264/plexembler': { topics: ['multiplexing', 'sequencing'], licence: MIT, languages: [['Python', 0.9], ['Nextflow', 0.1]] },
  'koszullab/instaGRAAL': {
    topics: ['genome-assembly', 'hi-c', 'scaffolding'],
    licence: GPL3,
    languages: [['Python', 0.88], ['Cuda', 0.12]],
    release: ['v0.1.6', 410],
    releases: 12,
    packages: [
      { registry: 'pypi', name: 'instagraal', version: '0.1.6', days: 410, downloads: 96, requires: '>=3.8' },
      { registry: 'bioconda', name: 'instagraal', version: '0.1.6', days: 400, downloads: 4_120 },
    ],
  },
  'koszullab/chromosight': {
    topics: ['hi-c', 'pattern-detection', 'loops', 'computer-vision'],
    licence: ['GPL-3.0', 'GNU General Public License v3.0'],
    languages: [['Python', 0.96], ['Shell', 0.04]],
    homepage: 'https://chromosight.readthedocs.io',
    release: ['v1.6.3', 220],
    releases: 27,
    packages: [
      { registry: 'pypi', name: 'chromosight', version: '1.6.3', days: 220, downloads: 2_870, requires: '>=3.8' },
      { registry: 'bioconda', name: 'chromosight', version: '1.6.3', days: 215, downloads: 31_400 },
    ],
  },
  'js2264/HiCExperiment': {
    topics: ['bioconductor', 'hi-c', 'r'],
    licence: MIT,
    languages: [['R', 1]],
    homepage: 'https://bioconductor.org/packages/HiCExperiment/',
    release: ['v1.10.0', 40],
    releases: 10,
    packages: [
      { registry: 'bioconductor', name: 'HiCExperiment', version: '1.10.0', days: 40, devel: '1.11.1', build: ['ok', 'ok'], rank: '612 / 2521', years: 3, downloads: 1_204 },
      { registry: 'bioconda', name: 'bioconductor-hicexperiment', version: '1.10.0', days: 35, downloads: 2_960 },
    ],
  },
  'js2264/HiContacts': {
    topics: ['bioconductor', 'hi-c', 'visualisation'],
    licence: MIT,
    languages: [['R', 0.98], ['TeX', 0.02]],
    homepage: 'https://bioconductor.org/packages/HiContacts/',
    release: ['v1.16.0', 40],
    releases: 16,
    packages: [
      { registry: 'bioconductor', name: 'HiContacts', version: '1.16.0', days: 40, devel: '1.17.0', build: ['ok', 'error'], rank: '1005 / 2521', years: 4, downloads: 719 },
      { registry: 'bioconda', name: 'bioconductor-hicontacts', version: '1.16.0', days: 33, downloads: 2_210 },
    ],
  },
  'js2264/HiCool': {
    topics: ['bioconductor', 'hi-c', 'processing'],
    licence: MIT,
    languages: [['R', 0.91], ['Python', 0.09]],
    release: ['v1.10.0', 40],
    releases: 10,
    packages: [{ registry: 'bioconductor', name: 'HiCool', version: '1.10.0', days: 40, devel: '1.11.0', build: ['ok', 'warnings'], rank: '1430 / 2521', years: 3, downloads: 318 }],
  },
  'js2264/OHCA': { topics: ['book', 'hi-c', 'bioconductor'], licence: ['CC-BY-4.0', 'Creative Commons Attribution 4.0 International'], languages: [['TeX', 0.6], ['R', 0.4]], homepage: 'https://js2264.github.io/OHCA/' },
  'js2264/tidyCoverage': {
    topics: ['bioconductor', 'coverage', 'tidyverse'],
    licence: ARTISTIC,
    languages: [['R', 1]],
    release: ['v1.6.0', 40],
    releases: 6,
    packages: [{ registry: 'bioconductor', name: 'tidyCoverage', version: '1.6.0', days: 40, devel: '1.7.0', build: ['ok', 'ok'], rank: '1810 / 2521', years: 2, downloads: 205 }],
  },
  'js2264/VplotR': {
    topics: ['bioconductor', 'atac-seq', 'v-plots'],
    licence: ['GPL-3.0', 'GNU General Public License v3.0'],
    languages: [['R', 1]],
    release: ['v1.20.0', 40],
    releases: 20,
    packages: [{ registry: 'bioconductor', name: 'VplotR', version: '1.20.0', days: 40, devel: '1.21.0', build: ['ok', 'ok'], rank: '1502 / 2521', years: 6, downloads: 290 }],
  },
  'js2264/tinyMapper': { topics: ['chip-seq', 'atac-seq', 'pipeline'], licence: MIT, languages: [['Shell', 0.95], ['Dockerfile', 0.05]] },
  'koszullab/hicberg': { topics: ['hi-c', 'repeats', 'reads'], licence: ['MIT', 'MIT License'], languages: [['Python', 0.94], ['Shell', 0.06]] },
}

function hashOf(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

const iso = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')

/** A demo repository's facts: its seed's, or plain ones from what the repository already says. */
export function demoInfo(state: RepoState, now: number): RepoInfo {
  const seed = SEEDS[state.repo.key]
  const hash = hashOf(state.repo.key)
  const languages = seed?.languages ?? (state.repo.language === null ? [] : [[state.repo.language, 1] as [string, number]])
  const release = seed?.release
  return {
    // The demo's repositories squash, as the owner's do; the lab's allow a merge commit too.
    mergeMethods: state.repo.owner === 'koszullab' ? ['merge', 'squash'] : ['squash'],
    homepage: seed?.homepage ?? null,
    topics: seed?.topics ?? [],
    licence: seed?.licence === undefined ? null : seed.licence === null ? null : { spdx: seed.licence[0], name: seed.licence[1] },
    languages: languages.map(([name, share]) => ({ name, share })),
    watchers: 2 + (hash % 9),
    forks: state.repo.fork ? 0 : hash % 23,
    issues: hash % 7,
    commits: 120 + (hash % 1400),
    createdAt: iso(now - (400 + (hash % 2200)) * DAY),
    size: 800 + (hash % 60_000),
    release: release === undefined ? null : { tag: release[0], name: release[0], publishedAt: iso(now - release[1] * DAY), url: `${state.repo.url}/releases/tag/${release[0]}`, prerelease: false, draft: false },
    releases: seed?.releases ?? 0,
    tags: seed?.releases ?? 0,
    packages: (seed?.packages ?? []).map((item) => ({ registry: item.registry, name: item.name })),
    pushedAt: state.repo.pushedAt,
  }
}

/** The month before the one under way, as Bioconductor's download counts name it: `Nov 2026`. */
function lastMonthName(now: number): string {
  const date = new Date(now)
  const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1))
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month.getUTCMonth()]} ${month.getUTCFullYear()}`
}

/** A demo repository's packages, as the registries would say. */
export function demoPackages(state: RepoState, now: number): PackageInfo[] {
  const url = (item: PackageSeed): string =>
    item.registry === 'pypi' ? `https://pypi.org/project/${item.name}/` : item.registry === 'bioconductor' ? `https://bioconductor.org/packages/${item.name}/` : `https://anaconda.org/bioconda/${item.name}`
  return (SEEDS[state.repo.key]?.packages ?? []).map((item) => ({
    registry: item.registry,
    name: item.name,
    url: url(item),
    version: item.version,
    publishedAt: iso(now - item.days * DAY),
    downloads:
      item.downloads === undefined
        ? null
        : item.registry === 'bioconda'
          ? { count: item.downloads, period: 'all time', label: 'in all' }
          : item.registry === 'pypi'
            ? { count: item.downloads, period: 'last month', label: 'in 30 days' }
            : { count: item.downloads, period: 'last month', label: `in ${lastMonthName(now)}` },
    devel: item.devel ?? null,
    build: item.build === undefined ? null : { release: item.build[0], devel: item.build[1] },
    rank: item.rank ?? null,
    years: item.years ?? null,
    requires: item.requires ?? null,
    problem: null,
    checkedAt: iso(now - 20 * 60 * 1000),
  }))
}
