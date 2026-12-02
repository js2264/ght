import { afterEach, describe, expect, it } from 'vitest'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hookNews, splitPayloads } from '../src/engine/hooks'
import { restNotice, restNotices } from '../src/engine/map'
import { GhForwarder } from '../node/hooks'

describe('what a webhook delivery is news of', () => {
  const repository = { full_name: 'js2264/ght' }

  it('names the parts to poll now, from the payload’s shape', () => {
    expect(hookNews({ zen: 'Design for failure.', hook_id: 1, repository })).toEqual({ key: 'js2264/ght', parts: [], stale: [] })
    expect(hookNews({ ref: 'refs/heads/main', before: 'a', after: 'b', pusher: { name: 'js2264' }, repository })).toEqual({ key: 'js2264/ght', parts: ['branches'], stale: ['branches'] })
    expect(hookNews({ ref: 'refs/tags/v1.0.0', pusher: { name: 'js2264' }, repository })?.parts).toEqual(['branches', 'info', 'releases'])
    expect(hookNews({ ref: 'refs/heads/main', pusher: { name: 'js2264' }, repository: { ...repository, default_branch: 'main' } })?.parts).toEqual(['branches', 'releases'])
    expect(hookNews({ action: 'opened', pull_request: { number: 3 }, repository })).toMatchObject({ parts: ['pulls'], stale: ['pulls'] })
    expect(hookNews({ action: 'submitted', review: {}, pull_request: { number: 3 }, repository })?.parts).toEqual(['pulls'])
    expect(hookNews({ action: 'created', issue: { number: 3, pull_request: { url: 'u' } }, comment: {}, repository })?.parts).toEqual(['pulls'])
    expect(hookNews({ action: 'created', issue: { number: 4 }, comment: {}, repository })?.parts).toEqual(['issues'])
    expect(hookNews({ action: 'opened', issue: { number: 5 }, repository })?.parts).toEqual(['issues'])
    expect(hookNews({ action: 'completed', workflow_run: { id: 1, pull_requests: [] }, repository })).toMatchObject({ parts: ['runs'], stale: [] })
    expect(hookNews({ action: 'in_progress', workflow_job: { id: 1 }, repository })?.parts).toEqual(['runs', 'jobs'])
    expect(hookNews({ action: 'completed', check_suite: { id: 1 }, repository })).toMatchObject({ parts: ['branches', 'pulls'], stale: ['branches', 'pulls'] })
    expect(hookNews({ sha: 'abc', context: 'codecov/patch', state: 'success', repository })?.stale).toEqual(['branches', 'pulls'])
    expect(hookNews({ action: 'published', release: { tag_name: 'v1' }, repository })?.parts).toEqual(['branches', 'info', 'releases'])
    expect(hookNews({ ref: 'v1', ref_type: 'tag', repository })?.parts).toEqual(['branches', 'info', 'releases'])
    expect(hookNews({ ref: 'js/feature', ref_type: 'branch', repository })?.parts).toEqual(['branches'])
  })

  it('believes nothing that names no repository, or not one well formed', () => {
    expect(hookNews(null)).toBeNull()
    expect(hookNews('push')).toBeNull()
    expect(hookNews({ pusher: {} })).toBeNull()
    expect(hookNews({ pusher: {}, repository: { full_name: '../../etc/passwd' } })).toBeNull()
  })

  it('pulls whole payloads out of a pipe, wherever a read ends', () => {
    const one = JSON.stringify({ a: 'a "quoted" } brace', b: [1, { c: '\\' }] })
    const two = JSON.stringify({ message: 'line one\nline two {' }, null, 2)
    const stream = `${one}\n${two}\n`
    for (let cut = 0; cut <= stream.length; cut += 7) {
      const first = splitPayloads(stream.slice(0, cut))
      const second = splitPayloads(first.rest + stream.slice(cut))
      expect([...first.values, ...second.values].map((value) => JSON.parse(value))).toEqual([JSON.parse(one), JSON.parse(two)])
      expect(second.rest).toBe('')
    }
    expect(splitPayloads('notice: printing to stdout\n{"a":1}').values).toEqual(['{"a":1}'])
  })
})

