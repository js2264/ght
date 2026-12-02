// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitHub } from '../src/engine/github'
import { Registries } from '../src/engine/registries'
import { GraphQLHistory, historyQuery, remoteCommits, remoteRefs } from '../src/engine/remote-history'
import { forgetToken, signIn, storedToken } from '../src/app/web'
import { connect } from '../src/app/connect'
import { NEW_TOKEN_URL, signInPage, signOut } from '../src/ui/SignIn'

const sha = (n: number): string => n.toString(16).padStart(40, '0')

/**
 * A fetch that refuses a receiver, as a browser's does: called as a method
 * of another object (`this.fetcher(…)`), it throws what Chrome throws.
 */
function strictFetch(answer: () => Response): typeof fetch {
  return function (this: unknown) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
    return Promise.resolve(answer())
  } as typeof fetch
}

describe('the site, signed in with a token', () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it('keeps a token GitHub signs someone in with, and says why it would not keep another', async () => {
    const asked: Array<{ url: string; headers: Headers }> = []
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.push({ url: String(input), headers: new Headers(init?.headers) })
      const authorization = new Headers(init?.headers).get('authorization')
      return authorization === 'Bearer ghp_good0000000000000000000000000000000000' ? new Response(JSON.stringify({ login: 'js2264' }), { headers: { etag: '"1"' } }) : new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 })
    }) as typeof fetch
    expect(await signIn('not a token', fetcher)).toMatchObject({ ok: false, message: expect.stringMatching(/not a GitHub token/) })
    expect(asked).toHaveLength(0)
    expect(await signIn('ghp_bad00000000000000000000000000000000000', fetcher)).toMatchObject({ ok: false, message: 'GitHub refused this token.' })
    expect(storedToken()).toBeNull()
    expect(await signIn('  ghp_good0000000000000000000000000000000000\n', fetcher)).toEqual({ ok: true, login: 'js2264' })
    expect(storedToken()).toBe('ghp_good0000000000000000000000000000000000')
    // A browser sends only what a cross-origin preflight lets through.
    expect(asked[1]?.headers.get('user-agent')).toBeNull()
    expect(asked[1]?.headers.get('x-github-api-version')).toBeNull()
    forgetToken()
    expect(storedToken()).toBeNull()
  })

  it('calls the browser’s fetch as a browser allows it: never as a method of another object', async () => {
    const strict = strictFetch(() => new Response(JSON.stringify({ login: 'js2264', info: { name: 'ght', version: '0.4.0' }, urls: [] }), { headers: { etag: '"1"' } }))
    vi.stubGlobal('fetch', strict)
    try {
      // The sign-in, with the page's own fetch: what failed in Chrome.
      expect(await signIn('ghp_good0000000000000000000000000000000000')).toEqual({ ok: true, login: 'js2264' })
      expect((await new GitHub({ token: 't', browser: true, fetch: strict }).get<{ login: string }>('/user')).data.login).toBe('js2264')
      expect((await new GitHub({ token: 't', browser: true }).get<{ login: string }>('/user')).data.login).toBe('js2264')
      expect((await new Registries({ fetch: strict, browser: true }).read({ registry: 'pypi', name: 'ght' }))?.version).toBe('0.4.0')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('asks the registries without conditions, and says Bioconductor is out of a tab’s reach', async () => {
    const headers: Headers[] = []
    const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      headers.push(new Headers(init?.headers))
      return new Response(JSON.stringify({ info: { name: 'ght', version: '0.4.0' }, urls: [] }), { headers: { etag: '"x"' } })
    }) as typeof fetch
    const registries = new Registries({ fetch: fetcher, browser: true })
    await registries.read({ registry: 'pypi', name: 'ght' })
    await registries.read({ registry: 'pypi', name: 'ght' })
    expect(headers.every((each) => each.get('if-none-match') === null)).toBe(true)
    const asked = headers.length
    const bioc = await registries.read({ registry: 'bioconductor', name: 'HiContacts' })
    expect(bioc?.problem).toMatch(/does not let a browser tab read it/)
    // Not asked at all: a tab could not read the answer.
    expect(headers).toHaveLength(asked)
  })

  it('reads a history through GitHub’s API: the refs, then the drawn ones’ commits, newest first', async () => {
    const refs = remoteRefs({
      repository: {
        defaultBranchRef: { name: 'main' },
        branches: { nodes: [
          { name: 'main', target: { oid: sha(3), committedDate: '2026-12-01T10:00:00Z', author: { name: 'Ann' } } },
          { name: 'gh-pages', target: { oid: sha(9), committedDate: '2026-12-01T11:00:00Z', author: { name: 'github-actions[bot]' } } },
          { name: 'bad', target: { oid: 'not a sha' } },
        ] },
        tags: { nodes: [{ name: 'v1.0.0', target: { oid: sha(77), target: { oid: sha(1), committedDate: '2026-11-01T10:00:00Z', author: { name: 'Ann' } } } }] },
        pullRequests: { nodes: [{ number: 4, headRefOid: sha(5), updatedAt: '2026-12-01T09:00:00Z', author: { login: 'bob' } }] },
      },
    })
    expect(refs.defaultBranch).toBe('main')
    expect(refs.refs.map((ref) => `${ref.kind}:${ref.name}:${ref.sha.slice(-2)}`)).toEqual(['branch:main:03', 'branch:gh-pages:09', 'tag:v1.0.0:01', 'pull:4:05'])
    const merged = remoteCommits({
      repository: {
        c0: { history: { pageInfo: { hasNextPage: true }, nodes: [{ oid: sha(3), messageHeadline: 'Three', committedDate: '2026-12-01T10:00:00Z', author: { name: 'Ann' }, parents: { nodes: [{ oid: sha(2) }] } }, { oid: sha(2), messageHeadline: 'Two', committedDate: '2026-11-20T10:00:00Z', author: { name: 'Ann' }, parents: { nodes: [{ oid: sha(1) }] } }] } },
        c1: { history: { pageInfo: { hasNextPage: false }, nodes: [{ oid: sha(5), messageHeadline: 'Five', committedDate: '2026-12-01T09:00:00Z', author: { name: 'Bob' }, parents: { nodes: [{ oid: sha(2) }] } }, { oid: sha(2), messageHeadline: 'Two', committedDate: '2026-11-20T10:00:00Z', author: { name: 'Ann' }, parents: { nodes: [] } }] } },
      },
    }, 2)
    expect(merged.more).toBe(true)
    expect(merged.commits.map((commit) => commit.subject)).toEqual(['Three', 'Five', 'Two'])
    expect(historyQuery(2)).toContain('c1: object(oid: $o1)')
  })

  it('draws what the branch rule chooses, with its chips, from two queries', async () => {
    const queries: string[] = []
    const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string }
      queries.push(query)
      const data = query.includes('query RemoteRefs')
        ? { repository: { defaultBranchRef: { name: 'main' }, branches: { nodes: [{ name: 'main', target: { oid: sha(3), committedDate: '2026-12-01T10:00:00Z', author: { name: 'Ann' } } }, { name: 'gh-pages', target: { oid: sha(9), committedDate: '2026-12-01T11:00:00Z', author: { name: 'github-actions[bot]' } } }] }, tags: { nodes: [{ name: 'v1', target: { oid: sha(3), committedDate: '2026-12-01T10:00:00Z', author: { name: 'Ann' } } }] }, pullRequests: { nodes: [] } } }
        : { repository: { c0: { history: { pageInfo: { hasNextPage: false }, nodes: [{ oid: sha(3), messageHeadline: 'Three', committedDate: '2026-12-01T10:00:00Z', author: { name: 'Ann' }, parents: { nodes: [] } }] } } } }
      return new Response(JSON.stringify({ data }))
    }) as typeof fetch
    const history = new GraphQLHistory(new GitHub({ token: 't', browser: true, fetch: fetcher }))
    expect(await history.available()).toBeNull()
    const read = await history.read('js2264/ght', { pulls: [], limit: 300, choose: (refs) => refs.filter((ref) => ref.kind === 'branch' && ref.name === 'main') })
    expect(read.commits).toEqual([{ sha: sha(3), parents: [], subject: 'Three', author: 'Ann', date: '2026-12-01T10:00:00Z', refs: [{ kind: 'branch', name: 'main' }, { kind: 'tag', name: 'v1' }] }])
    // gh-pages was not chosen: one alias, the default branch's.
    expect(queries[1]).toContain('c0: object')
    expect(queries[1]).not.toContain('c1: object')
  })
})

