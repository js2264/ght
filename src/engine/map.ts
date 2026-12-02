/**
 * GitHub's answers, turned into the model (src/model.ts), and the GraphQL
 * queries that ask for them.
 *
 * Pure functions over parsed JSON, so each is tested on a recorded answer
 * rather than on the network (test/map.test.ts). Every field is read
 * defensively: an answer is untrusted input, and a missing field is a card
 * that says less, never a card that throws.
 */

import type { Branch, CheckCounts, CheckItem, Commit, CommitDetail, CommitFile, Issue, Label, Notice, NoticeKind, NoticeReason, Person, Pull, Release, Repo, RepoInfo, ReviewState, Run, Unreleased, Workflow } from '../model'
import { NOBODY, REPO_KEY, repoKey } from '../model'
import { detectPackages } from './packages'
import { rollupState, runState } from './states'

type Json = Record<string, unknown>

function obj(value: unknown): Json {
  return typeof value === 'object' && value !== null ? (value as Json) : {}
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function int(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** A GitHub user from REST (`login`, `avatar_url`, `html_url`, `type`). */
export function restPerson(value: unknown): Person {
  const user = obj(value)
  const login = str(user['login'])
  if (login === '') return NOBODY
  return {
    login,
    name: login,
    avatar: str(user['avatar_url']) || null,
    url: str(user['html_url']) || `https://github.com/${login}`,
    bot: user['type'] === 'Bot' || login.endsWith('[bot]'),
  }
}

/** An actor from GraphQL (`login`, `avatarUrl`, `url`, `__typename`). */
export function graphPerson(value: unknown, gitName = ''): Person {
  const actor = obj(value)
  const login = str(actor['login'])
  if (login === '') return gitName === '' ? NOBODY : { ...NOBODY, name: gitName }
  const bot = actor['__typename'] === 'Bot' || login.endsWith('[bot]')
  return {
    login: bot && !login.endsWith('[bot]') ? `${login}[bot]` : login,
    name: bot && !login.endsWith('[bot]') ? `${login}[bot]` : login,
    avatar: str(actor['avatarUrl']) || null,
    url: str(actor['url']) || null,
    bot,
  }
}

/** A repository from a REST list (`/user/repos`, `/orgs/{org}/repos`). */
export function restRepo(value: unknown): Repo | null {
  const repo = obj(value)
  const owner = str(obj(repo['owner'])['login'])
  const name = str(repo['name'])
  if (owner === '' || name === '') return null
  return {
    key: repoKey(owner, name),
    owner,
    name,
    url: str(repo['html_url'], `https://github.com/${owner}/${name}`),
    description: str(repo['description']),
    private: repo['private'] === true,
    fork: repo['fork'] === true,
    parent: str(obj(repo['parent'])['full_name']) || null,
    archived: repo['archived'] === true,
    defaultBranch: str(repo['default_branch'], 'main'),
    pushedAt: str(repo['pushed_at']),
    language: str(repo['language']) || null,
    stars: int(repo['stargazers_count']),
    // Only a list asked for with a token says it: `permissions` is yours on this repository.
    admin: obj(repo['permissions'])['admin'] === true,
  }
}

// ---- branches and their commits --------------------------------------------

/**
 * The branches that moved most recently, each with its latest commits and
 * their checks, and each compared with the default branch.
 *
 * `compare(headRef: $default)` on a branch compares *it* as the base with the
 * default branch as the head, so its `aheadBy` is what the default branch has
 * that the branch has not — the branch's *behind* — and the other way round.
 * The repository's own fields come too, because the REST list has no
 * `parent` for a fork.
 */
/**
 * What a rollup says of its checks one by one, counted by state: enough for
 * *3/4* beside a ring, at the cost of one context each. The checks
 * themselves are read only when a ring is pointed at ({@link CHECKS_QUERY}).
 */
const ROLLUP_COUNTS = 'contexts(first: 1) { totalCount checkRunCountsByState { state count } statusContextCountsByState { state count } }'

/** The fine ones — passed, skipped, neutral, as GitHub's summary counts them — of all of a rollup's checks; `null` without a rollup. */
export function rollupCounts(rollup: unknown): CheckCounts | null {
  const contexts = obj(obj(rollup)['contexts'])
  if (typeof contexts['totalCount'] !== 'number') return null
  const total = int(contexts['totalCount'])
  const count = (list: unknown, states: string[]): number => (Array.isArray(list) ? list.map(obj).filter((each) => states.includes(str(each['state']))).reduce((sum, each) => sum + int(each['count']), 0) : 0)
  const ok = count(contexts['checkRunCountsByState'], ['SUCCESS', 'NEUTRAL', 'SKIPPED']) + count(contexts['statusContextCountsByState'], ['SUCCESS'])
  return { ok: Math.min(ok, total), total }
}

export const REFS_QUERY = /* GraphQL */ `
  fragment BranchFields on Ref {
    name
    compare(headRef: $default) { aheadBy behindBy }
    target {
      ... on Commit {
        oid
        committedDate
        history(first: $history) {
          nodes {
            oid
            messageHeadline
            committedDate
            url
            author { name user { login avatarUrl url } }
            statusCheckRollup { state ${ROLLUP_COUNTS} }
          }
        }
      }
    }
  }

  query Refs($owner: String!, $name: String!, $default: String!, $branches: Int!, $history: Int!) {
    repository(owner: $owner, name: $name) {
      parent { nameWithOwner }
      defaultBranchRef { ...BranchFields }
      refs(refPrefix: "refs/heads/", first: $branches, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
        totalCount
        nodes { ...BranchFields }
      }
    }
  }
`

export function graphBranches(data: unknown, defaultBranch: string): { branches: Branch[]; parent: string | null } {
  const repository = obj(obj(data)['repository'])
  const parent = str(obj(repository['parent'])['nameWithOwner']) || null
  // The default branch always, even in a fork whose newest dozen branches
  // are all somebody else's: it is the branch every other one is measured
  // against, and the Commits card's fallback.
  const nodes = list(obj(repository['refs'])['nodes'])
  const fallback = repository['defaultBranchRef']
  if (fallback !== null && fallback !== undefined && !nodes.some((node) => str(obj(node)['name']) === str(obj(fallback)['name']))) nodes.push(fallback)
  const branches: Branch[] = []
  for (const node of nodes) {
    const ref = obj(node)
    const name = str(ref['name'])
    const target = obj(ref['target'])
    if (name === '' || str(target['oid']) === '') continue
    const compare = ref['compare'] === null ? null : obj(ref['compare'])
    const commits: Commit[] = list(obj(target['history'])['nodes']).map((value) => {
      const commit = obj(value)
      const author = obj(commit['author'])
      return {
        sha: str(commit['oid']),
        headline: str(commit['messageHeadline']),
        author: graphPerson(author['user'], str(author['name'])),
        date: str(commit['committedDate']),
        url: str(commit['url']),
        checks: rollupState(str(obj(commit['statusCheckRollup'])['state']) || null),
        counts: rollupCounts(commit['statusCheckRollup']),
      }
    })
    const isDefault = name === defaultBranch
    branches.push({
      name,
      sha: str(target['oid']),
      date: str(target['committedDate']),
      ahead: isDefault ? 0 : compare === null ? null : int(compare['behindBy'], 0),
      behind: isDefault ? 0 : compare === null ? null : int(compare['aheadBy'], 0),
      commits,
    })
  }
  return { branches, parent }
}

// ---- pull requests ----------------------------------------------------------

/**
 * The open pull requests, and the few most recently closed or merged — which
 * a card shows greyed under the open ones unless the top bar says *only open*
 * (SPECS §5.2). Closing one changes the open list, which is what the REST
 * poll watches, so the closed ones cost no poll of their own.
 */
export const PULLS_QUERY = /* GraphQL */ `
  fragment PullFields on PullRequest {
    number title url isDraft createdAt updatedAt additions deletions
    headRefName baseRefName mergeable reviewDecision state closedAt
    author { __typename login avatarUrl url }
    comments { totalCount }
    labels(first: 6) { nodes { name color } }
    headRefOid
    commits(last: 1) { nodes { commit { statusCheckRollup { state ${ROLLUP_COUNTS} } } } }
  }

  query Pulls($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      pullRequests(states: OPEN, first: 40, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes { ...PullFields }
      }
      recent: pullRequests(states: [CLOSED, MERGED], first: 6, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes { ...PullFields }
      }
    }
  }
`

function review(decision: string, draft: boolean): ReviewState {
  if (draft) return 'none'
  switch (decision) {
    case 'APPROVED':
      return 'approved'
    case 'CHANGES_REQUESTED':
      return 'changes'
    case 'REVIEW_REQUIRED':
      return 'required'
    default:
      return 'none'
  }
}

/** The open pull requests and the recently closed ones, from one {@link PULLS_QUERY} answer. */
export function graphPulls(data: unknown, key: string): { open: Pull[]; closed: Pull[] } {
  const repository = obj(obj(data)['repository'])
  const read = (field: string): Pull[] => list(obj(repository[field])['nodes']).map((value) => graphPull(value, key))
  return { open: read('pullRequests'), closed: read('recent').filter((pull) => pull.state !== 'open') }
}

function graphPull(value: unknown, key: string): Pull {
  const pull = obj(value)
  const draft = pull['isDraft'] === true
  const last = obj(list(obj(pull['commits'])['nodes'])[0])
  const labels: Label[] = list(obj(pull['labels'])['nodes']).map((label) => ({ name: str(obj(label)['name']), color: str(obj(label)['color']) }))
  const state = pull['state'] === 'MERGED' ? 'merged' : pull['state'] === 'CLOSED' ? 'closed' : 'open'
  return {
    repo: key,
    number: int(pull['number']),
    title: str(pull['title']),
    url: str(pull['url']),
    author: graphPerson(pull['author']),
    state,
    closedAt: str(pull['closedAt']) || null,
    draft,
    createdAt: str(pull['createdAt']),
    updatedAt: str(pull['updatedAt']),
    head: str(pull['headRefName']),
    base: str(pull['baseRefName']),
    review: review(str(pull['reviewDecision']), draft),
    checks: rollupState(str(obj(obj(last['commit'])['statusCheckRollup'])['state']) || null),
    counts: rollupCounts(obj(last['commit'])['statusCheckRollup']),
    headSha: /^[0-9a-f]{40,64}$/.test(str(pull['headRefOid'])) ? str(pull['headRefOid']) : '',
    mergeable: pull['mergeable'] === 'CONFLICTING' ? false : pull['mergeable'] === 'MERGEABLE' ? true : null,
    additions: int(pull['additions']),
    deletions: int(pull['deletions']),
    comments: int(obj(pull['comments'])['totalCount']),
    labels,
  }
}

/** A pull request from a search result: what the queues carry (SPECS §5.2). Checks and reviews are not in a search answer. */
export function searchPull(value: unknown): Pull | null {
  const item = obj(value)
  const match = /repos\/([^/]+)\/([^/]+)$/.exec(str(item['repository_url']))
  if (match === null || item['pull_request'] === undefined) return null
  const key = repoKey(match[1] ?? '', match[2] ?? '')
  return {
    repo: key,
    number: int(item['number']),
    title: str(item['title']),
    url: str(item['html_url']),
    author: restPerson(item['user']),
    state: 'open',
    closedAt: null,
    draft: item['draft'] === true,
    createdAt: str(item['created_at']),
    updatedAt: str(item['updated_at']),
    head: '',
    base: '',
    review: 'none',
    checks: 'never',
    counts: null,
    headSha: '',
    mergeable: null,
    additions: 0,
    deletions: 0,
    comments: int(item['comments']),
    labels: list(item['labels']).map((label) => ({ name: str(obj(label)['name']), color: str(obj(label)['color']) })),
  }
}

// ---- Actions ---------------------------------------------------------------

export function restRuns(value: unknown): Run[] {
  return list(obj(value)['workflow_runs']).map((item) => {
    const run = obj(item)
    return {
      id: int(run['id']),
      workflowId: int(run['workflow_id']),
      name: str(run['name']),
      title: str(run['display_title'], str(obj(run['head_commit'])['message']).split('\n')[0] ?? ''),
      number: int(run['run_number']),
      attempt: int(run['run_attempt'], 1),
      state: runState(str(run['status']) || null, str(run['conclusion']) || null),
      event: str(run['event']),
      branch: str(run['head_branch']),
      sha: str(run['head_sha']),
      actor: restPerson(run['triggering_actor'] ?? run['actor']),
      createdAt: str(run['created_at']),
      updatedAt: str(run['updated_at']),
      startedAt: str(run['run_started_at'], str(run['created_at'])),
      url: str(run['html_url']),
      jobs: null,
    }
  })
}

export function restJobs(value: unknown): { done: number; total: number; failed: number } {
  const jobs = list(obj(value)['jobs']).map(obj)
  return {
    total: jobs.length,
    done: jobs.filter((job) => job['status'] === 'completed').length,
    failed: jobs.filter((job) => job['conclusion'] === 'failure' || job['conclusion'] === 'timed_out').length,
  }
}

export function restWorkflows(value: unknown, repoUrl: string): Workflow[] {
  return list(obj(value)['workflows']).map((item) => {
    const flow = obj(item)
    const path = str(flow['path'])
    const file = path.split('/').pop() ?? ''
    return {
      id: int(flow['id']),
      name: str(flow['name'], file),
      path,
      url: path.startsWith('.github/workflows/') ? `${repoUrl}/actions/workflows/${file}` : str(flow['html_url'], `${repoUrl}/actions`),
      active: flow['state'] === 'active',
    }
  })
}

// ---- what GitHub says beyond the activity ------------------------------------

/**
 * A repository's facts for the Repository column (SPECS §6.2), and the files
 * that say which packages it publishes (§3.5), in one query. Sent when the
 * repository was pushed to since it was last read — the discovery's list
 * carries `pushed_at` — so a repository that does not move costs it once.
 * `HEAD:` is the default branch; a file that is not there is `null`.
 */
export const INFO_QUERY = /* GraphQL */ `
  query Info($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      homepageUrl
      createdAt
      diskUsage
      mergeCommitAllowed
      squashMergeAllowed
      rebaseMergeAllowed
      forkCount
      licenseInfo { spdxId name }
      repositoryTopics(first: 20) { nodes { topic { name } } }
      languages(first: 8, orderBy: { field: SIZE, direction: DESC }) { totalSize edges { size node { name } } }
      watchers { totalCount }
      issues(states: OPEN) { totalCount }
      releases(first: 5, orderBy: { field: CREATED_AT, direction: DESC }) {
        totalCount
        nodes { tagName name publishedAt url isPrerelease isDraft }
      }
      refs(refPrefix: "refs/tags/", first: 1) { totalCount }
      defaultBranchRef { target { ... on Commit { history(first: 1) { totalCount } } } }
      pyproject: object(expression: "HEAD:pyproject.toml") { ... on Blob { text } }
      setupCfg: object(expression: "HEAD:setup.cfg") { ... on Blob { text } }
      setupPy: object(expression: "HEAD:setup.py") { ... on Blob { text } }
      rDescription: object(expression: "HEAD:DESCRIPTION") { ... on Blob { text } }
    }
  }
`

/** The text of a file the info query asked for, or `null` when the repository has none. */
function blob(value: unknown): string | null {
  const text = obj(value)['text']
  return typeof text === 'string' ? text : null
}

/** One {@link INFO_QUERY} answer, as the repository's info; `pushedAt` is the push it was read at. */
export function graphInfo(data: unknown, repo: Repo): RepoInfo {
  const node = obj(obj(data)['repository'])
  const languages = obj(node['languages'])
  const total = int(languages['totalSize'])
  const licence = obj(node['licenseInfo'])
  const spdx = str(licence['spdxId'])
  const releases = obj(node['releases'])
  const latest = list(releases['nodes'])
    .map(obj)
    .find((item) => item['isDraft'] !== true && str(item['publishedAt']) !== '')
  const release: Release | null =
    latest === undefined
      ? null
      : { tag: str(latest['tagName']), name: str(latest['name']) || str(latest['tagName']), publishedAt: str(latest['publishedAt']), url: str(latest['url']), prerelease: latest['isPrerelease'] === true, draft: false }
  const history = obj(obj(obj(node['defaultBranchRef'])['target'])['history'])
  // As GitHub's merge button orders them; a repository that said nothing allows a merge commit.
  const allowed = { merge: 'mergeCommitAllowed', squash: 'squashMergeAllowed', rebase: 'rebaseMergeAllowed' } as const
  const methods = (['merge', 'squash', 'rebase'] as const).filter((method) => node[allowed[method]] === true)
  return {
    mergeMethods: methods.length === 0 ? ['merge'] : methods,
    homepage: str(node['homepageUrl']) || null,
    topics: list(obj(node['repositoryTopics'])['nodes'])
      .map((item) => str(obj(obj(item)['topic'])['name']))
      .filter((name) => name !== ''),
    licence: Object.keys(licence).length === 0 ? null : { spdx: spdx === '' || spdx === 'NOASSERTION' ? null : spdx, name: str(licence['name'], 'Other') },
    languages:
      total > 0
        ? list(languages['edges'])
            .map(obj)
            .map((edge) => ({ name: str(obj(edge['node'])['name']), share: int(edge['size']) / total }))
            .filter((language) => language.name !== '')
        : [],
    watchers: int(obj(node['watchers'])['totalCount']),
    forks: int(node['forkCount']),
    issues: int(obj(node['issues'])['totalCount']),
    commits: Object.keys(history).length === 0 ? null : int(history['totalCount']),
    createdAt: str(node['createdAt']),
    size: int(node['diskUsage']),
    release,
    releases: int(releases['totalCount']),
    tags: int(obj(node['refs'])['totalCount']),
    packages: detectPackages({ pyproject: blob(node['pyproject']), setupCfg: blob(node['setupCfg']), setupPy: blob(node['setupPy']), description: blob(node['rDescription']) }, repo),
    pushedAt: repo.pushedAt,
  }
}

// ---- the inbox -------------------------------------------------------------------

const KINDS: Record<string, NoticeKind> = {
  PullRequest: 'pull',
  Issue: 'issue',
  Release: 'release',
  Commit: 'commit',
  Discussion: 'discussion',
  CheckSuite: 'run',
  WorkflowRun: 'run',
  RepositoryVulnerabilityAlert: 'alert',
  RepositoryDependabotAlertsThread: 'alert',
  RepositoryAdvisory: 'alert',
  SecurityAdvisory: 'alert',
}

const REASONS: Record<string, NoticeReason> = {
  review_requested: 'review',
  mention: 'mention',
  team_mention: 'team',
  assign: 'assign',
  author: 'author',
  comment: 'comment',
  state_change: 'state',
  ci_activity: 'ci',
  subscribed: 'subscribed',
  manual: 'manual',
  invitation: 'invitation',
  security_alert: 'security',
  security_advisory_credit: 'security',
  approval_requested: 'approval',
}

/** Where a thread whose URL cannot be rebuilt is found: the list it is in. */
const PLACES: Partial<Record<NoticeKind, string>> = { run: 'actions', discussion: 'discussions', alert: 'security', release: 'releases' }

/** A thread's subject, as the API names it: `…/repos/o/r/pulls/12`. */
const API_SUBJECT = /^https:\/\/api\.github\.com\/repos\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/(pulls|issues|commits|releases)\/([A-Za-z0-9]+)$/
/** A thread's latest comment: one on the conversation, or one on the code of a pull request. */
const API_COMMENT = /^https:\/\/api\.github\.com\/repos\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/(issues|pulls)\/comments\/(\d+)$/

/**
 * One notification thread from REST (`/notifications`), or `null` for one
 * that names no repository. The API gives its subject as an API URL; the page
 * wants GitHub's own, so it is rebuilt — at the latest comment when there is
 * one, since that is what the notification is news of. A release's or a
 * run's URL cannot be rebuilt without asking, so it goes to the list of them.
 */
export function restNotice(value: unknown): Notice | null {
  const thread = obj(value)
  const key = str(obj(thread['repository'])['full_name'])
  const id = str(thread['id'])
  if (!REPO_KEY.test(key) || !/^\d+$/.test(id)) return null
  const subject = obj(thread['subject'])
  const kind = KINDS[str(subject['type'])] ?? 'other'
  const base = `https://github.com/${key}`
  const place = PLACES[kind]
  let url = place === undefined ? base : `${base}/${place}`
  let number: number | null = null
  const at = API_SUBJECT.exec(str(subject['url']))
  if (at !== null) {
    const what = at[1] ?? ''
    const ref = at[2] ?? ''
    if ((what === 'pulls' || what === 'issues') && /^\d+$/.test(ref)) {
      number = Number(ref)
      url = `${base}/${what === 'pulls' ? 'pull' : 'issues'}/${ref}`
    } else if (what === 'commits' && /^[0-9a-f]{7,64}$/.test(ref)) url = `${base}/commit/${ref}`
  }
  const comment = API_COMMENT.exec(str(subject['latest_comment_url']))
  if (comment !== null && number !== null) url += comment[1] === 'pulls' ? `#discussion_r${comment[2]}` : `#issuecomment-${comment[2]}`
  return {
    id,
    repo: key,
    kind,
    reason: REASONS[str(thread['reason'])] ?? 'other',
    title: str(subject['title']).trim() || 'untitled',
    url,
    number,
    updatedAt: str(thread['updated_at']),
  }
}

/** `/notifications`, newest first. */
export function restNotices(value: unknown): Notice[] {
  return list(value)
    .map(restNotice)
    .filter((notice): notice is Notice => notice !== null)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
}

// ---- issues and releases (SPECS §5.6, §5.7) ------------------------------------------

function restLabels(value: unknown): Label[] {
  return list(value)
    .map(obj)
    .map((label) => ({ name: str(label['name']), color: /^[0-9a-f]{6}$/i.test(str(label['color'])) ? str(label['color']) : '888888' }))
    .filter((label) => label.name !== '')
}

/** An issue from REST, or `null` for a pull request: GitHub lists both as issues. */
export function restIssue(value: unknown, key: string): Issue | null {
  const issue = obj(value)
  if (issue['pull_request'] !== undefined && issue['pull_request'] !== null) return null
  const number = int(issue['number'], -1)
  if (number < 1) return null
  const reason = str(issue['state_reason'])
  const closed = str(issue['state']) === 'closed'
  return {
    repo: key,
    number,
    title: str(issue['title']).trim() || 'untitled',
    url: `https://github.com/${key}/issues/${number}`,
    author: restPerson(issue['user']),
    state: closed ? 'closed' : 'open',
    reason: !closed ? null : reason === 'not_planned' ? 'not_planned' : reason === 'duplicate' ? 'duplicate' : 'completed',
    createdAt: str(issue['created_at']),
    updatedAt: str(issue['updated_at']),
    closedAt: closed ? str(issue['closed_at']) || null : null,
    comments: int(issue['comments']),
    labels: restLabels(issue['labels']),
    assignees: list(issue['assignees']).map(restPerson).filter((person) => person.login !== null),
  }
}

/** `/repos/{o}/{r}/issues`, the pull requests left out. */
export function restIssues(value: unknown, key: string): Issue[] {
  return list(value)
    .map((item) => restIssue(item, key))
    .filter((issue): issue is Issue => issue !== null)
}

/** `/repos/{o}/{r}/releases`, newest first: a draft has no publication date, and is dated by its creation. */
export function restReleases(value: unknown, repoUrl: string): Release[] {
  return list(value)
    .map(obj)
    .map((release): Release => {
      const tag = str(release['tag_name'])
      const url = str(release['html_url'])
      return {
        tag,
        name: str(release['name']).trim() || tag,
        publishedAt: str(release['published_at']) || str(release['created_at']),
        url: url.startsWith('https://github.com/') ? url : `${repoUrl}/releases`,
        prerelease: release['prerelease'] === true,
        draft: release['draft'] === true,
      }
    })
    .filter((release) => release.tag !== '')
    .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0))
}

