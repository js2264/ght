import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkAction } from '../src/engine/actions'
import { graphChecks, rollupCounts } from '../src/engine/map'
import { dispatchInputs } from '../src/engine/workflows'
import { GitHubEngine } from '../src/engine/sync'

describe('what the page may ask the engine to do', () => {
  const tracked = (key: string): boolean => key === 'js2264/ght'

  it('takes a well-formed action on a repository ght tracks', () => {
    expect(checkAction({ kind: 'rerun-failed', repo: 'js2264/ght', run: 12 }, tracked)).toEqual({ kind: 'rerun-failed', repo: 'js2264/ght', run: 12 })
    expect(checkAction({ kind: 'merge', repo: 'js2264/ght', pull: 3, method: 'squash' }, tracked)).toEqual({ kind: 'merge', repo: 'js2264/ght', pull: 3, method: 'squash' })
    expect(checkAction({ kind: 'dispatch', repo: 'js2264/ght', workflow: 7, ref: 'js/feature', inputs: { version: '1.2.3' } }, tracked)).toMatchObject({ ref: 'js/feature', inputs: { version: '1.2.3' } })
    expect(checkAction({ kind: 'mark-read', thread: '9001' }, tracked)).toEqual({ kind: 'mark-read', thread: '9001' })
    expect(checkAction({ kind: 'mark-all-read' }, tracked)).toEqual({ kind: 'mark-all-read' })
  })

  it('refuses, with a sentence, anything else', () => {
    expect(checkAction({ kind: 'rerun-failed', repo: 'someone/else', run: 12 }, tracked)).toMatch(/not a repository ght tracks/)
    expect(checkAction({ kind: 'cancel-run', repo: 'js2264/ght', run: -1 }, tracked)).toMatch(/No run/)
    expect(checkAction({ kind: 'merge', repo: 'js2264/ght', pull: 3, method: 'force' }, tracked)).toMatch(/No way to merge/)
    expect(checkAction({ kind: 'dispatch', repo: 'js2264/ght', workflow: 7, ref: '../../etc', inputs: {} }, tracked)).toMatch(/branch/)
    expect(checkAction({ kind: 'dispatch', repo: 'js2264/ght', workflow: 7, ref: 'main', inputs: { 'bad name!': 'x' } }, tracked)).toMatch(/inputs/)
    expect(checkAction({ kind: 'mark-read', thread: 'drop table' }, tracked)).toMatch(/notification/)
    expect(checkAction({ kind: 'delete-everything', repo: 'js2264/ght' }, tracked)).toMatch(/does not know/)
    expect(checkAction('merge', tracked)).toMatch(/No repository/)
  })
})

