/**
 * GitHub's two APIs, as the engine uses them (SPECS §3.2).
 *
 * **REST, always conditional.** Every GET sends the ETag of the last answer to
 * the same URL, and an unchanged answer comes back as a 304 — which GitHub
 * does not count against the hourly budget when the request carried a token.
 * So a poll that finds nothing new costs nothing, and the cache below is what
 * makes polling forty repositories every few seconds affordable.
 *
 * **GraphQL, for what REST would take ten calls to say** — a branch's commits
 * with each one's check rollup, a pull request's review decision and
 * mergeability — and only when a REST poll has said something changed.
 *
 * Every response's rate headers are read, so the engine always knows what is
 * left of each budget without asking.
 *
 * Runs wherever `fetch` does: the desktop app's main process and `ght serve`,
 * both on Node. The token never leaves this object.
 */

import type { Budget } from '../model'

const API = 'https://api.github.com'

/**
 * `fetch` as a plain function. A browser's `fetch` is the window's own: kept
 * as a field and called as `this.fetcher(…)`, its receiver is this object
 * instead of the window, and the browser refuses the call ("Illegal
 * invocation"). Node does not mind, so only a tab shows it. The one given is
 * called with no receiver, and none given is the global one looked up when
 * called.
 */
export function unbound(given?: typeof fetch): typeof fetch {
  return (input, init) => (given ?? globalThis.fetch)(input, init)
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** For a rate limit: when it lifts, in milliseconds since the epoch. */
    readonly retryAt: number | null = null,
  ) {
    super(message)
    this.name = 'GitHubError'
  }

  get isAuth(): boolean {
    return this.status === 401
  }

  get isRateLimit(): boolean {
    return this.retryAt !== null
  }

  get isOffline(): boolean {
    return this.status === 0
  }
}

export interface Answer<T> {
  data: T
  /** `false` for a 304: the same body as last time, at no cost. */
  changed: boolean
  /** The `rel="next"` page, for the lists discovery walks. */
  next: string | null
  /** How long GitHub asks to be left before the same URL is asked again, in seconds (`X-Poll-Interval`: the inbox's). */
  poll: number | null
}

interface Cached {
  etag: string
  data: unknown
  next: string | null
}

export type Resource = 'core' | 'graphql' | 'search'

export interface GitHubOptions {
  token: string
  fetch?: typeof fetch
  /**
   * Running in a browser tab (SPECS §2.3): only the headers a cross-origin
   * preflight is sure to let through — no `user-agent`, which a page cannot
   * set, and no API version, which is GitHub's default anyway.
   */
  browser?: boolean
  /** Told of every bucket's state, from the headers of every response. */
  onRate?(resource: Resource, budget: Budget): void
}

export class GitHub {
  private readonly fetcher: typeof fetch
  private readonly cache = new Map<string, Cached>()
  /** Requests answered with a body, and with a 304, since start: the status bar's evidence that polling is cheap. */
  readonly counts = { full: 0, unchanged: 0, graphql: 0 }