describe('the site’s sign-in', () => {
  afterEach(() => {
    document.body.replaceChildren()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  it('is all the site shows with no token kept: the demo is the development page’s, on ?demo or ?still', () => {
    expect(connect()).toBeNull()
    window.history.replaceState(null, '', '/?still')
    expect(connect()?.source).toBe('demo')
  })

  it('says what is wrong with a token, sends one pasted at once, keeps it and opens the page again', async () => {
    const reload = vi.fn()
    const page = signInPage(reload)
    document.body.append(page)
    expect(page.querySelector('a.gate-new')?.getAttribute('href')).toBe(NEW_TOKEN_URL)
    expect(page.querySelectorAll('input')).toHaveLength(1)
    const field = page.querySelector<HTMLInputElement>('.gate-input')
    const form = page.querySelector<HTMLFormElement>('form.gate-card')
    const note = (): Element | null => page.querySelector('.gate-note')
    if (field === null || form === null) throw new Error('no field')
    // Typed, it waits for Enter.
    field.value = 'not a token'
    field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true }))
    expect(note()?.getAttribute('data-state')).not.toBe('busy')
    form.requestSubmit()
    await vi.waitFor(() => expect(note()?.getAttribute('data-state')).toBe('problem'))
    expect(note()?.textContent).toBe('That is not a GitHub token.')
    // Pasted whole, it goes at once, through the page's own fetch.
    vi.stubGlobal('fetch', strictFetch(() => new Response(JSON.stringify({ login: 'js2264' }), { headers: { etag: '"1"' } })))
    field.value = ' ghp_good0000000000000000000000000000000000 '
    field.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }))
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(note()?.textContent).toBe('Signed in as js2264.')
    expect(storedToken()).toBe('ghp_good0000000000000000000000000000000000')
  })

  it('forgets the token, the lists and the board on sign out, and opens the sign-in again', () => {
    window.localStorage.setItem('ght:web:token', 'ghp_good0000000000000000000000000000000000')
    window.localStorage.setItem('ght:web:config', '{"owners":["js2264"]}')
    const reload = vi.fn()
    signOut(reload)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(Object.keys(window.localStorage).filter((key) => key.startsWith('ght:web:'))).toEqual([])
    expect(connect()).toBeNull()
  })
})