describe('a notification, as the inbox lists it', () => {
  const thread = (subject: Record<string, unknown>, reason = 'subscribed', extra: Record<string, unknown> = {}) => ({
    id: '42',
    reason,
    updated_at: '2026-12-01T10:00:00Z',
    subject: { title: ' A title ', latest_comment_url: null, ...subject },
    repository: { full_name: 'koszullab/metaTOR' },
    ...extra,
  })

  it('goes where GitHub shows it, at its latest comment', () => {
    expect(restNotice(thread({ type: 'PullRequest', url: 'https://api.github.com/repos/koszullab/metaTOR/pulls/7', latest_comment_url: 'https://api.github.com/repos/koszullab/metaTOR/pulls/comments/55' }, 'review_requested'))).toEqual({
      id: '42',
      repo: 'koszullab/metaTOR',
      kind: 'pull',
      reason: 'review',
      title: 'A title',
      url: 'https://github.com/koszullab/metaTOR/pull/7#discussion_r55',
      number: 7,
      updatedAt: '2026-12-01T10:00:00Z',
    })
    // A new pull request: its latest comment is itself.
    expect(restNotice(thread({ type: 'PullRequest', url: 'https://api.github.com/repos/koszullab/metaTOR/pulls/7', latest_comment_url: 'https://api.github.com/repos/koszullab/metaTOR/pulls/7' }))?.url).toBe('https://github.com/koszullab/metaTOR/pull/7')
    expect(restNotice(thread({ type: 'Commit', url: 'https://api.github.com/repos/koszullab/metaTOR/commits/0123456789abcdef0123456789abcdef01234567' }, 'author'))?.url).toBe('https://github.com/koszullab/metaTOR/commit/0123456789abcdef0123456789abcdef01234567')
    expect(restNotice(thread({ type: 'CheckSuite', url: null }, 'ci_activity'))).toMatchObject({ kind: 'run', reason: 'ci', url: 'https://github.com/koszullab/metaTOR/actions', number: null })
    expect(restNotice(thread({ type: 'Discussion', url: null }))?.url).toBe('https://github.com/koszullab/metaTOR/discussions')
    expect(restNotice(thread({ type: 'RepositoryDependabotAlertsThread', url: null }, 'security_alert'))).toMatchObject({ kind: 'alert', reason: 'security', url: 'https://github.com/koszullab/metaTOR/security' })
    expect(restNotice(thread({ type: 'SomethingNew', url: null }, 'something_new'))).toMatchObject({ kind: 'other', reason: 'other', url: 'https://github.com/koszullab/metaTOR' })
  })

  it('builds no link from what it does not recognise', () => {
    expect(restNotice(thread({ type: 'Issue', url: 'https://evil.example/repos/koszullab/metaTOR/issues/7' }))?.url).toBe('https://github.com/koszullab/metaTOR')
    expect(restNotice(thread({ type: 'Issue', url: null }, 'mention', { repository: { full_name: 'javascript:alert(1)' } }))).toBeNull()
    expect(restNotice({ ...thread({ type: 'Issue', url: null }), id: 'not a number' })).toBeNull()
  })

  it('lists them newest first', () => {
    const older = thread({ type: 'Issue', url: null })
    const newer = { ...thread({ type: 'Issue', url: null }), id: '43', updated_at: '2026-12-01T11:00:00Z' }
    expect(restNotices([older, newer, 'junk']).map((notice) => notice.id)).toEqual(['43', '42'])
  })
})

/**
 * A gh that behaves as gh and its webhook extension do: lists the extension,
 * and forwards by writing a ping and a push — the second cut in two writes —
 * to its standard output, starting a process of its own on the way as gh runs
 * an extension. A repository ending in `refused` fails as the extension does
 * where you are not an administrator.
 */
