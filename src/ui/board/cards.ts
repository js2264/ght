/**
 * The cards on the board: one per repository, the same card in every view,
 * with the view's own body (SPECS §5).
 *
 * The head is what the repository *is* — its owner and name, whether it is a
 * fork (and of what), private or archived, and when anything last happened in
 * it. The body is what the view asks of it. Everything that names something on
 * GitHub is a link to it there: a SHA to its commit, a number to its pull
 * request, a ring to its run, a branch to its tree, a person to their profile.
 * The app is a map of where to go, and GitHub is where things are done.
 */

import type { Branch, CheckCounts, Commit, Issue, JobState, Metarepo, PackageInfo, Person, Pull, Release, RepoState, Run } from '../../model'
import { STATE_WORDS, isMoving, worst } from '../../engine/states'
import { el, link } from '../dom'
import type { IconName } from '../icons'
import { icon } from '../icons'
import { avatar, labelChip, num, ring } from '../marks'
import { elapsed, timeAgo } from '../time'
import { health, issuesShown, pullsShown, type Filters, type View } from './filters'
import { BUILD_STATE, REGISTRY_NAMES, behind } from '../repository'

/** Each segment of a branch name escaped, the slashes kept: `js/deck-cells`, never `js%2Fdeck-cells`. */
export function pathOf(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/')
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7)
}

/** What a card needs from the board besides its repository's state. */
export interface CardContext {
  /** The branch the reader picked on this card, or `null` for the most recently active one. */
  branchOf(key: string): string | null
  setBranch(key: string, branch: string): void
  selected: boolean
  /** Whether cards can be dragged: in the reader's own order only (SPECS §5.5). */
  draggable: boolean
  /** The signed-in login, for *mine*. */
  me: string | null
  /** The clock the card is drawn against. */
  at: number
}

/** The grip a card or a frame is dragged by: the drag's only handle, so a drag never starts on a link. */
function grip(what: string, draggable: boolean): HTMLElement {
  return el(
    'span',
    {
      class: 'card-grip',
      title: draggable ? `Drag to move ${what}; drop it on a card to make a metarepo` : `Drag to move ${what}: the board goes back to your order, the one cards move in`,
      attrs: { draggable: 'true', 'aria-hidden': 'true' },
    },
    icon('grip-vertical', { size: 14 }),
  )
}

/** A whole card. */
export function card(state: RepoState, view: View, filters: Filters, context: CardContext): HTMLElement {
  const repo = state.repo
  const node = el(
    'article',
    {
      class: `repo-card${context.selected ? ' is-selected' : ''}${filters.compact ? ' is-compact' : ''}`,
      attrs: { 'data-key': repo.key, 'data-health': health(state), tabindex: '-1', 'aria-label': repo.key },
    },
    head(state, context),
    body(state, view, filters, context),
  )
  return node
}

function head(state: RepoState, context: CardContext): HTMLElement {
  const repo = state.repo
  const running = state.runs.some((run) => isMoving(run.state))
  return el(
    'header',
    { class: 'card-head' },
    grip(repo.key, context.draggable),
    el(
      'div',
      { class: 'card-title' },
      link(`https://github.com/${repo.owner}`, { class: 'card-owner', text: `${repo.owner}/`, title: `${repo.owner} on GitHub` }),
      link(repo.url, { class: 'card-name', text: repo.name, title: repo.description === '' ? `${repo.key} on GitHub` : repo.description }),
      repo.private ? el('span', { class: 'card-mark', title: 'Private' }, icon('lock', { size: 12 })) : null,
      repo.archived ? el('span', { class: 'cx-chip card-chip', title: 'Archived: read-only on GitHub' }, icon('archive', { size: 11 }), 'archived') : null,
      repo.fork
        ? repo.parent === null
          ? el('span', { class: 'cx-chip card-chip', title: 'A fork' }, icon('git-fork', { size: 11 }), 'fork')
          : link(`https://github.com/${repo.parent}`, { class: 'cx-chip card-chip', title: `A fork of ${repo.parent}` }, icon('git-fork', { size: 11 }), repo.parent)
        : null,
    ),
    el(
      'div',
      { class: 'card-meta' },
      running ? el('span', { class: 'card-live', title: 'A workflow is running: this card is polled every few seconds' }, el('span', { class: 'live-dot' }), 'live') : null,
      timeAgo(state.activity, 'card-time'),
    ),
  )
}

function body(state: RepoState, view: View, filters: Filters, context: CardContext): HTMLElement {
  const content =
    view === 'commits'
      ? commits(state, filters, context)
      : view === 'pulls'
        ? pulls(state, filters, context)
        : view === 'issues'
          ? issues(state, filters, context)
          : view === 'releases'
            ? releases(state, filters)
            : actions(state, filters)
  return el(
    'div',
    { class: 'card-body' },
    ...content,
    state.problems.length === 0 ? null : el('p', { class: 'card-problem', title: state.problems.join('\n') }, icon('triangle-exclamation-point', { size: 12 }), state.problems[0] ?? ''),
  )
}

/**
 * A row's action (SPECS §3.8): a small button that opens its confirmation —
 * the window answers every `data-act` (src/app/App.ts). Shown on the row
 * under the pointer or with the keyboard in it.
 */
