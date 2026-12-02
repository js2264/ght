/**
 * The demo's repositories: what the site, the previews and the gallery show.
 *
 * The **names** are real — public repositories of js2264 and koszullab, the
 * owners ght was built to track — so the board reads as it will on the
 * desktop. **Everything under them is made up**: the commits, the branches,
 * the pull requests, the runs and their outcomes are sample text, and the
 * status bar and About say so (SPECS §2.2). No private repository is named
 * here, because this file is published.
 *
 * The people are the owner's own login, GitHub's bots, and two collaborators
 * whose names say what they are. Nobody's avatar is fetched: the demo draws
 * monograms, so a page on Pages makes no request a reader did not ask for and
 * a screenshot comes out the same offline.
 *
 * Deterministic: a seed and a clock make the same dataset every time, and
 * every date is an offset from that clock, so the demo is always *recent*.
 */

import type { Branch, Commit, JobState, Label, Person, Pull, Queues, RepoState, Run, Workflow } from '../model'
import { activityOf, repoKey } from '../model'
import { demoInfo, demoPackages } from './facts'
import { demoIssues, demoReleases } from './issues'
import { checksOf, demoCounts } from './checks'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A small seeded generator (mulberry32): the same seed, the same demo. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function person(login: string, bot = false): Person {
  return {
    login,
    name: login,
    avatar: null,
    url: bot ? `https://github.com/apps/${login.replace(/\[bot\]$/, '')}` : `https://github.com/${login}`,
    bot,
  }
}

export const OWNER = person('js2264')
export const COLLABORATOR = person('a-collaborator')
export const STUDENT = person('another-collaborator')
export const DEPENDABOT = person('dependabot[bot]', true)
export const ACTIONS_BOT = person('github-actions[bot]', true)

/** A workflow and its last runs, newest first, as one letter each. */
interface WorkflowSeed {
  name: string
  file: string
  /**
   * `d` passed, `f` failed, `r` running, `q` queued, `s` needs a look,
   * `b` skipped or cancelled — newest first, so `rdddf` is running now after
   * three passes and a failure.
   */
  runs: string
  event?: string
  /** Jobs in a run of it: what a running run's progress counts to. */
  jobs?: number
}

interface BranchSeed {
  name: string
  /** Minutes since its newest commit. */
  ago: number
  ahead?: number
  behind?: number
  author?: Person
  commits: string[]
}

interface PullSeed {
  number: number
  title: string
  author: Person
  /** Minutes since it was last updated. */
  ago: number
  age: number
  head: string
  draft?: boolean
  review?: Pull['review']
  checks?: JobState
  conflict?: boolean
  add: number
  del: number
  comments?: number
  labels?: Label[]
}

interface RepoSeed {
  owner: string
  name: string
  description: string
  language: string | null
  stars: number
  parent?: string
  archived?: boolean
  /** The default branch first; the rest are whatever has moved recently. */
  branches: BranchSeed[]
  pulls?: PullSeed[]
  /** Recently merged or closed: `[number, title, minutes since, merged]`. */
  closed?: Array<[number, string, number, boolean]>
  workflows?: WorkflowSeed[]
}

const DEPS: Label = { name: 'dependencies', color: '0366d6' }
const GHA: Label = { name: 'github_actions', color: '000000' }
const PYTHON: Label = { name: 'python', color: '2b67c6' }
const BUG: Label = { name: 'bug', color: 'd73a4a' }
const ENHANCEMENT: Label = { name: 'enhancement', color: 'a2eeef' }
const DOCS: Label = { name: 'documentation', color: '0075ca' }

/** Dependabot's pull request for one bump, in its own words. */
function bump(number: number, what: string, from: string, to: string, ago: number, ecosystem: string, checks: JobState = 'done'): PullSeed {
  return {
    number,
    title: `Bump ${what} from ${from} to ${to}`,
    author: DEPENDABOT,
    ago,
    age: ago + 3 * 60,
    head: `dependabot/${ecosystem}/${what.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${to}`,
    review: 'required',
    checks,
    add: 3,
    del: 3,
    labels: ecosystem === 'github_actions' ? [DEPS, GHA] : ecosystem === 'uv' ? [DEPS, PYTHON] : [DEPS],
  }
}

