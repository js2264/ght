import { describe, expect, it } from 'vitest'
import { drawnHistory, drawsRef, globMatch, judgeBranch, judgeBranches, resetBranches, showAllBranches, toggleBranch } from '../src/branches'
import { normalizeLayout } from '../src/layout'
import { DEFAULT_LAYOUT, DEFAULT_MASKED_BRANCHES, type GraphCommit, type Pull, type RefHead } from '../src/model'

const KEY = 'o/r'
const head = (name: string, author = 'Ann', kind: RefHead['kind'] = 'branch', sha = name): RefHead => ({ kind, name, sha, author, date: '2026-12-01T00:00:00Z' })

describe('the branches a history hides by default', () => {
  it('matches patterns: * is anything, slashes too, case aside', () => {
    expect(globMatch('dependabot/*', 'dependabot/npm_and_yarn/vite-6.4.4')).toBe(true)
    expect(globMatch('RELEASE_*', 'RELEASE_3_22')).toBe(true)
    expect(globMatch('release_*', 'RELEASE_3_22')).toBe(true)
    expect(globMatch('gh-pages', 'gh-pages-old')).toBe(false)
    expect(globMatch('pre-commit-ci*', 'pre-commit-ci-update-config')).toBe(true)
    expect(globMatch('a.b', 'axb')).toBe(false)
  })

  it('hides sites, release branches, bots’ branches and branches a bot made; never the default branch', () => {
    const verdict = (name: string, author = 'Ann') => judgeBranch(name, author, KEY, 'main', DEFAULT_LAYOUT)
    expect(verdict('gh-pages')).toEqual({ hiddenBy: 'pattern', rule: 'gh-pages', shownByHand: false })
    expect(verdict('RELEASE_3_21').hiddenBy).toBe('pattern')
    expect(verdict('dependabot/uv/numpy-2.4.0').rule).toBe('dependabot/*')
    expect(verdict('docs-build', 'github-actions[bot]')).toEqual({ hiddenBy: 'bot', rule: 'bot', shownByHand: false })
    expect(verdict('js/feature')).toEqual({ hiddenBy: null, rule: null, shownByHand: false })
    expect(judgeBranch('gh-pages', 'github-actions[bot]', KEY, 'gh-pages', DEFAULT_LAYOUT).hiddenBy).toBeNull()
    expect(judgeBranch('docs-build', 'github-actions[bot]', KEY, 'main', { ...DEFAULT_LAYOUT, maskBotBranches: false }).hiddenBy).toBeNull()
  })

  it('lists the default branch first, then the drawn, then the hidden', () => {
    const judged = judgeBranches([head('gh-pages'), head('js/x'), head('main'), head('v1', 'Ann', 'tag')], KEY, 'main', DEFAULT_LAYOUT)
    expect(judged.map((branch) => [branch.name, branch.isDefault, branch.hiddenBy])).toEqual([
      ['main', true, null],
      ['js/x', false, null],
      ['gh-pages', false, 'pattern'],
    ])
  })
})

describe('a click on a branch', () => {
  it('draws a hidden branch and hides it again, recording only what departs from the rule', () => {
    const shown = toggleBranch(DEFAULT_LAYOUT, KEY, { name: 'gh-pages', author: 'Ann' }, 'main')
    expect(shown.branches[KEY]).toEqual({ shown: ['gh-pages'], hidden: [] })
    expect(judgeBranch('gh-pages', 'Ann', KEY, 'main', shown)).toEqual({ hiddenBy: null, rule: 'gh-pages', shownByHand: true })
    const again = toggleBranch(shown, KEY, { name: 'gh-pages', author: 'Ann' }, 'main')
    expect(again.branches[KEY]).toBeUndefined()
    const hidden = toggleBranch(DEFAULT_LAYOUT, KEY, { name: 'js/x', author: 'Ann' }, 'main')
    expect(hidden.branches[KEY]).toEqual({ shown: [], hidden: ['js/x'] })
    expect(judgeBranch('js/x', 'Ann', KEY, 'main', hidden).hiddenBy).toBe('hand')
    expect(toggleBranch(hidden, KEY, { name: 'js/x', author: 'Ann' }, 'main').branches).toEqual({})
    expect(toggleBranch(DEFAULT_LAYOUT, KEY, { name: 'main', author: 'Ann' }, 'main')).toBe(DEFAULT_LAYOUT)
  })

  it('shows every branch at once, and goes back to the rule', () => {
    const judged = judgeBranches([head('main'), head('gh-pages'), head('js/x'), head('dependabot/a')], KEY, 'main', DEFAULT_LAYOUT)
    const all = showAllBranches(DEFAULT_LAYOUT, KEY, judged)
    expect(all.branches[KEY]).toEqual({ shown: ['dependabot/a', 'gh-pages'], hidden: [] })
    expect(resetBranches(all, KEY).branches).toEqual({})
  })
})