export function actButton(act: string, name: IconName, title: string, data: Record<string, string>): HTMLElement {
  return el('button', { class: 'row-act', type: 'button', title, attrs: { 'aria-label': title }, dataset: { act, ...data } }, icon(name, { size: 12 }))
}

function reading(what: string): HTMLElement {
  return el('p', { class: 'card-empty is-reading', text: `Reading ${what}…` })
}

function empty(text: string, href?: string, label?: string): HTMLElement {
  return el('p', { class: 'card-empty' }, text, href === undefined ? null : ' ', href === undefined ? null : link(href, { text: label ?? 'on GitHub' }))
}

/** A person's face and name, linked. */
function who(person: Person): HTMLElement {
  return el('span', { class: 'who' }, avatar(person, 16), el('span', { class: `who-name${person.bot ? ' is-bot' : ''}`, text: person.name }))
}

// ---- Commits ---------------------------------------------------------------

/**
 * The commits of one branch, with a dropdown of the others.
 *
 * The branch shown first is the one that **moved most recently** (the brief),
 * which is the default branch on a quiet day and the feature branch on a busy
 * one; picking another keeps it picked for that card until the app reloads.
 * Under the list, the other branches that moved lately, each with how far
 * ahead and behind the default branch it stands, linked to the repository at
 * that branch.
 */
function commits(state: RepoState, filters: Filters, context: CardContext): HTMLElement[] {
  if (!state.loaded.branches) return [reading('the branches')]
  if (state.branches.length === 0) return [empty('No branch has been pushed.', state.repo.url, 'Open it on GitHub')]
  const repo = state.repo
  const picked = context.branchOf(repo.key)
  const branch = state.branches.find((candidate) => candidate.name === picked) ?? state.branches[0] as Branch
  const select = el('select', { class: 'cx-select branch-select', attrs: { 'aria-label': `Branch of ${repo.key}` } })
  for (const candidate of state.branches) {
    const option = el('option', { value: candidate.name, text: `${candidate.name}${candidate.name === repo.defaultBranch ? ' (default)' : ''}` })
    select.appendChild(option)
  }
  select.value = branch.name
  select.addEventListener('change', () => context.setBranch(repo.key, select.value))

  const list = branch.commits.filter((commit) => !filters.hideBots || !commit.author.bot).slice(0, filters.compact ? 4 : 6)
  const rows = list.length === 0 ? [empty(branch.commits.length === 0 ? 'No commit read on this branch.' : 'Only bots committed here lately.')] : list.map((commit) => commitRow(commit, repo.key))

  const others = state.branches.filter((candidate) => candidate.name !== branch.name).slice(0, 4)
  const parts: Array<HTMLElement | null> = [
    el(
      'div',
      { class: 'card-row card-toolbar' },
      icon('git-branch', { size: 14, class: 'muted' }),
      select,
      el('span', { class: 'card-sub' }, `${state.branches.length} branch${state.branches.length === 1 ? '' : 'es'}`),
      link(`${repo.url}/commits/${pathOf(branch.name)}`, { class: 'card-out', title: `Every commit on ${branch.name}, on GitHub` }, icon('arrow-up-right', { size: 13 })),
    ),
    el('ol', { class: 'commit-list' }, ...rows.map((row) => (row.tagName === 'LI' ? row : el('li', {}, row)))),
    filters.branches && others.length > 0
      ? el('div', { class: 'branch-strip', attrs: { 'aria-label': 'Other recently moved branches' } }, ...others.map((other) => branchChip(state, other)))
      : null,
  ]
  return parts.filter((node): node is HTMLElement => node !== null)
}

/**
 * A commit's checks as a ring and how many are fine of how many — *3/4* —
 * and, under the pointer, each of them (src/ui/checksCard.ts).
 */
export function checksMark(state: JobState, counts: CheckCounts | null, repo: string, sha: string): HTMLElement {
  const words = counts === null ? `Checks: ${STATE_WORDS[state]}` : `Checks: ${STATE_WORDS[state]} — ${counts.ok} of ${counts.total} fine`
  return el(
    'span',
    { class: 'checks-mark', attrs: { 'aria-label': words }, dataset: sha === '' || state === 'never' ? {} : { checksRepo: repo, checksSha: sha, checksState: state } },
    ring(state),
    counts === null || counts.total === 0 ? null : el('span', { class: `check-count is-${state}`, text: `${counts.ok}/${counts.total}` }),
  )
}

function commitRow(commit: Commit, repo: string): HTMLElement {
  return el(
    'li',
    { class: 'commit-row' },
    checksMark(commit.checks, commit.counts, repo, commit.sha),
    link(commit.url, { class: 'sha', text: shortSha(commit.sha), title: commit.sha }),
    link(commit.url, { class: 'commit-text', text: commit.headline, title: commit.headline }),
    who(commit.author),
    timeAgo(commit.date, 'row-time'),
  )
}