const FAKE_GH = `#!/usr/bin/env node
const { spawn } = require('node:child_process')
const { appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === 'extension' && args[1] === 'list') {
  process.stdout.write(process.env.FAKE_NO_EXTENSION === '1' ? 'gh copilot\\tgithub/gh-copilot\\tv1.0.0\\n' : 'gh webhook\\tcli/gh-webhook\\tv0.0.13\\n')
  process.exit(0)
}
if (args[0] !== 'webhook' || args[1] !== 'forward') process.exit(2)
const repo = (args.find((arg) => arg.startsWith('--repo=')) || '').slice('--repo='.length)
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ repo, token: process.env.GH_TOKEN, events: args.find((arg) => arg.startsWith('--events=')) }) + '\\n')
if (repo.endsWith('refused')) {
  process.stderr.write('Error: you do not have access to this feature\\n')
  process.exit(1)
}
const extension = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ pids: [process.pid, extension.pid] }) + '\\n')
process.stderr.write('Forwarding Webhook events from GitHub...\\n')
process.stdout.write(JSON.stringify({ zen: 'Keep it logically awesome.', hook_id: 1, repository: { full_name: repo } }) + '\\n')
const push = JSON.stringify({ ref: 'refs/heads/main', pusher: { name: 'js2264' }, head_commit: { message: 'one\\ntwo {' }, repository: { full_name: repo } }, null, 2)
setTimeout(() => {
  process.stderr.write('[LOG] received event "push"\\n')
  process.stdout.write(push.slice(0, 30))
  setTimeout(() => process.stdout.write(push.slice(30) + '\\n'), 30)
}, 30)
setInterval(() => {}, 1000)
`

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(check: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe.skipIf(process.platform === 'win32')('gh webhook forward', () => {
  let dir = ''
  afterEach(async () => {
    delete process.env.FAKE_LOG
    delete process.env.FAKE_NO_EXTENSION
    if (dir !== '') await rm(dir, { recursive: true, force: true })
    dir = ''
  })

  async function fake(): Promise<{ gh: string; log: string }> {
    dir = await mkdtemp(join(tmpdir(), 'ght-hooks-'))
    const gh = join(dir, 'gh')
    await writeFile(gh, FAKE_GH)
    await chmod(gh, 0o755)
    const log = join(dir, 'log')
    await writeFile(log, '')
    process.env.FAKE_LOG = log
    return { gh, log }
  }

  const lines = async (log: string): Promise<Array<Record<string, unknown>>> =>
    (await readFile(log, 'utf8'))
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>)

  it('says whether gh has its webhook extension', async () => {
    const { gh } = await fake()
    expect(await new GhForwarder({ token: 't', gh }).available()).toBeNull()
    process.env.FAKE_NO_EXTENSION = '1'
    expect(await new GhForwarder({ token: 't', gh }).available()).toMatch(/gh extension install cli\/gh-webhook/)
  })

  it('reads the payloads up the pipe, and stops gh and its extension together', async () => {
    const { gh, log } = await fake()
    const forwarder = new GhForwarder({ token: 'the-token', gh })
    expect(await forwarder.available()).toBeNull()
    const states: string[] = []
    const events: unknown[] = []
    forwarder.listen({ state: (key, state) => states.push(`${key} ${state}`), event: (key, payload) => events.push([key, payload]) })
    forwarder.watch(['js2264/ght'])
    await until(() => events.length === 2)
    expect(states).toEqual(['js2264/ght starting', 'js2264/ght live'])
    expect(events[1]).toEqual(['js2264/ght', { ref: 'refs/heads/main', pusher: { name: 'js2264' }, head_commit: { message: 'one\ntwo {' }, repository: { full_name: 'js2264/ght' } }])
    const [asked, started] = await lines(log)
    // The token went in the environment, never on the command line; the events are ght's list.
    expect(asked).toMatchObject({ repo: 'js2264/ght', token: 'the-token', events: '--events=push,issues,create,delete,pull_request,pull_request_review,pull_request_review_comment,issue_comment,workflow_run,workflow_job,check_suite,status,release' })
    const pids = (started?.['pids'] as number[]) ?? []
    expect(pids.every(alive)).toBe(true)
    forwarder.watch([])
    await until(() => !pids.some(alive))
    expect(states).not.toContain('js2264/ght failed')
  })

  it('says why a forward stopped, and starts it again after a pause', async () => {
    const { gh, log } = await fake()
    const forwarder = new GhForwarder({ token: 't', gh, backoff: () => 50 })
    await forwarder.available()
    const said: string[] = []
    forwarder.listen({ state: (_key, state, message) => said.push(`${state}${message === '' ? '' : `: ${message}`}`), event: () => {} })
    forwarder.watch(['koszullab/refused'])
    await until(async () => (await lines(log)).length >= 3)
    forwarder.stop()
    expect(said.slice(0, 2)).toEqual(['starting', 'failed: you do not have access to this feature'])
    expect(said.filter((each) => each === 'starting').length).toBeGreaterThanOrEqual(2)
  })
})