/**
 * What the default branch holds since a tag: the tag's ref compared, as the
 * base, with the default branch as the head, so `aheadBy` is the commits the
 * branch has that the release has not. Sent only when the release or the
 * branch moved.
 */
export const UNRELEASED_QUERY = /* GraphQL */ `
  query Unreleased($owner: String!, $name: String!, $tag: String!, $head: String!) {
    repository(owner: $owner, name: $name) {
      ref(qualifiedName: $tag) {
        compare(headRef: $head) { aheadBy }
      }
    }
  }
`

export function graphUnreleased(data: unknown, repoUrl: string, tag: string, head: string): Unreleased | null {
  const compare = obj(obj(obj(obj(data)['repository'])['ref'])['compare'])
  const ahead = compare['aheadBy']
  if (typeof ahead !== 'number' || !Number.isFinite(ahead)) return null
  const path = (ref: string): string => encodeURIComponent(ref).replace(/%2F/gi, '/')
  return { tag, commits: ahead, url: `${repoUrl}/compare/${path(tag)}...${path(head)}` }
}

// ---- a commit's checks, one by one (SPECS §5.1) --------------------------------------

/** A commit's checks, read when its ring is pointed at: a workflow's jobs and other services' statuses. */
export const CHECKS_QUERY = /* GraphQL */ `
  query CommitChecks($owner: String!, $name: String!, $oid: GitObjectID!) {
    repository(owner: $owner, name: $name) {
      object(oid: $oid) {
        ... on Commit {
          statusCheckRollup {
            contexts(first: 60) {
              nodes {
                __typename
                ... on CheckRun { name status conclusion detailsUrl checkSuite { workflowRun { workflow { name } } } }
                ... on StatusContext { context state targetUrl }
              }
            }
          }
        }
      }
    }
  }
`