function branchChip(state: RepoState, branch: Branch): HTMLElement {
  const repo = state.repo
  const isDefault = branch.name === repo.defaultBranch
  // A branch's name goes to the repository at that branch, its landing page as GitHub shows it.
  const href = `${repo.url}/tree/${pathOf(branch.name)}`
  const title = isDefault
    ? `${branch.name}, the default branch`
    : `${branch.name}: ${branch.ahead ?? '?'} ahead of ${repo.defaultBranch}, ${branch.behind ?? '?'} behind — the repository at ${branch.name}, on GitHub`
  return link(
    href,
    { class: `branch-chip${isDefault ? ' is-default' : ''}`, title },
    el('span', { class: 'branch-name', text: branch.name }),
    isDefault || branch.ahead === null ? null : el('span', { class: 'branch-count' }, icon('arrow-up', { size: 10 }), String(branch.ahead)),
    isDefault || branch.behind === null ? null : el('span', { class: 'branch-count' }, icon('arrow-down', { size: 10 }), String(branch.behind)),
    timeAgo(branch.date, 'branch-time'),
  )
}

// ---- Pull requests ---------------------------------------------------------

/**
 * The open pull requests, people's first and the bots' folded.
 *
 * A bot's pull request is a different errand from a person's — a version
 * bump to check is green and press merge on, not a change to read — so the
 * bots' are folded into one line that says how many there are and how their
 * checks stand, and opens into the list (the brief's "Dependabot PRs folded").
 * The few most recently merged and closed come in the same request as the
 * open ones, and are drawn under them, greyed (SPECS §5.2).
 */
function pulls(state: RepoState, filters: Filters, context: CardContext): HTMLElement[] {
  if (!state.loaded.pulls) return [reading('the pull requests')]
  const { open, closed } = pullsShown(state, filters, context.me, context.at)
  if (open.length === 0 && closed.length === 0) return [empty('No open pull request.', `${state.repo.url}/pulls`, 'Pull requests on GitHub')]
  const people = filters.foldBots ? open.filter((pull) => !pull.author.bot) : open
  const bots = filters.foldBots ? open.filter((pull) => pull.author.bot) : []
  const limit = filters.compact ? 3 : 6
  const out: HTMLElement[] = []
  if (people.length > 0) out.push(el('ol', { class: 'pull-list' }, ...people.slice(0, limit).map((pull) => pullRow(pull))))
  if (people.length > limit) out.push(el('p', { class: 'card-more' }, link(`${state.repo.url}/pulls`, { text: `${people.length - limit} more on GitHub` })))
  if (bots.length > 0) out.push(botFold(state, bots))
  if (open.length === 0) out.push(el('p', { class: 'card-empty', text: 'Nothing open.' }))
  // The recently closed and merged, greyed, under what is open — the brief's
  // "show the closed PRs in grey", and gone while the top bar says only open.
  if (closed.length > 0) {
    out.push(
      el('div', { class: 'card-subhead', text: 'recently closed' }),
      el('ol', { class: 'pull-list is-closed' }, ...closed.slice(0, filters.compact ? 2 : 3).map((pull) => pullRow(pull))),
    )
  }
  return out
}

export function pullRow(pull: Pull, withRepo = false): HTMLElement {
  if (pull.state !== 'open') return closedRow(pull, withRepo)
  const review =
    pull.draft
      ? el('span', { class: 'cx-chip', title: 'A draft: not asking for review yet' }, icon('git-pull-request-draft', { size: 11 }), 'draft')
      : pull.review === 'approved'
        ? el('span', { class: 'cx-badge cx-badge--ok pill', title: 'Approved' }, 'approved')
        : pull.review === 'changes'
          ? el('span', { class: 'cx-badge cx-badge--warn pill', title: 'A reviewer asked for changes' }, 'changes requested')
          : pull.review === 'required'
            ? el('span', { class: 'cx-badge cx-badge--plain pill', title: 'Waiting for a review' }, icon('eye', { size: 11 }), 'review')
            : null
  return el(
    'li',
    { class: `pull-row${pull.draft ? ' is-draft' : ''}` },
    el(
      'div',
      { class: 'pull-line' },
      link(`${pull.url}/checks`, { class: 'pull-ring' }, checksMark(pull.checks, pull.counts, pull.repo, pull.headSha)),
      link(pull.url, { class: 'pull-number', text: withRepo ? `${pull.repo}#${pull.number}` : `#${pull.number}`, title: `${pull.repo}#${pull.number}` }),
      link(pull.url, { class: 'pull-title', text: pull.title, title: pull.title }),
    ),
    el(
      'div',
      { class: 'pull-facts' },
      who(pull.author),
      review,
      pull.mergeable === false ? el('span', { class: 'cx-badge cx-badge--danger pill', title: 'Conflicts with its base branch' }, 'conflicts') : null,
      pull.additions + pull.deletions > 0 ? link(`${pull.url}/files`, { class: 'diffstat', title: `${pull.additions} lines added, ${pull.deletions} removed` }, `+${pull.additions} −${pull.deletions}`) : null,
      pull.comments > 0 ? el('span', { class: 'fact', title: `${pull.comments} comment${pull.comments === 1 ? '' : 's'}` }, icon('message-square', { size: 11 }), String(pull.comments)) : null,
      ...pull.labels.slice(0, 2).map((label) => labelChip(label)),
      timeAgo(pull.updatedAt, 'row-time'),
    ),
    // A pull request elsewhere — in the queues — is acted on on GitHub; a draft is neither approved nor merged.
    withRepo || pull.draft
      ? null
      : el(
          'span',
          { class: 'row-acts' },
          actButton('approve', 'check', `Approve #${pull.number}…`, { repo: pull.repo, pull: String(pull.number) }),
          pull.mergeable === false ? null : actButton('merge', 'git-merge', `Merge #${pull.number}…`, { repo: pull.repo, pull: String(pull.number) }),
        ),
  )
}