const SEEDS: RepoSeed[] = [
  {
    owner: 'js2264',
    name: 'chromosomix',
    description: 'Genome browser for Hi-C and Micro-C contact maps, genome tracks and 3D models.',
    language: 'TypeScript',
    stars: 41,
    branches: [
      {
        name: 'main',
        ago: 38,
        commits: [
          'Publish the command line as an image (#189)',
          'Analysis: insulation boundaries drawn as a track (#186)',
          'Deck: equal cells whatever the heading says (#185)',
          'Store drawer: keep its width on a laptop',
          'Bump three from 0.185.0 to 0.186.0 (#183)',
          'Tour: the hole follows a column that folds',
          'Pairs QC: the four orientations on one axis (#181)',
          'Docs: the deck page names every cell',
        ],
      },
      {
        name: 'js/deck-structure',
        ago: 4,
        ahead: 6,
        behind: 1,
        commits: [
          'Structure cell: hover a bead, find its bin on the map',
          'Structure cell: one key for every model in the deck',
          'Fix the model camera after a cell closes',
          'Spec §25.4: hover, both ways',
        ],
      },
      { name: 'js/refine-on-zoom', ago: 26 * 60, ahead: 3, behind: 9, commits: ['Refine on zoom: read the finer rung ahead of the drag', 'Resolution row greys while following'] },
      { name: 'dependabot/npm_and_yarn/vite-6.4.4', ago: 3 * 60, ahead: 1, behind: 0, author: DEPENDABOT, commits: ['Bump vite from 6.4.3 to 6.4.4'] },
    ],
    pulls: [
      {
        number: 190,
        title: 'Structure cell: hover a bead, find its bin on the map',
        author: OWNER,
        ago: 4,
        age: 2 * 60,
        head: 'js/deck-structure',
        review: 'required',
        checks: 'running',
        add: 412,
        del: 87,
        comments: 2,
        labels: [ENHANCEMENT],
      },
      { number: 187, title: 'Refine on zoom: read the finer rung ahead of the drag', author: OWNER, ago: 26 * 60, age: 3 * DAY / MINUTE, head: 'js/refine-on-zoom', draft: true, review: 'none', checks: 'failed', conflict: true, add: 233, del: 41, comments: 0 },
      bump(188, 'vite', '6.4.3', '6.4.4', 3 * 60, 'npm_and_yarn'),
      bump(184, 'actions/upload-pages-artifact', '4', '5', 30 * 60, 'github_actions', 'done'),
    ],
    closed: [
      [189, 'Publish the command line as an image', 40, true],
      [186, 'Analysis: insulation boundaries drawn as a track', 5 * 60, true],
      [182, 'Draw the deck with WebGPU', 2 * 24 * 60, false],
    ],
    workflows: [
      { name: 'Tests', file: 'test.yml', runs: 'rddddfdddd', jobs: 4 },
      { name: 'Preview pull requests', file: 'preview.yml', runs: 'qddddddd', event: 'pull_request', jobs: 1 },
      { name: 'Deploy to GitHub Pages', file: 'deploy.yml', runs: 'dddddddd', jobs: 2 },
      { name: 'Documentation', file: 'docs.yml', runs: 'ddddbddd', jobs: 1 },
      { name: 'Release artefacts', file: 'release.yml', runs: 'ddd', event: 'push', jobs: 5 },
      { name: 'Stores', file: 'stores.yml', runs: 'dsdd', event: 'schedule', jobs: 3 },
    ],
  },
  {
    owner: 'koszullab',
    name: 'metaTOR',
    description: 'Metagenomic binning based on Hi-C data.',
    language: 'Python',
    stars: 58,
    branches: [
      {
        name: 'master',
        ago: 52,
        author: COLLABORATOR,
        commits: [
          'Report: the MAGs table carries completeness (#412)',
          'Pipeline: louvain iterations read from the config',
          'Fix the contig network when a bin is empty',
          'Bump the uv group with 3 updates (#409)',
          'Tests: the report kit against its fixture',
        ],
      },
      { name: 'report-kit', ago: 70, ahead: 4, behind: 0, commits: ['Use chromokit’s report kit for the run report', 'Report: the General Statistics columns', 'Report: plots in the page’s palette'] },
      { name: 'dependabot/uv/numpy-2.4.0', ago: 9 * 60, ahead: 1, behind: 3, author: DEPENDABOT, commits: ['Bump numpy from 2.3.5 to 2.4.0'] },
    ],
    pulls: [
      { number: 413, title: 'Use chromokit’s report kit for the run report', author: OWNER, ago: 70, age: 1 * DAY / MINUTE, head: 'report-kit', review: 'changes', checks: 'done', add: 640, del: 512, comments: 7, labels: [ENHANCEMENT] },
      { number: 411, title: 'Pipeline crashes when a sample has no contacts', author: STUDENT, ago: 5 * 60, age: 4 * DAY / MINUTE, head: 'fix-empty-sample', review: 'approved', checks: 'done', add: 24, del: 6, comments: 3, labels: [BUG] },
      bump(410, 'numpy', '2.3.5', '2.4.0', 9 * 60, 'uv', 'failed'),
    ],
    closed: [
      [412, 'Report: the MAGs table carries completeness', 55, true],
      [409, 'Bump the uv group with 3 updates', 3 * 24 * 60, true],
      [407, 'Louvain on the GPU', 6 * 24 * 60, false],
    ],
    workflows: [
      { name: 'CI', file: 'ci.yml', runs: 'fdddddfddd', jobs: 6 },
      { name: 'Docs', file: 'docs.yml', runs: 'dddddd', jobs: 1 },
      { name: 'Release', file: 'release.yml', runs: 'dd', event: 'release', jobs: 3 },
      { name: 'Dependabot auto-merge', file: 'dependabot-automerge.yml', runs: 'bbdb', event: 'pull_request_target', jobs: 1 },
    ],
  },
  {
    owner: 'js2264',
    name: 'chromokit',
    description: 'chromosomix’s look as a kit: tokens, components and starters for seven kinds of site.',
    language: 'CSS',
    stars: 3,
    branches: [
      {
        name: 'main',
        ago: 2 * 60 + 10,
        commits: ['bump to v0.2.1', 'Template fixes from metacooler’s migration, for 0.2.1 (#2)', '(feat): report kit and copier template', 'Hugo: serve the theme’s files from /assets/chromokit/'],
      },
      { name: 'js/app-layer', ago: 3 * 60, ahead: 2, behind: 0, commits: ['Panels: the strip a folded column stands on', 'Status bar: an item that opens upward'] },
    ],
    pulls: [{ number: 3, title: 'An app layer: columns, a drawer and a status bar', author: OWNER, ago: 3 * 60, age: 3 * 60, head: 'js/app-layer', draft: true, review: 'none', checks: 'running', add: 318, del: 12, comments: 0 }],
    closed: [[2, 'Template fixes from metacooler’s migration, for 0.2.1', 9 * 60, true]],
    workflows: [
      { name: 'CI', file: 'ci.yml', runs: 'rddddd', jobs: 7 },
      { name: 'Site', file: 'site.yml', runs: 'dddddd', jobs: 9 },
      { name: 'Release', file: 'release.yml', runs: 'dd', event: 'push', jobs: 2 },
      { name: 'Drift', file: 'drift.yml', runs: 'dddd', event: 'schedule', jobs: 1 },
    ],
  },
  {
    owner: 'js2264',
    name: 'metacooler',
    description: 'Metagenomic contact maps: one .metacool per sample, many genomes in one file.',
    language: 'Python',
    stars: 12,
    branches: [
      { name: 'main', ago: 3 * 60 + 40, commits: ['Docs: the format page names every group', 'CLI: `show --range` takes a genome name', 'Bump the actions group with 2 updates (#77)', 'Release 0.4.1'] },
      { name: 'zoomify-threads', ago: 2 * DAY / MINUTE, ahead: 5, behind: 4, commits: ['zoomify: one worker per resolution', 'zoomify: merge chunks in order'] },
    ],
    pulls: [
      { number: 78, title: 'zoomify: one worker per resolution', author: OWNER, ago: 2 * DAY / MINUTE, age: 6 * DAY / MINUTE, head: 'zoomify-threads', review: 'required', checks: 'done', add: 158, del: 64, comments: 1, labels: [ENHANCEMENT] },
      bump(79, 'astral-sh/setup-uv', '6', '7', 7 * 60, 'github_actions'),
      bump(80, 'ruff', '0.14.6', '0.14.7', 6 * 60, 'uv'),
    ],
    closed: [
      [77, 'Bump the actions group with 2 updates', 22 * 60, true],
      [76, 'zoomify: a thread per chunk', 3 * 24 * 60, false],
    ],
    workflows: [
      { name: 'CI', file: 'ci.yml', runs: 'dddddddd', jobs: 5 },
      { name: 'Docs', file: 'docs.yml', runs: 'dddd', jobs: 1 },
      { name: 'Changelog', file: 'changelog.yml', runs: 'dddb', event: 'pull_request', jobs: 1 },
      { name: 'Release', file: 'release.yml', runs: 'd', event: 'release', jobs: 3 },
    ],
  },
  {
    owner: 'js2264',
    name: 'plexembler',
    description: 'Assembly graphs from multiplexed long reads.',
    language: 'Python',
    stars: 2,
    branches: [{ name: 'main', ago: 5 * 60, commits: ['Graph: drop tips shorter than the read N50', 'Tests: the toy assembly', 'Apply the copier template, v0.2.1'] }],
    workflows: [
      { name: 'CI', file: 'ci.yml', runs: 'dddfdd', jobs: 4 },
      { name: 'Docs', file: 'docs.yml', runs: 'ddd', jobs: 1 },
    ],
  },
  {
    owner: 'koszullab',
    name: 'instaGRAAL',
    description: 'Large genome reassembly based on Hi-C data.',
    language: 'Python',
    stars: 34,
    branches: [
      { name: 'master', ago: 5 * DAY / MINUTE, author: COLLABORATOR, commits: ['Drop the CUDA 11 wheels', 'Docs: the polishing step', 'Apply the copier template, v0.2.0'] },
      { name: 'numpy2', ago: 6 * DAY / MINUTE, ahead: 2, behind: 1, author: COLLABORATOR, commits: ['Port to numpy 2', 'Fix the bins dtype'] },
    ],
    pulls: [{ number: 64, title: 'Port to numpy 2', author: COLLABORATOR, ago: 6 * DAY / MINUTE, age: 9 * DAY / MINUTE, head: 'numpy2', review: 'required', checks: 'failed', add: 96, del: 71, comments: 4 }],
    workflows: [{ name: 'CI', file: 'ci.yml', runs: 'fddd', jobs: 3 }],
  },
  {
    owner: 'koszullab',
    name: 'chromosight',
    description: 'Computer vision based program for pattern recognition in chromosome (Hi-C) contact maps.',
    language: 'Python',
    stars: 74,
    branches: [{ name: 'master', ago: 11 * DAY / MINUTE, commits: ['Apply the copier template, v0.2.1', 'Kernels: the hairpin kernel’s threshold', 'Docs: install with uv'] }],
    pulls: [bump(98, 'actions/checkout', '6', '7', 10 * DAY / MINUTE, 'github_actions')],
    workflows: [{ name: 'CI', file: 'ci.yml', runs: 'dddd', jobs: 4 }],
  },
  {
    owner: 'js2264',
    name: 'HiCExperiment',
    description: 'Bioconductor class for interacting with Hi-C files in R.',
    language: 'R',
    stars: 19,
    branches: [{ name: 'devel', ago: 8 * DAY / MINUTE, commits: ['Bump version to 1.11.2', 'import(): read the balancing weights by name', 'Fix the pairs path on Windows'] }],
    workflows: [
      { name: 'R-CMD-check', file: 'R-CMD-check.yaml', runs: 'dddsd', jobs: 3 },
      { name: 'pkgdown', file: 'pkgdown.yaml', runs: 'dddd', jobs: 1 },
    ],
  },
  {
    owner: 'js2264',
    name: 'HiContacts',
    description: 'Analysing cool files in R with HiContacts.',
    language: 'R',
    stars: 14,
    branches: [{ name: 'devel', ago: 8 * DAY / MINUTE + 30, commits: ['Bump version to 1.11.1', 'cisTransRatio(): one row per chromosome'] }],
    closed: [[30, 'cisTransRatio(): one row per chromosome', 8 * 24 * 60, true]],
    pulls: [{ number: 31, title: 'Scalograms on a log scale', author: STUDENT, ago: 20 * DAY / MINUTE, age: 40 * DAY / MINUTE, head: 'scalogram-log', review: 'required', checks: 'done', add: 41, del: 9, comments: 2 }],
    workflows: [{ name: 'R-CMD-check', file: 'R-CMD-check.yaml', runs: 'dddd', jobs: 3 }],
  },
  {
    owner: 'js2264',
    name: 'HiCool',
    description: 'From fastq files to Hi-C contact maps, in R.',
    language: 'R',
    stars: 9,
    branches: [{ name: 'devel', ago: 8 * DAY / MINUTE + 50, commits: ['Bump version to 1.11.1', 'Use basilisk for the Python environment'] }],
    workflows: [{ name: 'R-CMD-check', file: 'R-CMD-check.yaml', runs: 'fddd', jobs: 3 }],
  },
  {
    owner: 'js2264',
    name: 'OHCA',
    description: 'Orchestrating Hi-C analysis with Bioconductor: the book.',
    language: 'TeX',
    stars: 22,
    branches: [{ name: 'devel', ago: 4 * 7 * DAY / MINUTE, commits: ['Chapter 4: the HiCExperiment class', 'Fix the citation of the TAD callers'] }],
    pulls: [{ number: 17, title: 'Chapter 7: interoperability with Python', author: COLLABORATOR, ago: 15 * DAY / MINUTE, age: 30 * DAY / MINUTE, head: 'ch7-python', review: 'approved', checks: 'done', add: 402, del: 33, comments: 9, labels: [DOCS] }],
    workflows: [{ name: 'Build and deploy the book', file: 'pkgdown.yaml', runs: 'dddd', jobs: 2 }],
  },
  {
    owner: 'js2264',
    name: 'tidyCoverage',
    description: 'Extract and aggregate genomic coverage over features of interest.',
    language: 'R',
    stars: 8,
    branches: [{ name: 'devel', ago: 8 * 7 * DAY / MINUTE, commits: ['Bump version to 1.5.1', 'expand(): keep the feature names'] }],
    workflows: [{ name: 'R-CMD-check', file: 'R-CMD-check.yaml', runs: 'dd', jobs: 3 }],
  },
  {
    owner: 'js2264',
    name: 'tinyMapper',
    description: 'A tiny mapper for ChIP-seq, ATAC-seq, MNase-seq, RNA-seq and Hi-C reads.',
    language: 'Shell',
    stars: 11,
    branches: [{ name: 'main', ago: 20 * DAY / MINUTE, commits: ['Hi-C: write a .pairs as well', 'README: the containers'] }],
    workflows: [{ name: 'Tests', file: 'tests.yml', runs: 'ddd', jobs: 2 }],
  },
  {
    owner: 'js2264',
    name: 'autobcl2fastq',
    description: 'Demultiplex every new sequencing run as it lands.',
    language: 'Shell',
    stars: 1,
    branches: [{ name: 'main', ago: 1 * DAY / MINUTE + 3 * 60, commits: ['Watch the run folder with inotify', 'Mail the run report'] }],
  },
  {
    owner: 'js2264',
    name: 'js2264.github.io',
    description: 'jserizay.com',
    language: 'HTML',
    stars: 0,
    branches: [{ name: 'main', ago: 5 * DAY / MINUTE, commits: ['Papers: two 2026 preprints', 'Use chromokit’s Hugo theme'] }],
    workflows: [{ name: 'Deploy Hugo site to Pages', file: 'hugo.yml', runs: 'dddd', jobs: 2 }],
  },
  {
    owner: 'koszullab',
    name: '.github',
    description: 'The lab’s profile, conventions and shared workflows.',
    language: null,
    stars: 0,
    branches: [{ name: 'main', ago: 17 * 60, commits: ['CONVENTIONS §8: the formats page', 'CONVENTIONS: the copier template'] }],
  },
  {
    owner: 'koszullab',
    name: 'hicberg',
    description: 'Hi-C reads assignment to repeated sequences.',
    language: 'Python',
    stars: 4,
    parent: 'sebgra/hicberg',
    branches: [{ name: 'main', ago: 6 * DAY / MINUTE, author: COLLABORATOR, commits: ['Sync with upstream', 'Plot the coverage of the repeats'] }],
    workflows: [{ name: 'CI', file: 'ci.yml', runs: 'dd', jobs: 2 }],
  },
  {
    owner: 'js2264',
    name: 'cooler',
    description: 'A cool place to store your Hi-C.',
    language: 'Python',
    stars: 0,
    parent: 'open2c/cooler',
    branches: [
      { name: 'master', ago: 22 * DAY / MINUTE, commits: ['Merge upstream master', 'Docs: the balancing weights’ name'] },
      { name: 'weights-name', ago: 22 * DAY / MINUTE + 40, ahead: 2, behind: 0, commits: ['`cooler show`: name the weights column'] },
    ],
  },
  {
    owner: 'js2264',
    name: 'bioconda-recipes',
    description: 'Conda recipes for the bioconda channel.',
    language: 'Shell',
    stars: 0,
    parent: 'bioconda/bioconda-recipes',
    branches: [
      { name: 'master', ago: 5 * DAY / MINUTE, commits: ['Merge upstream'] },
      { name: 'metacooler-0.4.1', ago: 5 * DAY / MINUTE + 20, ahead: 1, behind: 0, commits: ['Update metacooler to 0.4.1'] },
    ],
  },
  {
    owner: 'js2264',
    name: 'scRNAseq_Physalia_2026',
    description: 'Course material: single-cell RNA-seq analysis with Bioconductor.',
    language: 'R',
    stars: 6,
    branches: [{ name: 'main', ago: 18 * DAY / MINUTE, commits: ['Day 3: the trajectory exercise', 'Add the slides of day 2'] }],
    workflows: [{ name: 'Deploy the course site', file: 'pages.yml', runs: 'ddd', jobs: 1 }],
  },
  {
    owner: 'js2264',
    name: 'VplotR',
    description: 'Fragment-size distribution and V-plots of paired-end sequencing.',
    language: 'R',
    stars: 13,
    branches: [{ name: 'devel', ago: 40 * DAY / MINUTE, commits: ['Bump version to 1.21.1'] }],
    workflows: [{ name: 'R-CMD-check', file: 'R-CMD-check.yaml', runs: 'd', jobs: 3 }],
  },
  {
    owner: 'koszullab',
    name: 'serpentine',
    description: 'Flexible 2D binning for contact maps.',
    language: 'Python',
    stars: 15,
    branches: [{ name: 'master', ago: 4 * 365 * DAY / MINUTE, commits: ['Release 0.1.3'] }],
  },
  {
    owner: 'js2264',
    name: 'maraina_code',
    description: 'Code for the 2023 paper’s figures.',
    language: 'R',
    stars: 2,
    archived: true,
    branches: [{ name: 'main', ago: 3 * 365 * DAY / MINUTE, commits: ['Final figures'] }],
  },
]