const safeUrl = (value: unknown): string | null => (typeof value === 'string' && value.startsWith('https://') ? value : null)

export function graphChecks(data: unknown): CheckItem[] {
  const nodes = list(obj(obj(obj(obj(obj(data)['repository'])['object'])['statusCheckRollup'])['contexts'])['nodes']).map(obj)
  return nodes
    .map((node): CheckItem | null => {
      if (node['__typename'] === 'CheckRun') {
        return {
          name: str(node['name']) || 'check',
          workflow: str(obj(obj(obj(node['checkSuite'])['workflowRun'])['workflow'])['name']) || null,
          state: runState(str(node['status']).toLowerCase(), str(node['conclusion']).toLowerCase() || null),
          url: safeUrl(node['detailsUrl']),
        }
      }
      if (node['__typename'] === 'StatusContext') return { name: str(node['context']) || 'status', workflow: null, state: rollupState(str(node['state']) || null), url: safeUrl(node['targetUrl']) }
      return null
    })
    .filter((item): item is CheckItem => item !== null)
}

// ---- one commit, whole (SPECS §6.6) --------------------------------------------------

const FILE_STATES: CommitFile['status'][] = ['added', 'modified', 'removed', 'renamed', 'copied', 'changed', 'unchanged']

/**
 * `GET /repos/{owner}/{repo}/commits/{sha}`: the message, who wrote it and
 * when, its parents, and its files with what changed in each — GitHub lists
 * three hundred at most in one answer, and `more` says when there are more.
 */