/** A closed or merged pull request: greyed, with the word and the mark that say which (never colour alone). */
function closedRow(pull: Pull, withRepo: boolean): HTMLElement {
  const merged = pull.state === 'merged'
  return el(
    'li',
    { class: `pull-row is-closed is-${pull.state}` },
    el(
      'div',
      { class: 'pull-line' },
      el('span', { class: 'pull-closed-mark', title: merged ? 'Merged' : 'Closed without merging' }, icon(merged ? 'git-merge' : 'x', { size: 13 })),
      link(pull.url, { class: 'pull-number', text: withRepo ? `${pull.repo}#${pull.number}` : `#${pull.number}`, title: `${pull.repo}#${pull.number}` }),
      link(pull.url, { class: 'pull-title', text: pull.title, title: pull.title }),
    ),
    el(
      'div',
      { class: 'pull-facts' },
      who(pull.author),
      el('span', { class: 'cx-chip pill-closed', text: merged ? 'merged' : 'closed' }),
      pull.closedAt === null ? null : timeAgo(pull.closedAt, 'row-time'),
    ),
  )
}

// ---- Issues (SPECS §5.6) -------------------------------------------------------

/** What a closed issue's reason says, in words: never the grey alone. */
const CLOSED_WORDS: Record<NonNullable<Issue['reason']>, string> = { completed: 'completed', not_planned: 'not planned', duplicate: 'duplicate' }

/**
 * The open issues, most recently updated first, and under them the recently
 * closed, greyed, each with its mark and its word; the rest on GitHub.
 */
function issues(state: RepoState, filters: Filters, context: CardContext): HTMLElement[] {
  if (!state.loaded.issues) return [reading('the issues')]
  const { open, closed } = issuesShown(state, filters, context.me, context.at)
  if (open.length === 0 && closed.length === 0) return [empty('No open issue.', `${state.repo.url}/issues`, 'Issues on GitHub')]
  const limit = filters.compact ? 3 : 6
  const out: HTMLElement[] = []
  if (open.length > 0) out.push(el('ol', { class: 'pull-list issue-list' }, ...open.slice(0, limit).map((issue) => issueRow(issue))))
  // The facts count every open issue; the list holds the fifty updated last.
  const total = filters.mine ? open.length : Math.max(open.length, state.info?.issues ?? 0)
  if (total > Math.min(limit, open.length) && open.length > 0) out.push(el('p', { class: 'card-more' }, link(`${state.repo.url}/issues`, { text: `${num(total - Math.min(limit, open.length))} more on GitHub` })))
  if (open.length === 0) out.push(el('p', { class: 'card-empty', text: 'Nothing open.' }))
  if (closed.length > 0) {
    out.push(el('div', { class: 'card-subhead', text: 'recently closed' }), el('ol', { class: 'pull-list is-closed' }, ...closed.slice(0, filters.compact ? 2 : 3).map((issue) => issueRow(issue))))
  }
  return out
}

export function issueRow(issue: Issue, withRepo = false): HTMLElement {
  const closed = issue.state === 'closed'
  const reason = issue.reason ?? 'completed'
  const number = withRepo ? `${issue.repo}#${issue.number}` : `#${issue.number}`
  return el(
    'li',
    { class: `pull-row issue-row${closed ? ` is-closed is-${reason}` : ''}` },
    el(
      'div',
      { class: 'pull-line' },
      el('span', { class: `issue-mark${closed ? '' : ' is-open'}`, title: closed ? `Closed: ${CLOSED_WORDS[reason]}` : 'Open' }, icon(closed ? (reason === 'completed' ? 'circle-check' : 'circle-slash') : 'circle-dot', { size: 13 })),
      link(issue.url, { class: 'pull-number', text: number, title: `${issue.repo}#${issue.number}` }),
      link(issue.url, { class: 'pull-title', text: issue.title, title: issue.title }),
    ),
    el(
      'div',
      { class: 'pull-facts' },
      who(issue.author),
      closed ? el('span', { class: 'cx-chip pill-closed', text: CLOSED_WORDS[reason] }) : null,
      ...issue.assignees.slice(0, 2).map((person) => el('span', { class: 'fact assignee', title: `Assigned to ${person.name}` }, icon('user-check', { size: 11 }), person.name)),
      issue.comments > 0 ? el('span', { class: 'fact', title: `${issue.comments} comment${issue.comments === 1 ? '' : 's'}` }, icon('message-square', { size: 11 }), String(issue.comments)) : null,
      ...issue.labels.slice(0, 2).map((label) => labelChip(label)),
      timeAgo(closed && issue.closedAt !== null ? issue.closedAt : issue.updatedAt, 'row-time'),
    ),
  )
}

