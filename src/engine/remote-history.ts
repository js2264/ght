/**
 * A repository's history read through GitHub's GraphQL API, for an engine
 * with no git to clone with: the site signed in with a token (SPECS §2.3).
 *
 * It answers what a clone answers (src/engine/history.ts `HistoryStore`):
 * every ref with the author of its newest commit, so that the same rule
 * chooses what is drawn (src/branches.ts), then the commits of the refs
 * chosen — the default branch's deepest, each other's a few, all of them in
 * one query — newest first, each with its parents, as the graph needs them.
 * Nothing is kept between two reads: each costs a few GraphQL points, and the
 * engine reads it only when the selection, its branches or its pull requests
 * moved, or on a refresh.
 */

import type { GraphCommit, RefHead } from '../model'
import type { GitHub } from './github'
import type { HistoryRead, HistoryStore } from './history'
import { refsBySha } from './history'

export const REMOTE_REFS_QUERY = /* GraphQL */ `
  query RemoteRefs($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      defaultBranchRef { name }
      branches: refs(refPrefix: "refs/heads/", first: 100, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
        nodes { name target { oid ... on Commit { committedDate author { name } } } }
      }
      tags: refs(refPrefix: "refs/tags/", first: 50, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
        nodes {
          name
          target {
            oid
            ... on Commit { committedDate author { name } }
            ... on Tag { target { oid ... on Commit { committedDate author { name } } } }
          }
        }
      }
      pullRequests(states: OPEN, first: 50, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes { number headRefOid updatedAt author { login } }
      }
    }
  }
`

/** How many commits each ref brings: the default branch most, every other a few. */
const DEEP = 120
const SHALLOW = 30
/** How many refs one query reads the history of. */
const MOST_REFS = 15

const COMMIT_FIELDS = 'oid messageHeadline committedDate author { name } parents(first: 3) { nodes { oid } }'

/** The query for the histories of some commits, one alias each. */
export function historyQuery(count: number): string {
  const aliases = Array.from({ length: count }, (_, index) => `c${index}: object(oid: $o${index}) { ... on Commit { history(first: $n${index}) { pageInfo { hasNextPage } nodes { ${COMMIT_FIELDS} } } } }`)
  const variables = Array.from({ length: count }, (_, index) => `$o${index}: GitObjectID!, $n${index}: Int!`).join(', ')
  return `query RemoteHistory($owner: String!, $name: String!, ${variables}) { repository(owner: $owner, name: $name) { ${aliases.join(' ')} } }`
}

type Json = Record<string, unknown>
const obj = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const SHA = /^[0-9a-f]{40,64}$/

/** The refs as a clone lists them, from the refs query. */
export function remoteRefs(data: unknown): { refs: RefHead[]; defaultBranch: string } {
  const repository = obj(obj(data)['repository'])
  const refs: RefHead[] = []
  for (const node of list(obj(repository['branches'])['nodes']).map(obj)) {
    const target = obj(node['target'])
    const sha = str(target['oid'])
    if (SHA.test(sha)) refs.push({ kind: 'branch', name: str(node['name']), sha, author: str(obj(target['author'])['name']), date: str(target['committedDate']) })
  }
  for (const node of list(obj(repository['tags'])['nodes']).map(obj)) {
    const outer = obj(node['target'])
    // An annotated tag points at a tag object, which points at the commit.
    const target = 'target' in outer ? obj(outer['target']) : outer
    const sha = str(target['oid'])
    if (SHA.test(sha)) refs.push({ kind: 'tag', name: str(node['name']), sha, author: str(obj(target['author'])['name']), date: str(target['committedDate']) })
  }
  for (const node of list(obj(repository['pullRequests'])['nodes']).map(obj)) {
    const sha = str(node['headRefOid'])
    const number = node['number']
    if (SHA.test(sha) && typeof number === 'number') refs.push({ kind: 'pull', name: String(number), sha, author: str(obj(node['author'])['login']), date: str(node['updatedAt']) })
  }
  return { refs, defaultBranch: str(obj(repository['defaultBranchRef'])['name']) }
}

/** The commits of the histories query, merged: each once, newest first. */
export function remoteCommits(data: unknown, count: number): { commits: Array<Omit<GraphCommit, 'refs'>>; more: boolean } {
  const repository = obj(obj(data)['repository'])
  const seen = new Map<string, Omit<GraphCommit, 'refs'>>()
  let more = false
  for (let index = 0; index < count; index += 1) {
    const history = obj(obj(repository[`c${index}`])['history'])
    if (obj(history['pageInfo'])['hasNextPage'] === true) more = true
    for (const node of list(history['nodes']).map(obj)) {
      const sha = str(node['oid'])
      if (!SHA.test(sha) || seen.has(sha)) continue
      seen.set(sha, {
        sha,
        parents: list(obj(node['parents'])['nodes']).map((parent) => str(obj(parent)['oid'])).filter((parent) => SHA.test(parent)),
        subject: str(node['messageHeadline']),
        author: str(obj(node['author'])['name']),
        date: str(node['committedDate']),
      })
    }
  }
  return { commits: [...seen.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)), more }
}

export class GraphQLHistory implements HistoryStore {
  constructor(private readonly github: GitHub) {}

  available(): Promise<string | null> {
    return Promise.resolve(null)
  }

  /** There is no clone to make: the first read reads, as every one after. */
  has(): Promise<boolean> {
    return Promise.resolve(true)
  }

  async read(key: string, options: HistoryRead): Promise<{ commits: GraphCommit[]; truncated: boolean; refs: RefHead[] }> {
    const [owner, name] = key.split('/')
    const { refs, defaultBranch } = remoteRefs(await this.github.graphql<unknown>(REMOTE_REFS_QUERY, { owner, name }))
    const drawn = (options.choose?.(refs) ?? refs).filter((ref) => ref.kind !== 'tag')
    // The default branch first, then the most recently moved: as many as one query reads.
    const ordered = [...drawn].sort((a, b) => Number(b.kind === 'branch' && b.name === defaultBranch) - Number(a.kind === 'branch' && a.name === defaultBranch) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    const heads = [...new Map(ordered.map((ref) => [ref.sha, ref])).values()].slice(0, MOST_REFS)
    if (heads.length === 0) return { commits: [], truncated: false, refs }
    const variables: Record<string, unknown> = { owner, name }
    heads.forEach((ref, index) => {
      variables[`o${index}`] = ref.sha
      variables[`n${index}`] = ref.kind === 'branch' && ref.name === defaultBranch ? DEEP : SHALLOW
    })
    const { commits, more } = remoteCommits(await this.github.graphql<unknown>(historyQuery(heads.length), variables), heads.length)
    const chips = refsBySha([...drawn, ...refs.filter((ref) => ref.kind === 'tag')])
    const kept = commits.slice(0, options.limit)
    return { commits: kept.map((commit) => ({ ...commit, refs: chips.get(commit.sha) ?? [] })), truncated: more || commits.length > options.limit || ordered.length > heads.length, refs }
  }
}