  constructor(private readonly options: GitHubOptions) {
    this.fetcher = unbound(options.fetch)
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${this.options.token}`,
      ...(this.options.browser === true ? {} : { 'x-github-api-version': '2022-11-28', 'user-agent': 'ght' }),
      ...extra,
    }
  }

  private readRate(response: Response): void {
    const resource = response.headers.get('x-ratelimit-resource')
    const limit = Number(response.headers.get('x-ratelimit-limit'))
    const remaining = Number(response.headers.get('x-ratelimit-remaining'))
    const reset = Number(response.headers.get('x-ratelimit-reset'))
    if (resource === null || !Number.isFinite(limit) || !Number.isFinite(remaining) || !Number.isFinite(reset)) return
    const known: Resource | null = resource === 'core' || resource === 'graphql' || resource === 'search' ? resource : null
    if (known === null) return
    this.options.onRate?.(known, { limit, remaining, reset: new Date(reset * 1000).toISOString() })
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    let response: Response
    try {
      response = await this.fetcher(url, init)
    } catch (error) {
      throw new GitHubError(`GitHub could not be reached: ${error instanceof Error ? error.message : String(error)}`, 0)
    }
    this.readRate(response)
    if (response.status === 401) throw new GitHubError('GitHub refused the token: run `gh auth login` again.', 401)
    if (response.status === 403 || response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after'))
      const remaining = response.headers.get('x-ratelimit-remaining')
      const reset = Number(response.headers.get('x-ratelimit-reset'))
      if (Number.isFinite(retryAfter) && retryAfter > 0) throw new GitHubError('GitHub asked for a pause (secondary rate limit).', response.status, Date.now() + retryAfter * 1000)
      if (remaining === '0' && Number.isFinite(reset)) throw new GitHubError('The hourly budget is spent.', response.status, reset * 1000)
    }
    return response
  }

  /** A conditional GET of one URL (or path), answered from the cache on a 304. */
  async get<T>(path: string): Promise<Answer<T>> {
    const url = path.startsWith('http') ? path : `${API}${path}`
    const held = this.cache.get(url)
    const response = await this.send(url, { headers: this.headers(held === undefined ? {} : { 'if-none-match': held.etag }) })
    const interval = Number(response.headers.get('x-poll-interval'))
    const poll = Number.isFinite(interval) && interval > 0 ? interval : null
    if (response.status === 304 && held !== undefined) {
      this.counts.unchanged += 1
      return { data: held.data as T, changed: false, next: held.next, poll }
    }
    if (!response.ok) throw new GitHubError(`${response.status} ${await reason(response)} (${path})`, response.status)
    this.counts.full += 1
    const data = (await response.json()) as T
    const next = nextLink(response.headers.get('link'))
    const etag = response.headers.get('etag')
    if (etag !== null) this.cache.set(url, { etag, data, next })
    return { data, changed: true, next, poll }
  }

  /** Every page of a list, following `rel="next"`; `changed` if any page changed. */
  async getAll<T>(path: string, limit = 10): Promise<Answer<T[]>> {
    const out: T[] = []
    let changed = false
    let next: string | null = path
    for (let page = 0; next !== null && page < limit; page += 1) {
      const answer: Answer<T[]> = await this.get<T[]>(next)
      out.push(...answer.data)
      changed ||= answer.changed
      next = answer.next
    }
    return { data: out, changed, next: null, poll: null }
  }

  /** One GraphQL query. Errors in the answer are thrown, with GitHub's own words. */
  async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const response = await this.send(`${API}/graphql`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ query, variables }),
    })
    if (!response.ok) throw new GitHubError(`${response.status} ${await reason(response)} (GraphQL)`, response.status)
    this.counts.graphql += 1
    const body = (await response.json()) as { data?: T; errors?: Array<{ message?: string; type?: string }> }
    if (body.errors !== undefined && body.errors.length > 0) {
      const message = body.errors.map((error) => error.message ?? error.type ?? 'error').join('; ')
      if (body.data === undefined || body.data === null) throw new GitHubError(message, 200)
    }
    return body.data as T
  }

  /** A write: POST, PUT or PATCH. Step 5's actions (SPECS §11) are the only callers. */
  async write<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T | null> {
    const response = await this.send(`${API}${path}`, {
      method,
      headers: this.headers({ 'content-type': 'application/json' }),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) throw new GitHubError(`${await reason(response)} (${response.status})`, response.status)
    // 204 and 205 have no body, and a 202 may have none worth reading.
    const text = await response.text()
    if (text.trim() === '') return null
    try {
      return JSON.parse(text) as T
    } catch {
      return null
    }
  }
}

/** The `rel="next"` URL of a `Link` header. */
export function nextLink(header: string | null): string | null {
  if (header === null) return null
  for (const part of header.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="next"/.exec(part)
    if (match !== null) return match[1] ?? null
  }
  return null
}

async function reason(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string }
    return body.message ?? response.statusText
  } catch {
    return response.statusText
  }
}