// ---- Releases (SPECS §5.7) ------------------------------------------------------

/**
 * The latest release, what the default branch holds since it, the draft
 * waiting, what each registry serves — and says when one is behind — then the
 * releases before it.
 */
function releases(state: RepoState, filters: Filters): HTMLElement[] {
  if (!state.loaded.releases) return [reading('the releases')]
  const repo = state.repo
  const published = state.releases.filter((release) => !release.draft)
  const latest = published.find((release) => !release.prerelease) ?? published[0] ?? null
  if (latest === null && state.packages.length === 0) return [empty('No release yet.', `${repo.url}/releases/new`, 'Draft one on GitHub')]
  const out: HTMLElement[] = []
  if (latest !== null) {
    out.push(
      el(
        'div',
        { class: 'release-latest' },
        icon('tag', { size: 14, class: 'release-mark' }),
        link(latest.url, { class: 'release-tag', text: latest.tag, title: `${latest.tag} on GitHub` }),
        latest.name !== latest.tag ? el('span', { class: 'release-name', text: latest.name, title: latest.name }) : null,
        latest.prerelease ? el('span', { class: 'cx-chip', text: 'pre-release' }) : null,
        timeAgo(latest.publishedAt, 'row-time'),
      ),
    )
    const since = state.unreleased
    if (since !== null && since.tag === latest.tag) {
      out.push(
        since.commits === 0
          ? el('p', { class: 'release-since' }, icon('check', { size: 12 }), `${repo.defaultBranch} is where ${latest.tag} is.`)
          : el('p', { class: 'release-since has-commits' }, icon('git-commit-horizontal', { size: 12 }), link(since.url, { text: `${num(since.commits)} commit${since.commits === 1 ? '' : 's'} on ${repo.defaultBranch}`, title: `What ${repo.defaultBranch} holds since ${latest.tag}, on GitHub` }), ` since ${latest.tag}`),
      )
    }
  } else out.push(el('p', { class: 'card-empty', text: 'No release on GitHub.' }))
  const draft = state.releases.find((release) => release.draft)
  if (draft !== undefined) out.push(el('p', { class: 'release-draft' }, icon('pencil', { size: 12 }), 'a draft waits: ', link(draft.url, { text: draft.name, title: `The draft ${draft.name}, on GitHub` })))
  if (state.packages.length > 0) out.push(el('ul', { class: 'release-packages' }, ...state.packages.map((pkg) => packageLine(pkg, latest))))
  const earlier = published.filter((release) => release !== latest).slice(0, filters.compact ? 2 : 4)
  if (earlier.length > 0) {
    out.push(
      el('div', { class: 'card-subhead', text: 'before' }),
      el('ol', { class: 'release-list' }, ...earlier.map((release) => el('li', { class: 'release-row' }, link(release.url, { class: 'release-tag', text: release.tag }), release.prerelease ? el('span', { class: 'cx-chip', text: 'pre-release' }) : null, timeAgo(release.publishedAt, 'row-time')))),
    )
  }
  return out
}

/** What one registry serves: its version, Bioconductor's builds as rings, and whether it is behind GitHub's latest release. */
function packageLine(pkg: PackageInfo, latest: Release | null): HTMLElement {
  const late = behind(latest, pkg)
  return el(
    'li',
    { class: `release-package${late === null ? '' : ' is-behind'}` },
    el('span', { class: 'release-registry', text: REGISTRY_NAMES[pkg.registry] }),
    link(pkg.url, { class: 'release-version', text: pkg.version ?? '—', title: `${pkg.name} on ${REGISTRY_NAMES[pkg.registry]}` }),
    pkg.build === null ? null : ring(BUILD_STATE[pkg.build.release], `release build: ${pkg.build.release}`),
    pkg.devel === null ? null : el('span', { class: 'release-devel', title: 'Bioconductor devel' }, 'devel ', pkg.devel),
    pkg.build === null ? null : ring(BUILD_STATE[pkg.build.devel], `devel build: ${pkg.build.devel}`),
    late === null ? null : el('span', { class: 'release-behind' }, icon('hourglass', { size: 11 }), `behind ${late}`),
  )
}