const LETTER: Record<string, JobState> = { d: 'done', f: 'failed', r: 'running', q: 'queued', s: 'stale', b: 'bypassed' }

function iso(at: number): string {
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** A forty-character hex string, made up from a generator. */
export function sha(random: () => number): string {
  let out = ''
  for (let i = 0; i < 40; i += 1) out += Math.floor(random() * 16).toString(16)
  return out
}

function commitsOf(seed: RepoSeed, branch: BranchSeed, now: number, random: () => number, checks: JobState): Commit[] {
  let at = now - branch.ago * MINUTE
  return branch.commits.map((headline, index) => {
    const hash = sha(random)
    const commit: Commit = {
      sha: hash,
      headline,
      author: index === 0 ? (branch.author ?? OWNER) : headline.startsWith('Bump') ? DEPENDABOT : OWNER,
      date: iso(at),
      url: `https://github.com/${seed.owner}/${seed.name}/commit/${hash}`,
      checks: index === 0 ? checks : random() < 0.1 ? 'failed' : 'done',
      counts: null,
    }
    commit.counts = demoCounts(commit.checks, checksOf(seed.workflows?.length ?? 0))
    at -= (2 + random() * 30) * HOUR
    return commit
  })
}

function workflowId(owner: string, name: string, file: string): number {
  let hash = 7
  for (const char of `${owner}/${name}/${file}`) hash = (hash * 31 + char.charCodeAt(0)) % 90_000_000
  return 10_000_000 + hash
}

/** The repositories of the demo, as their states, with every date measured back from `now`. */
export function demoRepos(now: number, seed = 2264): RepoState[] {
  const random = rng(seed)
  let runId = 19_000_000_000
  return SEEDS.map((repoSeed) => {
    const key = repoKey(repoSeed.owner, repoSeed.name)
    const defaultBranch = repoSeed.branches[0]?.name ?? 'main'
    const workflows: Workflow[] = (repoSeed.workflows ?? []).map((flow) => ({
      id: workflowId(repoSeed.owner, repoSeed.name, flow.file),
      name: flow.name,
      path: `.github/workflows/${flow.file}`,
      url: `https://github.com/${key}/actions/workflows/${flow.file}`,
      active: true,
    }))

    const runs: Run[] = []
    for (const [index, flow] of (repoSeed.workflows ?? []).entries()) {
      const workflow = workflows[index]
      if (workflow === undefined) continue
      let at = now - (repoSeed.branches[0]?.ago ?? 60) * MINUTE + 40_000
      let number = 40 + Math.floor(random() * 400)
      for (const [step, letter] of [...flow.runs].entries()) {
        const state = LETTER[letter] ?? 'done'
        // A run that is going now started a few minutes ago, whenever the
        // push before it was: a CI run is minutes long, and one that claims
        // to have run for two hours reads as a stuck runner.
        if (state === 'running' || state === 'queued') at = now - (state === 'running' ? 2 + random() * 5 : 0.5) * MINUTE
        const branch = step === 0 && repoSeed.branches[1] !== undefined && flow.event === 'pull_request' ? repoSeed.branches[1].name : defaultBranch
        const total = flow.jobs ?? 3
        const started = state === 'queued' ? at : at + 20_000
        const duration = (2 + random() * 12) * MINUTE
        const id = (runId += 1 + Math.floor(random() * 50))
        runs.push({
          id,
          workflowId: workflow.id,
          name: flow.name,
          title: repoSeed.branches[0]?.commits[step % (repoSeed.branches[0]?.commits.length ?? 1)] ?? flow.name,
          number: number,
          attempt: 1,
          state,
          event: flow.event ?? 'push',
          branch,
          sha: sha(random),
          actor: state === 'running' && key === 'js2264/chromosomix' ? OWNER : step % 4 === 3 ? DEPENDABOT : OWNER,
          createdAt: iso(at),
          updatedAt: iso(state === 'running' || state === 'queued' ? now - 15_000 : started + duration),
          startedAt: iso(started),
          url: `https://github.com/${key}/actions/runs/${id}`,
          jobs: state === 'running' ? { done: Math.max(1, Math.floor(total / 2)), total, failed: 0 } : state === 'queued' ? { done: 0, total, failed: 0 } : null,
        })
        number -= 1
        at -= (6 + random() * 40) * HOUR
      }
    }
    runs.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))

    // The newest commit on the default branch carries the state of the newest
    // push run, so the Commits card and the Actions card agree about it.
    const headRun = runs.find((run) => run.branch === defaultBranch && run.event === 'push')
    const branches: Branch[] = repoSeed.branches.map((branch, index) => {
      const checks: JobState = index === 0 ? (headRun?.state ?? 'never') : branch.name.startsWith('dependabot') ? 'done' : 'done'
      const commits = commitsOf(repoSeed, branch, now, random, checks)
      return {
        name: branch.name,
        sha: commits[0]?.sha ?? sha(random),
        date: commits[0]?.date ?? iso(now - branch.ago * MINUTE),
        ahead: index === 0 ? 0 : (branch.ahead ?? null),
        behind: index === 0 ? 0 : (branch.behind ?? null),
        commits,
      }
    })
    branches.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))

    const pulls: Pull[] = (repoSeed.pulls ?? []).map((pull) => ({
      repo: key,
      number: pull.number,
      title: pull.title,
      url: `https://github.com/${key}/pull/${pull.number}`,
      author: pull.author,
      state: 'open' as const,
      closedAt: null,
      draft: pull.draft === true,
      createdAt: iso(now - pull.age * MINUTE),
      updatedAt: iso(now - pull.ago * MINUTE),
      head: pull.head,
      base: defaultBranch,
      review: pull.review ?? 'required',
      checks: pull.checks ?? 'done',
      counts: demoCounts(pull.checks ?? 'done', checksOf(repoSeed.workflows?.length ?? 0)),
      headSha: sha(random),
      mergeable: pull.conflict === true ? false : true,
      additions: pull.add,
      deletions: pull.del,
      comments: pull.comments ?? 0,
      labels: pull.labels ?? [],
    }))
    pulls.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))

    const closed: Pull[] = (repoSeed.closed ?? []).map(([number, title, ago, merged]) => ({
      repo: key,
      number,
      title,
      url: `https://github.com/${key}/pull/${number}`,
      author: title.startsWith('Bump') ? DEPENDABOT : OWNER,
      state: merged ? 'merged' : 'closed',
      closedAt: iso(now - ago * MINUTE),
      draft: false,
      createdAt: iso(now - (ago + 2 * 24 * 60) * MINUTE),
      updatedAt: iso(now - ago * MINUTE),
      head: `branch-${number}`,
      base: defaultBranch,
      review: merged ? 'approved' : 'none',
      checks: merged ? 'done' : 'bypassed',
      counts: null,
      headSha: '',
      mergeable: null,
      additions: 10 + ((number * 37) % 300),
      deletions: (number * 13) % 90,
      comments: number % 4,
      labels: [],
    }))

    const newest = repoSeed.branches.reduce((min, branch) => Math.min(min, branch.ago), Number.POSITIVE_INFINITY)
    const state: RepoState = {
      repo: {
        key,
        owner: repoSeed.owner,
        name: repoSeed.name,
        url: `https://github.com/${key}`,
        description: repoSeed.description,
        private: false,
        fork: repoSeed.parent !== undefined,
        parent: repoSeed.parent ?? null,
        archived: repoSeed.archived === true,
        defaultBranch,
        pushedAt: iso(now - newest * MINUTE),
        language: repoSeed.language,
        stars: repoSeed.stars,
        // The owner's own repositories are the demo's to administer; the lab's are not.
        admin: repoSeed.owner === OWNER.login,
      },
      branches,
      pulls,
      closed,
      workflows,
      runs,
      activity: '',
      info: null,
      packages: [],
      issues: [],
      closedIssues: [],
      releases: [],
      unreleased: null,
      problems: [],
      loaded: { branches: true, pulls: true, runs: true, issues: true, releases: true },
    }
    state.activity = activityOf(state)
    state.info = demoInfo(state, now)
    state.packages = demoPackages(state, now)
    const issues = demoIssues(state, now)
    state.issues = issues.open
    state.closedIssues = issues.closed
    const released = demoReleases(state, now)
    state.releases = released.releases
    state.unreleased = released.unreleased
    return state
  })
}