describe('a commit’s checks', () => {
  it('counts the fine ones — passed, skipped, neutral — of all of them', () => {
    expect(rollupCounts({ state: 'FAILURE', contexts: { totalCount: 6, checkRunCountsByState: [{ state: 'SUCCESS', count: 3 }, { state: 'SKIPPED', count: 1 }, { state: 'FAILURE', count: 1 }], statusContextCountsByState: [{ state: 'SUCCESS', count: 1 }] } })).toEqual({ ok: 5, total: 6 })
    expect(rollupCounts(null)).toBeNull()
  })

  it('lists them one by one: a workflow’s jobs and other services’ statuses, linked only to https', () => {
    const checks = graphChecks({
      repository: {
        object: {
          statusCheckRollup: {
            contexts: {
              nodes: [
                { __typename: 'CheckRun', name: 'test (3.12)', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/js2264/ght/actions/runs/1/job/2', checkSuite: { workflowRun: { workflow: { name: 'CI' } } } },
                { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: null, detailsUrl: 'javascript:alert(1)', checkSuite: { workflowRun: null } },
                { __typename: 'StatusContext', context: 'codecov/patch', state: 'SUCCESS', targetUrl: 'https://codecov.io/x' },
              ],
            },
          },
        },
      },
    })
    expect(checks).toEqual([
      { name: 'test (3.12)', workflow: 'CI', state: 'failed', url: 'https://github.com/js2264/ght/actions/runs/1/job/2' },
      { name: 'lint', workflow: null, state: 'running', url: null },
      { name: 'codecov/patch', workflow: null, state: 'done', url: 'https://codecov.io/x' },
    ])
    expect(checkAction({ kind: 'checks', repo: 'js2264/ght', sha: 'a'.repeat(40) }, (key) => key === 'js2264/ght')).toEqual({ kind: 'checks', repo: 'js2264/ght', sha: 'a'.repeat(40) })
    expect(checkAction({ kind: 'checks', repo: 'js2264/ght', sha: 'HEAD~1' }, (key) => key === 'js2264/ght')).toMatch(/No commit/)
  })
})

describe('a manual workflow’s inputs, from its file', () => {
  it('reads them under on.workflow_dispatch, as each type asks', () => {
    const text = [
      'name: Release',
      'on:',
      '  workflow_dispatch:',
      '    inputs:',
      '      version:',
      '        description: The version',
      '        required: true',
      '      channel:',
      '        type: choice',
      '        options: [pypi, testpypi]',
      '        default: pypi',
      '      dry-run:',
      '        type: boolean',
      '        default: true',
      'jobs: {}',
    ].join('\n')
    expect(dispatchInputs(text)).toEqual([
      { name: 'version', description: 'The version', required: true, type: 'string', default: '', options: [] },
      { name: 'channel', description: '', required: false, type: 'choice', default: 'pypi', options: ['pypi', 'testpypi'] },
      { name: 'dry-run', description: '', required: false, type: 'boolean', default: 'true', options: [] },
    ])
  })

  it('says a workflow without workflow_dispatch cannot be started by hand, whatever form `on` takes', () => {
    expect(dispatchInputs('on: push\n')).toBeNull()
    expect(dispatchInputs('on: [push, pull_request]\n')).toBeNull()
    expect(dispatchInputs('on: workflow_dispatch\n')).toEqual([])
    expect(dispatchInputs('on: [push, workflow_dispatch]\n')).toEqual([])
    expect(dispatchInputs('on:\n  workflow_dispatch:\n  push:\n')).toEqual([])
    expect(dispatchInputs(': not yaml : [')).toBeNull()
  })
})

describe('the engine’s actions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** A GitHub that lists one repository with one failed run, one open pull request and a manual workflow, and records every write. */
  function github() {
    const writes: Array<{ method: string; path: string; body: unknown }> = []
    let refuseMerge = false
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      const path = `${url.pathname}${url.search}`
      const method = init?.method ?? 'GET'
      const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', etag: '"1"' } })
      if (method !== 'GET' && url.pathname !== '/graphql') {
        writes.push({ method, path, body: init?.body === undefined ? null : JSON.parse(String(init.body)) })
        if (refuseMerge && path.endsWith('/merge')) return json({ message: 'Pull Request is not mergeable' }, 405)
        if (path.endsWith('/merge')) return json({ merged: true, message: 'Pull Request successfully merged' })
        return new Response(null, { status: path.startsWith('/notifications') ? 205 : path.includes('/dispatches') ? 204 : 201 })
      }
      if (url.pathname === '/graphql') {
        const query = String(JSON.parse(String(init?.body)).query)
        if (query.includes('query WorkflowFile')) return json({ data: { repository: { object: { text: 'on:\n  workflow_dispatch:\n    inputs:\n      version:\n        required: true\n' } } } })
        return json({ data: { repository: { pullRequests: { nodes: [] }, refs: { nodes: [] } } } })
      }
      if (path === '/user') return json({ login: 'js2264' })
      if (path.startsWith('/user/repos')) return json([{ name: 'ght', owner: { login: 'js2264' }, html_url: 'https://github.com/js2264/ght', default_branch: 'main', pushed_at: '2026-12-01T10:00:00Z', permissions: { admin: true } }])
      if (path.includes('/actions/runs?')) return json({ workflow_runs: [{ id: 41, workflow_id: 7, name: 'CI', run_number: 9, status: 'completed', conclusion: 'failure', head_branch: 'main', created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:05:00Z' }] })
      if (path.includes('/actions/workflows?')) return json({ workflows: [{ id: 7, name: 'Release', path: '.github/workflows/release.yml', state: 'active' }] })
      if (path.startsWith('/notifications')) return json([])
      if (path.startsWith('/search/issues')) return json({ items: [] })
      return json([])
    }) as typeof fetch
    return {
      fetcher,
      writes,
      refuseMerge(on: boolean) {
        refuseMerge = on
      },
    }
  }

  async function ready(fake: ReturnType<typeof github>): Promise<GitHubEngine> {
    const engine = new GitHubEngine({ token: 't', config: { owners: [], include: [], exclude: [] }, fetch: fake.fetcher })
    engine.start()
    for (let i = 0; i < 30 && !(engine.snapshot().repos[0]?.loaded.runs === true && (engine.snapshot().repos[0]?.workflows.length ?? 0) > 0); i += 1) await vi.advanceTimersByTimeAsync(1000)
    return engine
  }

  it('re-runs, cancels, starts, approves, merges and marks read, each with one request', async () => {
    const fake = github()
    const engine = await ready(fake)
    expect(await engine.act({ kind: 'rerun-failed', repo: 'js2264/ght', run: 41 })).toEqual({ ok: true, message: 'The failed jobs of CI #9 are running again.' })
    expect(await engine.act({ kind: 'cancel-run', repo: 'js2264/ght', run: 41 })).toMatchObject({ ok: true })
    const inputs = await engine.act({ kind: 'workflow-inputs', repo: 'js2264/ght', workflow: 7 })
    expect(inputs.inputs?.map((input) => [input.name, input.required])).toEqual([['version', true]])
    expect(await engine.act({ kind: 'dispatch', repo: 'js2264/ght', workflow: 7, ref: 'main', inputs: { version: '1.0.0' } })).toEqual({ ok: true, message: 'Release is starting on main.' })
    expect(await engine.act({ kind: 'approve', repo: 'js2264/ght', pull: 3, body: '' })).toMatchObject({ ok: true })
    expect(await engine.act({ kind: 'merge', repo: 'js2264/ght', pull: 3, method: 'squash' })).toEqual({ ok: true, message: '#3 is merged, squashed.' })
    expect(await engine.act({ kind: 'mark-read', thread: '9001' })).toMatchObject({ ok: true })
    expect(fake.writes.map((write) => `${write.method} ${write.path}`)).toEqual([
      'POST /repos/js2264/ght/actions/runs/41/rerun-failed-jobs',
      'POST /repos/js2264/ght/actions/runs/41/cancel',
      'POST /repos/js2264/ght/actions/workflows/7/dispatches',
      'POST /repos/js2264/ght/pulls/3/reviews',
      'PUT /repos/js2264/ght/pulls/3/merge',
      'PATCH /notifications/threads/9001',
    ])
    expect(fake.writes[2]?.body).toEqual({ ref: 'main', inputs: { version: '1.0.0' } })
    expect(fake.writes[3]?.body).toEqual({ event: 'APPROVE' })
    expect(fake.writes[4]?.body).toEqual({ merge_method: 'squash' })
    engine.stop()
  })

  it('says what GitHub refused, and sends nothing for what it refuses itself', async () => {
    const fake = github()
    const engine = await ready(fake)
    fake.refuseMerge(true)
    expect(await engine.act({ kind: 'merge', repo: 'js2264/ght', pull: 3, method: 'merge' })).toEqual({ ok: false, message: 'GitHub said no: Pull Request is not mergeable (405)' })
    const before = fake.writes.length
    expect(await engine.act({ kind: 'merge', repo: 'someone/else', pull: 3, method: 'merge' } as never)).toMatchObject({ ok: false })
    expect(fake.writes.length).toBe(before)
    engine.stop()
  })
})