function botFold(state: RepoState, bots: Pull[]): HTMLElement {
  const passing = bots.filter((pull) => pull.checks === 'done').length
  const failing = bots.filter((pull) => pull.checks === 'failed').length
  const moving = bots.filter((pull) => isMoving(pull.checks)).length
  const names = [...new Set(bots.map((pull) => pull.author.name.replace(/\[bot\]$/, '')))]
  const words = [`${passing} passing`, failing > 0 ? `${failing} failing` : '', moving > 0 ? `${moving} running` : ''].filter((word) => word !== '').join(' · ')
  return el(
    'details',
    { class: 'bot-fold' },
    el(
      'summary',
      { class: 'bot-summary' },
      icon('bot', { size: 13 }),
      el('span', { class: 'bot-title', text: `${bots.length} ${names.length === 1 ? capital(names[0] ?? 'bot') : 'bot'} pull request${bots.length === 1 ? '' : 's'}` }),
      el('span', { class: 'bot-rings' }, ...bots.slice(0, 8).map((pull) => ring(pull.checks, `#${pull.number}: ${STATE_WORDS[pull.checks]}`))),
      el('span', { class: 'card-sub', text: words }),
      icon('chevron-down', { size: 13, class: 'bot-chevron' }),
    ),
    el('ol', { class: 'pull-list' }, ...bots.map((pull) => pullRow(pull))),
    el('p', { class: 'card-more' }, link(`${state.repo.url}/pulls?q=is%3Apr+is%3Aopen+author%3Aapp%2Fdependabot`, { text: 'Dependabot’s on GitHub' })),
  )
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// ---- Actions ---------------------------------------------------------------

/**
 * What the workflows are doing, the default branch first.
 *
 * At the top, every run that is going now, on any branch, with its jobs
 * counted and its clock running. Then one row per workflow: its name and the
 * strip of its last runs **on the default branch**, oldest to newest, so the
 * newest sits beside its outcome and time flows the way it reads. Then, unless
 * the top bar says *default branch only*, the latest runs on every other
 * branch — pull requests, feature branches — as the brief's "all branches,
 * with the default branch first". Logs stay on GitHub: each ring is a link to
 * its run.
 */
function actions(state: RepoState, filters: Filters): HTMLElement[] {
  if (!state.loaded.runs) return [reading('the runs')]
  const repo = state.repo
  if (state.runs.length === 0 && state.workflows.length === 0) return [empty('No workflow here.', `${repo.url}/actions`, 'Actions on GitHub')]
  const out: HTMLElement[] = []

  const going = state.runs.filter((run) => isMoving(run.state))
  if (going.length > 0) out.push(el('ol', { class: 'run-list is-going' }, ...going.slice(0, 4).map((run) => goingRow(run, repo.key))))

  const flows = workflowRows(state)
  if (flows.length > 0) out.push(el('ol', { class: 'flow-list' }, ...flows.slice(0, filters.compact ? 4 : 8)))

  if (!filters.defaultOnly) {
    const elsewhere = state.runs.filter((run) => run.branch !== repo.defaultBranch && !isMoving(run.state))
    const latestPerBranch = new Map<string, Run>()
    for (const run of elsewhere) if (!latestPerBranch.has(`${run.branch}\u0000${run.workflowId}`)) latestPerBranch.set(`${run.branch}\u0000${run.workflowId}`, run)
    const rows = [...latestPerBranch.values()].slice(0, filters.compact ? 2 : 4)
    if (rows.length > 0) {
      out.push(el('div', { class: 'card-subhead', text: 'other branches' }), el('ol', { class: 'run-list' }, ...rows.map((run) => runRow(run, repo.key))))
    }
  }
  if (out.length === 0) out.push(empty('No run yet.', `${repo.url}/actions`, 'Actions on GitHub'))
  return out
}

function goingRow(run: Run, repo: string): HTMLElement {
  const jobs = run.jobs
  const fraction = jobs === null || jobs.total === 0 ? null : jobs.done / jobs.total
  const bar = el('div', { class: `cx-progress run-progress${fraction === null ? ' cx-progress--indeterminate' : ''}`, attrs: { role: 'progressbar', 'aria-label': 'Jobs done' } }, el('div', { class: 'cx-progress__fill' }))
  if (fraction !== null) {
    ;(bar.firstElementChild as HTMLElement).style.width = `${Math.round(fraction * 100)}%`
    bar.setAttribute('aria-valuenow', String(Math.round(fraction * 100)))
  }
  return el(
    'li',
    { class: 'going-row' },
    el(
      'div',
      { class: 'run-line' },
      link(run.url, { class: 'run-ring', title: `${run.name} #${run.number}: ${STATE_WORDS[run.state]}` }, ring(run.state)),
      link(run.url, { class: 'run-name', text: run.name, title: run.title }),
      el('span', { class: 'run-number', text: `#${run.number}` }),
      el('span', { class: 'branch-tag', text: run.branch, title: `${run.event} on ${run.branch}` }),
      el('span', { class: 'run-clock' }, icon('timer', { size: 11 }), run.state === 'queued' ? el('span', { text: 'queued' }) : elapsed(run.startedAt)),
    ),
    el(
      'div',
      { class: 'run-progress-line' },
      bar,
      el('span', { class: 'run-jobs', text: jobs === null ? 'reading jobs…' : `${jobs.done}/${jobs.total} jobs${jobs.failed > 0 ? `, ${jobs.failed} failed` : ''}` }),
    ),
    el('span', { class: 'row-acts' }, actButton('cancel-run', 'square', `Cancel ${run.name} #${run.number}…`, { repo, run: String(run.id) })),
  )
}

function workflowRows(state: RepoState): HTMLElement[] {
  const repo = state.repo
  const byFlow = new Map<number, Run[]>()
  for (const run of state.runs) {
    if (run.branch !== repo.defaultBranch) continue
    const list = byFlow.get(run.workflowId) ?? []
    list.push(run)
    byFlow.set(run.workflowId, list)
  }
  const known = new Map(state.workflows.map((flow) => [flow.id, flow]))
  const ids = [...new Set([...state.workflows.filter((flow) => flow.active).map((flow) => flow.id), ...byFlow.keys()])]
  const rows = ids
    .map((id) => ({ id, runs: byFlow.get(id) ?? [], flow: known.get(id) }))
    .filter((row) => row.runs.length > 0 || row.flow !== undefined)
    .sort((a, b) => ((a.runs[0]?.createdAt ?? '') < (b.runs[0]?.createdAt ?? '') ? 1 : -1))
  return rows.map(({ runs, flow }) => {
    const name = flow?.name ?? runs[0]?.name ?? 'workflow'
    const latestRun = runs[0]
    const strip = runs.slice(0, 10).reverse()
    return el(
      'li',
      { class: `flow-row is-${latestRun?.state ?? 'never'}` },
      link(flow?.url ?? `${repo.url}/actions`, { class: 'flow-name', text: name, title: flow?.path ?? name }),
      el(
        'span',
        { class: 'flow-strip', attrs: { 'aria-label': `${name}: the last ${strip.length} runs on ${repo.defaultBranch}` } },
        ...strip.map((run, index) =>
          link(run.url, { class: `flow-ring${index === strip.length - 1 ? ' is-latest' : ''}`, title: `#${run.number} · ${STATE_WORDS[run.state]} · ${run.event} · ${run.title}` }, ring(run.state)),
        ),
      ),
      latestRun === undefined ? el('span', { class: 'card-sub', text: 'no run on the default branch' }) : timeAgo(latestRun.createdAt, 'row-time'),
      el(
        'span',
        { class: 'row-acts' },
        latestRun?.state === 'failed' ? actButton('rerun-failed', 'rotate-ccw', `Re-run the failed jobs of ${name} #${latestRun.number}…`, { repo: repo.key, run: String(latestRun.id) }) : null,
        flow === undefined ? null : actButton('dispatch', 'play', `Run ${name} by hand…`, { repo: repo.key, workflow: String(flow.id) }),
      ),
    )
  })
}

function runRow(run: Run, repo: string): HTMLElement {
  return el(
    'li',
    { class: 'run-row' },
    link(run.url, { class: 'run-ring', title: STATE_WORDS[run.state] }, ring(run.state)),
    link(run.url, { class: 'run-name', text: run.name, title: run.title }),
    el('span', { class: 'branch-tag', text: run.branch, title: `${run.event} on ${run.branch}` }),
    timeAgo(run.updatedAt, 'row-time'),
    run.state === 'failed' ? el('span', { class: 'row-acts' }, actButton('rerun-failed', 'rotate-ccw', `Re-run the failed jobs of ${run.name} #${run.number}…`, { repo, run: String(run.id) })) : null,
  )
}

// ---- The queues: two cards that are not one repository ---------------------

/**
 * The two queues a maintainer works from, at the head of the pull request
 * view (the brief's "cross-repo cards"): what asks for your review anywhere,
 * and your own pull requests in repositories ght does not track — upstream
 * of a fork, in somebody else's project.
 */
export function queueCard(kind: 'review' | 'elsewhere', list: Pull[], loaded: boolean, compact: boolean): HTMLElement {
  const title = kind === 'review' ? 'Review requested from you' : 'Your pull requests elsewhere'
  const query = kind === 'review' ? 'is:open is:pr review-requested:@me archived:false' : 'is:open is:pr author:@me archived:false'
  return el(
    'article',
    { class: `repo-card queue-card${compact ? ' is-compact' : ''}`, attrs: { 'data-queue': kind, 'data-health': worst(list.map((pull) => pull.checks)), 'aria-label': title } },
    el(
      'header',
      { class: 'card-head' },
      el('div', { class: 'card-title' }, icon(kind === 'review' ? 'user-check' : 'git-pull-request', { size: 15, class: 'queue-mark' }), el('span', { class: 'card-name', text: title }), el('span', { class: 'cx-count', text: String(list.length) })),
      el('div', { class: 'card-meta' }, link(`https://github.com/pulls?q=${encodeURIComponent(query)}`, { class: 'card-out', title: 'The same search on GitHub' }, icon('arrow-up-right', { size: 13 }))),
    ),
    el(
      'div',
      { class: 'card-body' },
      !loaded
        ? reading('the queue')
        : list.length === 0
          ? empty(kind === 'review' ? 'Nobody is waiting for your review.' : 'No pull request of yours is open elsewhere.')
          : el('ol', { class: 'pull-list' }, ...list.slice(0, compact ? 4 : 8).map((pull) => pullRow(pull, true))),
    ),
  )
}

// ---- Metarepos: a frame of cards, or one summary card (SPECS §5.5) ----------

export interface MetaContext {
  selected: boolean
  /** A member is selected: folded, the metarepo's card stands for it. */
  holds: boolean
  draggable: boolean
  onFold(name: string, folded: boolean): void
  onRename(name: string): void
  onDissolve(name: string): void
}

function metaFacts(members: RepoState[]): { pulls: number; running: number; failing: number; worst: ReturnType<typeof health> } {
  return {
    pulls: members.reduce((sum, state) => sum + state.pulls.length, 0),
    running: members.reduce((sum, state) => sum + state.runs.filter((run) => isMoving(run.state)).length, 0),
    failing: members.filter((state) => health(state) === 'failed').length,
    worst: worst(members.map((state) => health(state))),
  }
}

function metaButtons(meta: Metarepo, context: MetaContext): HTMLElement {
  const button = (name: Parameters<typeof icon>[0], title: string, run: () => void, extra: string): HTMLButtonElement => {
    const node = el('button', { class: `btn btn-icon meta-action ${extra}`, type: 'button', title, attrs: { 'aria-label': title } }, icon(name, { size: 14 }))
    node.addEventListener('click', (event) => {
      event.stopPropagation()
      run()
    })
    return node
  }
  return el(
    'span',
    { class: 'meta-actions' },
    button('pencil', `Rename ${meta.name}`, () => context.onRename(meta.name), 'meta-rename'),
    button('ungroup', `Dissolve ${meta.name}: its repositories stand where it stood`, () => context.onDissolve(meta.name), 'meta-dissolve'),
    button(meta.folded ? 'chevron-down' : 'chevron-up', meta.folded ? `Open ${meta.name} into its cards` : `Fold ${meta.name} into one card`, () => context.onFold(meta.name, !meta.folded), 'meta-fold'),
  )
}

/** A metarepo open: its name across the board, and its members' cards in a frame. */
export function metaFrame(meta: Metarepo, members: RepoState[], cards: HTMLElement[], context: MetaContext): HTMLElement {
  const facts = metaFacts(members)
  return el(
    'section',
    {
      class: `meta-frame${context.selected ? ' is-selected' : ''}`,
      attrs: { 'data-key': `meta:${meta.name}`, 'data-meta': meta.name, 'data-health': facts.worst, tabindex: '-1', 'aria-label': `Metarepo ${meta.name}` },
    },
    el(
      'header',
      { class: 'meta-head' },
      grip(meta.name, context.draggable),
      icon('layers', { size: 16, class: 'meta-mark' }),
      el('h2', { class: 'meta-name', text: meta.name, title: 'Double-click to rename' }),
      el('span', { class: 'cx-count', text: String(meta.repos.length) }),
      el('span', { class: 'meta-rings' }, ...members.map((state) => ring(health(state), `${state.repo.name}: ${STATE_WORDS[health(state)]}`))),
      el(
        'span',
        { class: 'meta-facts' },
        `${num(facts.pulls)} open PR${facts.pulls === 1 ? '' : 's'}`,
        facts.running > 0 ? ` · ${facts.running} running` : '',
        facts.failing > 0 ? ` · ${facts.failing} failing` : '',
      ),
      metaButtons(meta, context),
    ),
    cards.length === 0
      ? el('p', { class: 'meta-empty', text: members.length === 0 ? 'Drop a card here to add it to this metarepo.' : 'Nothing here passes the filters.' })
      : el('div', { class: 'meta-grid' }, ...cards),
  )
}

/** A metarepo folded: one card, a line per member. */
export function metaSummary(meta: Metarepo, members: RepoState[], context: MetaContext & { compact: boolean }): HTMLElement {
  const facts = metaFacts(members)
  return el(
    'article',
    {
      class: `repo-card meta-card${context.selected ? ' is-selected' : ''}${context.holds ? ' holds-selection' : ''}${context.compact ? ' is-compact' : ''}`,
      attrs: { 'data-key': `meta:${meta.name}`, 'data-meta': meta.name, 'data-health': facts.worst, tabindex: '-1', 'aria-label': `Metarepo ${meta.name}, folded` },
    },
    el(
      'header',
      { class: 'card-head' },
      grip(meta.name, context.draggable),
      el('div', { class: 'card-title' }, icon('layers', { size: 15, class: 'meta-mark' }), el('span', { class: 'card-name meta-name', text: meta.name, title: 'Double-click to rename' }), el('span', { class: 'cx-count', text: String(meta.repos.length) })),
      el('div', { class: 'card-meta' }, metaButtons(meta, context)),
    ),
    el(
      'div',
      { class: 'card-body' },
      members.length === 0
        ? el('p', { class: 'card-empty', text: 'Drop a card here to add it to this metarepo.' })
        : el(
            'ol',
            { class: 'meta-members' },
            ...members.map((state) => {
              const running = state.runs.filter((run) => isMoving(run.state)).length
              return el(
                'li',
                { class: 'meta-member', attrs: { 'data-morph': `member:${state.repo.key}` } },
                ring(health(state), `Default branch: ${STATE_WORDS[health(state)]}`),
                link(state.repo.url, { class: 'meta-member-name', text: state.repo.name, title: state.repo.key }),
                running > 0 ? el('span', { class: 'drawer-fact is-running', title: `${running} running` }, icon('circle-play', { size: 12 }), String(running)) : el('span'),
                state.pulls.length > 0 ? el('span', { class: 'drawer-fact', title: `${state.pulls.length} open pull requests` }, icon('git-pull-request', { size: 12 }), String(state.pulls.length)) : el('span'),
                timeAgo(state.activity, 'row-time'),
              )
            }),
          ),
      el('p', { class: 'meta-total' }, `${num(facts.pulls)} open PR${facts.pulls === 1 ? '' : 's'} · ${facts.running} running · ${facts.failing} failing`),
    ),
  )
}