describe('what is drawn', () => {
  it('draws a pull request with its branch, and one from a fork always', () => {
    const judged = judgeBranches([head('main'), head('dependabot/a'), head('js/x')], KEY, 'main', DEFAULT_LAYOUT)
    const pull = (number: number, branch: string) => ({ number, head: branch }) as Pull
    const pulls = [pull(1, 'dependabot/a'), pull(2, 'js/x'), pull(3, 'someone:patch-1')]
    expect(drawsRef(head('1', 'dependabot[bot]', 'pull'), judged, pulls)).toBe(false)
    expect(drawsRef(head('2', 'Ann', 'pull'), judged, pulls)).toBe(true)
    expect(drawsRef(head('3', 'Bo', 'pull'), judged, pulls)).toBe(true)
    expect(drawsRef(head('v1', 'Ann', 'tag'), judged, pulls)).toBe(false)
  })

  it('keeps the commits the drawn refs reach, with their chips and the tags', () => {
    const commit = (sha: string, parents: string[], refs: GraphCommit['refs'] = []): GraphCommit => ({ sha, parents, subject: sha, author: 'Ann', date: '2026-12-01T00:00:00Z', refs })
    const history = [commit('p1', ['p0'], [{ kind: 'branch', name: 'gh-pages' }]), commit('m2', ['m1'], [{ kind: 'branch', name: 'main' }]), commit('p0', []), commit('m1', ['m0'], [{ kind: 'tag', name: 'v1' }]), commit('m0', [])]
    const kept = drawnHistory(history, [head('main', 'Ann', 'branch', 'm2')])
    expect(kept.map((each) => each.sha)).toEqual(['m2', 'm1', 'm0'])
    expect(kept[1]!.refs).toEqual([{ kind: 'tag', name: 'v1' }])
  })
})

describe('the branches in the layout, as read', () => {
  it('keeps the default patterns when none are written, and an empty list when one is', () => {
    expect(normalizeLayout({}).maskedBranches).toEqual(DEFAULT_MASKED_BRANCHES)
    expect(normalizeLayout({ maskedBranches: [] }).maskedBranches).toEqual([])
    expect(normalizeLayout({ maskedBranches: [' gh-pages ', 'bad pattern', '', 'x'.repeat(200), 'gh-pages'] }).maskedBranches).toEqual(['gh-pages'])
    expect(normalizeLayout({ maskBotBranches: 'no' }).maskBotBranches).toBe(true)
    expect(normalizeLayout({ maskBotBranches: false }).maskBotBranches).toBe(false)
  })

  it('keeps only well-formed choices, a branch shown and hidden at once counting as hidden', () => {
    const layout = normalizeLayout({ branches: { 'o/r': { shown: ['a', 'b c', 'b'], hidden: ['b', 'x~1'] }, 'not a key': { shown: ['a'] }, 'o/empty': { shown: [], hidden: [] } } })
    expect(layout.branches).toEqual({ 'o/r': { shown: ['a'], hidden: ['b'] } })
  })
})
