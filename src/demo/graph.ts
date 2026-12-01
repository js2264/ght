/**
 * The demo's histories (SPECS §2.2): what the Tree column draws for a demo
 * repository, made up like the rest and agreeing with it — the default
 * branch's newest commits are the ones its card lists, every other branch
 * forks from the default one as far back as its card says it is behind, each
 * open pull request's head is its branch's, and further back the default
 * branch merges feature branches and is tagged at its releases.
 *
 * Deterministic per repository, so a picture comes out the same twice.
 */

import type { GraphCommit, GraphRef, RefHead, RepoState } from '../model'
import { rng, sha } from './data'

const HOUR = 60 * 60 * 1000

/** How far back the made-up history goes, in commits of the default branch. */
const DEPTH = 64

/** What a made-up commit says: a part of the project, and what was done to it. */
const PARTS = ['Docs', 'Tests', 'CLI', 'CI', 'Reader', 'Index', 'Report', 'Plots', 'Packaging', 'Config']
const DEEDS = [
  'cover the empty input',
  'say which file could not be read',
  'a page for every option',
  'one pass instead of two',
  'keep the order of the input',
  'name the defaults',
  'run on the newest Python too',
  'drop a dependency',
  'cache what is read twice',
  'fix the exit code on failure',
  'type the public functions',
  'a clearer message for a bad path',
]

const FEATURES = ['reader-cache', 'docs-site', 'parallel-io', 'cli-errors', 'typing', 'packaging', 'faster-index', 'report-page']