/** The two queues of the demo: reviews asked of the owner, and the owner's pull requests upstream. */
export function demoQueues(now: number): Queues {
  const pull = (repo: string, number: number, title: string, author: Person, ago: number, extra: Partial<Pull> = {}): Pull => ({
    repo,
    number,
    title,
    url: `https://github.com/${repo}/pull/${number}`,
    author,
    state: 'open',
    closedAt: null,
    draft: false,
    createdAt: iso(now - (ago + 600) * MINUTE),
    updatedAt: iso(now - ago * MINUTE),
    head: 'patch-1',
    base: 'main',
    review: 'required',
    checks: 'done',
    counts: null,
    headSha: '',
    mergeable: true,
    additions: 0,
    deletions: 0,
    comments: 0,
    labels: [],
    ...extra,
  })
  return {
    review: [
      pull('koszullab/metaTOR', 411, 'Pipeline crashes when a sample has no contacts', STUDENT, 5 * 60),
      pull('koszullab/instaGRAAL', 64, 'Port to numpy 2', COLLABORATOR, 6 * 24 * 60, { checks: 'failed' }),
    ],
    elsewhere: [
      pull('open2c/cooler', 512, '`cooler show`: name the weights column', OWNER, 22 * 24 * 60),
      pull('bioconda/bioconda-recipes', 61873, 'Update metacooler to 0.4.1', OWNER, 5 * 24 * 60, { checks: 'running' }),
    ],
    loaded: true,
  }
}