/** A commit's files as GitHub lists them, each with its patch where GitHub gives one. */
export function restCommitFiles(value: unknown): Array<CommitFile & { patch: string | null }> {
  return list(obj(value)['files'])
    .map(obj)
    .map((file) => {
      const status = str(file['status']) as CommitFile['status']
      const patch = file['patch']
      return {
        path: str(file['filename']),
        from: str(file['previous_filename']) || null,
        status: FILE_STATES.includes(status) ? status : 'changed',
        additions: Number(file['additions']) || 0,
        deletions: Number(file['deletions']) || 0,
        patch: typeof patch === 'string' ? patch : null,
      }
    })
    .filter((file) => file.path !== '')
}

export function restCommit(value: unknown, repoUrl: string): CommitDetail | null {
  const data = obj(value)
  const sha = str(data['sha'])
  if (!/^[0-9a-f]{40,64}$/.test(sha)) return null
  const commit = obj(data['commit'])
  const author = obj(commit['author'])
  const committer = obj(commit['committer'])
  const login = restPerson(data['author'])
  const person: Person = login.login === null ? { ...NOBODY, name: str(author['name']) || 'unknown' } : { ...login, name: str(author['name']) || login.name }
  const files = list(data['files']).map(obj).map((file): CommitFile => {
    const status = str(file['status']) as CommitFile['status']
    return {
      path: str(file['filename']),
      from: str(file['previous_filename']) || null,
      status: FILE_STATES.includes(status) ? status : 'changed',
      additions: Number(file['additions']) || 0,
      deletions: Number(file['deletions']) || 0,
    }
  })
  const stats = obj(data['stats'])
  return {
    sha,
    message: str(commit['message']),
    author: person,
    authoredAt: str(author['date']),
    committedAt: str(committer['date']),
    parents: list(data['parents']).map((parent) => str(obj(parent)['sha'])).filter((parent) => /^[0-9a-f]{40,64}$/.test(parent)),
    files: files.filter((file) => file.path !== ''),
    more: files.length >= 300,
    additions: Number(stats['additions']) || 0,
    deletions: Number(stats['deletions']) || 0,
    url: `${repoUrl}/commit/${sha}`,
    source: 'github',
    base: list(data['parents']).map((parent) => str(obj(parent)['sha'])).find((parent) => /^[0-9a-f]{40,64}$/.test(parent)) ?? null,
  }
}