function seedOf(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

const iso = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')

interface Node {
  sha: string
  date: number
  subject: string
  author: string
  parents: string[]
  refs: GraphRef[]
}

/** The version before another: `v1.4.0` → `v1.3.9` … `v1.3.0` → `v1.2.9`. */
function previous(tag: string): string {
  const match = /^(v?)(\d+)\.(\d+)\.(\d+)$/.exec(tag)
  if (match === null) return `${tag}-1`
  const [, v, major, minor, patch] = match.map((part, index) => (index === 1 ? part : Number(part))) as [string, string, number, number, number]
  if (patch > 0) return `${v}${major}.${minor}.${patch - 1}`
  if (minor > 0) return `${v}${major}.${minor - 1}.9`
  return `${v}${Math.max(0, major - 1)}.9.9`
}

/** Repositories whose site is published from a `gh-pages` branch, in the demo. */
const PAGES = new Set(['js2264/chromosomix', 'js2264/OHCA', 'koszullab/chromosight'])

/**
 * A made-up history for a demo repository: its commits newest first, whether
 * more lies beyond, and every ref with the author of its newest commit — as
 * the desktop app's clone would give them, before any branch is hidden.
 */
export function demoGraph(state: RepoState): { commits: GraphCommit[]; truncated: boolean; refs: RefHead[] } {
  const random = rng(seedOf(state.repo.key))
  const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)] as T
  let said = ''
  // A subject made of a part and a deed, never the same twice in a row.
  const subject = (): string => {
    let next = said
    while (next === said) next = `${pick(PARTS)}: ${pick(DEEDS)}`
    said = next
    return next
  }
  const owner = state.repo.owner
  const def = state.branches.find((branch) => branch.name === state.repo.defaultBranch) ?? state.branches[0]
  if (def === undefined) return { commits: [], truncated: false, refs: [] }
  const nodes = new Map<string, Node>()

  // The default branch: the commits its card lists, then older ones made up.
  const main: Node[] = def.commits.map((commit) => ({ sha: commit.sha, date: Date.parse(commit.date), subject: commit.headline, author: commit.author.name, parents: [], refs: [] }))
  if (main.length === 0) main.push({ sha: sha(random), date: Date.parse(def.date), subject: 'First commit', author: owner, parents: [], refs: [] })
  const known = main.length
  while (main.length < DEPTH) {
    const last = main[main.length - 1] as Node
    main.push({ sha: sha(random), date: last.date - (3 + random() * 40) * HOUR, subject: random() < 0.12 ? `Bump ${pick(['numpy', 'pandas', 'the actions group', 'ruff', 'pytest'])}` : subject(), author: random() < 0.12 ? 'dependabot[bot]' : owner, parents: [], refs: [] })
  }
  for (const [index, node] of main.entries()) {
    node.parents = [main[index + 1]?.sha ?? sha(random)]
    nodes.set(node.sha, node)
  }
  ;(main[0] as Node).refs.push({ kind: 'branch', name: def.name })

  // Further back, feature branches merged into it.
  let number = Math.max(12, ...state.pulls.map((pull) => pull.number), ...state.closed.map((pull) => pull.number)) - 8
  for (let index = known + 2; index < main.length - 5; index += 5 + Math.floor(random() * 4)) {
    const merge = main[index] as Node
    const base = main[index + 2 + Math.floor(random() * 2)] as Node
    const length = 1 + Math.floor(random() * 3)
    const feature = pick(FEATURES)
    let parent = base.sha
    for (let step = 1; step <= length; step += 1) {
      const node: Node = { sha: sha(random), date: base.date + ((merge.date - base.date) * step) / (length + 1), subject: `${feature.replace(/-/g, ' ')}: step ${step}`, author: owner, parents: [parent], refs: [] }
      nodes.set(node.sha, node)
      parent = node.sha
    }
    number -= 1 + Math.floor(random() * 3)
    merge.subject = `Merge pull request #${Math.max(1, number)} from ${owner}/${feature}`
    merge.parents = [merge.parents[0] as string, parent]
  }

  // Releases: the latest at the newest made-up commit, the ones before it further back.
  let tag = state.info?.release?.tag ?? (state.info !== null && state.info.releases > 0 ? 'v0.3.0' : null)
  for (let index = known; tag !== null && index < main.length; index += 9 + Math.floor(random() * 6)) {
    ;(main[index] as Node).refs.push({ kind: 'tag', name: tag })
    tag = previous(tag)
  }

  // Every other branch, forked as far back as its card says it is behind.
  for (const branch of state.branches) {
    if (branch === def) continue
    const own: Node[] = branch.commits.map((commit) => ({ sha: commit.sha, date: Date.parse(commit.date), subject: commit.headline, author: commit.author.name, parents: [], refs: [] }))
    if (own.length === 0) own.push({ sha: branch.sha, date: Date.parse(branch.date), subject: branch.name, author: owner, parents: [], refs: [] })
    const oldest = (own[own.length - 1] as Node).date
    let at = Math.min(main.length - 1, Math.max(0, branch.behind ?? 0))
    while (at < main.length - 1 && (main[at] as Node).date >= oldest) at += 1
    const base = main[at] as Node
    // A branch further ahead than its card lists commits for gets the rest made up.
    for (let extra = own.length; extra < Math.min(8, branch.ahead ?? own.length); extra += 1) {
      const last = own[own.length - 1] as Node
      own.push({ sha: sha(random), date: last.date - ((last.date - base.date) * (0.3 + random() * 0.4)), subject: `${branch.name.split('/').pop() ?? branch.name}: work in progress`, author: last.author, parents: [], refs: [] })
    }
    for (const [index, node] of own.entries()) {
      node.parents = [own[index + 1]?.sha ?? base.sha]
      nodes.set(node.sha, node)
    }
    ;(own[0] as Node).refs.push({ kind: 'branch', name: branch.name })
  }

  // A Bioconductor package's release branches, each forked at a release and
  // given its version bump: what Bioconductor's own git keeps.
  if (state.packages.some((pkg) => pkg.registry === 'bioconductor')) {
    const version = state.packages.find((pkg) => pkg.registry === 'bioconductor')?.version ?? '1.0.0'
    const [major, minor] = version.split('.').map(Number) as [number, number]
    for (const [index, release] of [[0, '3_22'], [1, '3_21']] as const) {
      const forked = (main[Math.min(main.length - 1, known + 4 + index * 24)] as Node).date
      const base = main.find((node) => node.date <= forked) ?? (main[main.length - 1] as Node)
      const bump: Node = { sha: sha(random), date: base.date + 3 * 24 * HOUR, subject: `Bump version to ${major}.${minor - index * 2}.1`, author: owner, parents: [base.sha], refs: [{ kind: 'branch', name: `RELEASE_${release}` }] }
      nodes.set(bump.sha, bump)
    }
  }

  // A published site: an orphan branch of deploys, made by a bot.
  if (PAGES.has(state.repo.key)) {
    let parent = sha(random)
    let date = (main[Math.min(main.length - 1, 30)] as Node).date
    let head: Node | null = null
    for (let step = 0; step < 6; step += 1) {
      date += (2 + random() * 60) * HOUR
      head = { sha: sha(random), date, subject: `Deploy ${sha(random).slice(0, 7)} to gh-pages`, author: 'github-actions[bot]', parents: [parent], refs: [] }
      nodes.set(head.sha, head)
      parent = head.sha
    }
    head?.refs.push({ kind: 'branch', name: 'gh-pages' })
  }

  // Each open pull request at its branch's head, or at a commit of its own off the default branch.
  for (const pull of state.pulls) {
    const branch = state.branches.find((each) => each.name === pull.head)
    const head = branch === undefined ? undefined : nodes.get(branch.sha)
    if (head !== undefined) {
      head.refs.push({ kind: 'pull', name: String(pull.number) })
      continue
    }
    const date = Date.parse(pull.updatedAt)
    const base = main.find((node) => node.date < date) ?? (main[main.length - 1] as Node)
    const node: Node = { sha: sha(random), date, subject: pull.title, author: pull.author.name, parents: [base.sha], refs: [{ kind: 'pull', name: String(pull.number) }] }
    nodes.set(node.sha, node)
  }

  const commits = [...nodes.values()]
    .sort((a, b) => b.date - a.date)
    .map((node): GraphCommit => ({ sha: node.sha, parents: node.parents, subject: node.subject, author: node.author, date: iso(node.date), refs: node.refs }))
  const refs = commits.flatMap((commit) => commit.refs.map((ref): RefHead => ({ ...ref, sha: commit.sha, author: commit.author, date: commit.date })))
  return { commits, truncated: true, refs }
}
