/**
 * Which branches the history graph draws (SPECS §3.6): a default rule, and
 * the reader's hand over it, one click a branch.
 *
 * - **The default branch** is always drawn.
 * - **By hand**: a branch shown or hidden by hand, in this repository, stays
 *   so (`Layout.branches`).
 * - **The rule**: a branch whose name matches one of the board's patterns
 *   (`Layout.maskedBranches`: `gh-pages`, `dependabot/*`, `RELEASE_*`…) is
 *   left out, and so is one whose newest commit a bot made
 *   (`Layout.maskBotBranches`): the branches nobody reads a history for.
 *
 * Pure functions over the layout, used by the engine to choose which refs to
 * read, by the demo to do the same on its own histories, and by the Tree
 * column to draw its chips the moment one is clicked.
 */

import type { BranchChoice, GraphBranch, GraphCommit, Layout, Pull, RefHead } from './model'
import { normalizeLayout } from './layout'

/** Whether a branch name matches a pattern: `*` is any run of characters, `/` included; case is ignored. */
export function globMatch(pattern: string, name: string): boolean {
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${source}$`, 'i').test(name)
}

/** Whether git's author name is a bot's: `dependabot[bot]`, `github-actions[bot]`… */
export function isBotAuthor(author: string): boolean {
  return /\[bot\]$/i.test(author.trim())
}

/** The rule that would hide a branch, whatever the hand says: the first pattern it matches, `bot`, or `null`. */
export function ruleFor(name: string, author: string, layout: Pick<Layout, 'maskedBranches' | 'maskBotBranches'>): string | null {
  const pattern = layout.maskedBranches.find((each) => globMatch(each, name))
  if (pattern !== undefined) return pattern
  return layout.maskBotBranches && isBotAuthor(author) ? 'bot' : null
}

export type BranchVerdict = Pick<GraphBranch, 'hiddenBy' | 'rule' | 'shownByHand'>

/** Whether a branch is drawn, and why (see the file's header). */
export function judgeBranch(name: string, author: string, key: string, defaultBranch: string, layout: Layout): BranchVerdict {
  if (name === defaultBranch) return { hiddenBy: null, rule: null, shownByHand: false }
  const rule = ruleFor(name, author, layout)
  const choice = layout.branches[key]
  if (choice?.hidden.includes(name) === true) return { hiddenBy: 'hand', rule, shownByHand: false }
  if (choice?.shown.includes(name) === true) return { hiddenBy: null, rule, shownByHand: rule !== null }
  if (rule === null) return { hiddenBy: null, rule: null, shownByHand: false }
  return { hiddenBy: rule === 'bot' ? 'bot' : 'pattern', rule, shownByHand: false }
}

/**
 * Every branch of a history, judged, in the order the Tree column lists them:
 * the default branch, then the drawn ones, then the hidden ones, each most
 * recently moved first.
 */
export function judgeBranches(refs: RefHead[], key: string, defaultBranch: string, layout: Layout): GraphBranch[] {
  const rank = (branch: GraphBranch): number => (branch.isDefault ? 0 : branch.hiddenBy === null ? 1 : 2)
  return refs
    .filter((ref) => ref.kind === 'branch')
    .map((ref): GraphBranch => ({ name: ref.name, sha: ref.sha, author: ref.author, date: ref.date, isDefault: ref.name === defaultBranch, ...judgeBranch(ref.name, ref.author, key, defaultBranch, layout) }))
    .sort((a, b) => rank(a) - rank(b) || (a.date < b.date ? 1 : a.date > b.date ? -1 : a.name.localeCompare(b.name)))
}

/**
 * Whether a ref's commits are read into the graph: a drawn branch, or an open
 * pull request whose head branch is not hidden — a Dependabot pull request
 * goes with its branch. Tags draw nothing of their own: they mark what the
 * branches bring.
 */
export function drawsRef(ref: RefHead, branches: GraphBranch[], pulls: Pull[]): boolean {
  if (ref.kind === 'tag') return false
  if (ref.kind === 'branch') return branches.find((branch) => branch.name === ref.name)?.hiddenBy === null
  const pull = pulls.find((each) => String(each.number) === ref.name)
  const head = pull === undefined ? undefined : branches.find((branch) => branch.name === pull.head)
  return head === undefined || head.hiddenBy === null
}

/** A repository's choice, changed by `change`, in a new normalised layout. */
function choose(layout: Layout, key: string, change: (choice: BranchChoice) => BranchChoice): Layout {
  const before = layout.branches[key] ?? { shown: [], hidden: [] }
  return normalizeLayout({ ...layout, branches: { ...layout.branches, [key]: change(before) } })
}

/**
 * One click on a branch: drawn, it is hidden; hidden, it is drawn. A hand
 * that only says what the rule says is dropped, so the choice records only
 * what departs from the rule.
 */
export function toggleBranch(layout: Layout, key: string, branch: Pick<GraphBranch, 'name' | 'author'>, defaultBranch: string): Layout {
  if (branch.name === defaultBranch) return layout
  const verdict = judgeBranch(branch.name, branch.author, key, defaultBranch, layout)
  const rule = ruleFor(branch.name, branch.author, layout)
  const without = (list: string[]): string[] => list.filter((name) => name !== branch.name)
  if (verdict.hiddenBy !== null) {
    return choose(layout, key, (choice) => ({ hidden: without(choice.hidden), shown: rule === null ? without(choice.shown) : [...without(choice.shown), branch.name] }))
  }
  return choose(layout, key, (choice) => ({ shown: without(choice.shown), hidden: rule === null ? [...without(choice.hidden), branch.name] : without(choice.hidden) }))
}

/** Show every branch of a repository. */
export function showAllBranches(layout: Layout, key: string, branches: Array<Pick<GraphBranch, 'name' | 'rule' | 'isDefault'>>): Layout {
  return choose(layout, key, () => ({ hidden: [], shown: branches.filter((branch) => !branch.isDefault && branch.rule !== null).map((branch) => branch.name) }))
}

/** Back to the rule alone for a repository. */
export function resetBranches(layout: Layout, key: string): Layout {
  const { [key]: _dropped, ...rest } = layout.branches
  return normalizeLayout({ ...layout, branches: rest })
}

/** What of the layout decides a repository's drawn branches: when it changes, the history is read again. */
export function maskSignature(layout: Layout, key: string): string {
  return JSON.stringify([layout.maskedBranches, layout.maskBotBranches, layout.branches[key] ?? null])
}

/**
 * The commits of a history that the drawn refs reach, with only their chips
 * and the tags': what git gives the desktop app when it is handed the drawn
 * refs alone (node/history.ts), done here on a history already in hand — the
 * demo's.
 */
export function drawnHistory(commits: GraphCommit[], drawn: RefHead[]): GraphCommit[] {
  const index = new Map(commits.map((commit) => [commit.sha, commit]))
  const reached = new Set<string>()
  const stack = drawn.filter((ref) => ref.kind !== 'tag').map((ref) => ref.sha)
  while (stack.length > 0) {
    const sha = stack.pop() as string
    const commit = index.get(sha)
    if (commit === undefined || reached.has(sha)) continue
    reached.add(sha)
    stack.push(...commit.parents)
  }
  const chips = new Set(drawn.map((ref) => `${ref.kind}:${ref.name}`))
  return commits.filter((commit) => reached.has(commit.sha)).map((commit) => ({ ...commit, refs: commit.refs.filter((ref) => ref.kind === 'tag' || chips.has(`${ref.kind}:${ref.name}`)) }))
}
