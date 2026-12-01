import { describe, expect, it } from 'vitest'
import { boardEntries, dissolve, entryKey, fold, group, hide, isOnBoard, join, leave, members, move, normalizeLayout, nudge, rename, show } from '../src/layout'
import { DEFAULT_LAYOUT, emptyState, type Layout, type Repo, type RepoState } from '../src/model'

const NOW = Date.parse('2026-12-01T16:00:00Z')
const DAY = 24 * 60 * 60 * 1000

function repo(key: string, daysAgo: number, extra: Partial<Repo> = {}): RepoState {
  const [owner, name] = key.split('/') as [string, string]
  const pushedAt = new Date(NOW - daysAgo * DAY).toISOString()
  return emptyState({ key, owner, name, url: `https://github.com/${key}`, description: '', private: false, fork: false, parent: null, archived: false, defaultBranch: 'main', pushedAt, language: null, stars: 0, admin: false, ...extra })
}

const REPOS = [repo('o/a', 1), repo('o/b', 2), repo('o/c', 3), repo('o/d', 4), repo('o/old', 400), repo('o/attic', 1, { archived: true })]
const keys = (layout: Layout): string[] => boardEntries(REPOS, layout, NOW).map(entryKey)
const shown = (layout: Layout) => boardEntries(REPOS, layout, NOW)

describe('the layout as read', () => {
  it('drops what is not well formed, and lets the first metarepo keep a repository', () => {
    const layout = normalizeLayout({
      order: ['o/a', 'o/a', 'meta:nope', 'not a key', 42, 'meta:one', 'o/b'],
      hidden: ['o/c', 'o/c', 'bad'],
      metarepos: [
        { name: '  one  ', repos: ['o/b', 'o/d'], folded: true },
        { name: 'two', repos: ['o/b', 'o/a'] },
        { name: 'one', repos: [] },
        { name: '', repos: ['o/c'] },
        'junk',
      ],
      idleMonths: 999,
      extra: true,
    })
    expect(layout.metarepos).toEqual([
      { name: 'one', repos: ['o/b', 'o/d'], folded: true },
      { name: 'two', repos: ['o/a'], folded: false },
    ])
    // A repository in a metarepo is placed by its metarepo, not by the order.
    expect(layout.order).toEqual(['meta:one'])
    expect(layout.hidden).toEqual(['o/c'])
    expect(layout.idleMonths).toBe(DEFAULT_LAYOUT.idleMonths)
    expect(normalizeLayout(null)).toEqual(DEFAULT_LAYOUT)
    expect(normalizeLayout({ metarepos: [{ name: 'x'.repeat(80), repos: [] }] }).metarepos[0]?.name).toHaveLength(60)
  })
})

describe('what is on the board', () => {
  it('follows the default rule for what nobody placed: not archived, moved within the months', () => {
    expect(keys(DEFAULT_LAYOUT)).toEqual(['o/a', 'o/b', 'o/c', 'o/d'])
    expect(keys({ ...DEFAULT_LAYOUT, idleMonths: 0 })).toEqual(['o/a', 'o/b', 'o/c', 'o/d', 'o/old'])
  })

  it('keeps what was placed whatever its age, before the rest, and leaves out what was hidden', () => {
    const layout = normalizeLayout({ order: ['o/old', 'o/c'], hidden: ['o/a'] })
    expect(keys(layout)).toEqual(['o/old', 'o/c', 'o/b', 'o/d'])
    expect(isOnBoard(REPOS[0]!, layout, NOW)).toBe(false)
  })

  it('stands a metarepo where the order puts it, or after the rest', () => {
    const layout = normalizeLayout({ order: ['o/d', 'meta:pair'], metarepos: [{ name: 'pair', repos: ['o/b', 'o/old'] }, { name: 'empty', repos: [] }] })
    expect(keys(layout)).toEqual(['o/d', 'meta:pair', 'o/a', 'o/c', 'meta:empty'])
    const pair = layout.metarepos[0]!
    expect(members(pair, REPOS, layout).map((state) => state.repo.key)).toEqual(['o/b', 'o/old'])
    expect(members(pair, REPOS, hide(layout, ['o/old'])).map((state) => state.repo.key)).toEqual(['o/b'])
  })
})

describe('arranging by hand', () => {
  it('moves a card before or after another, freezing the order it was shown in', () => {
    const next = move(DEFAULT_LAYOUT, shown(DEFAULT_LAYOUT), 'o/d', 'o/a', 'before')
    expect(next.order).toEqual(['o/d', 'o/a', 'o/b', 'o/c'])
    expect(keys(move(next, shown(next), 'o/d', 'o/c', 'after'))).toEqual(['o/a', 'o/b', 'o/c', 'o/d'])
    expect(move(DEFAULT_LAYOUT, shown(DEFAULT_LAYOUT), 'o/a', 'o/a', 'after')).toBe(DEFAULT_LAYOUT)
  })

  it('moves a card into a metarepo next to a member, and out of it next to a card', () => {
    const start = normalizeLayout({ metarepos: [{ name: 'm', repos: ['o/a', 'o/b'] }] })
    const inside = move(start, shown(start), 'o/c', 'o/a', 'after')
    expect(inside.metarepos[0]?.repos).toEqual(['o/a', 'o/c', 'o/b'])
    const out = move(inside, shown(inside), 'o/b', 'o/d', 'before')
    expect(out.metarepos[0]?.repos).toEqual(['o/a', 'o/c'])
    expect(keys(out)).toEqual(['o/b', 'o/d', 'meta:m'])
  })

  it('nudges a card one place in its own container', () => {
    const later = nudge(DEFAULT_LAYOUT, shown(DEFAULT_LAYOUT), 'o/a', 1)
    expect(keys(later)).toEqual(['o/b', 'o/a', 'o/c', 'o/d'])
    expect(nudge(later, shown(later), 'o/b', -1)).toBe(later)
    const meta = normalizeLayout({ metarepos: [{ name: 'm', repos: ['o/a', 'o/b'] }] })
    expect(nudge(meta, shown(meta), 'o/a', 1).metarepos[0]?.repos).toEqual(['o/b', 'o/a'])
  })

  it('makes a metarepo of a card dropped on another, where the target stood, and names it freely', () => {
    const made = group(DEFAULT_LAYOUT, shown(DEFAULT_LAYOUT), 'o/d', 'o/b')
    expect(made.name).toBe('b + d')
    expect(made.layout.metarepos).toEqual([{ name: 'b + d', repos: ['o/b', 'o/d'], folded: false }])
    expect(keys(made.layout)).toEqual(['o/a', 'meta:b + d', 'o/c'])
    // Dropped on a member, a card joins the member's metarepo.
    const joined = group(made.layout, shown(made.layout), 'o/c', 'o/d')
    expect(joined.name).toBe('b + d')
    expect(joined.layout.metarepos[0]?.repos).toEqual(['o/b', 'o/d', 'o/c'])
    // A second pair under the same name is numbered.
    const again = group(dissolve(made.layout, shown(made.layout), 'b + d'), shown(DEFAULT_LAYOUT), 'o/d', 'o/b')
    expect(again.name).toBe('b + d')
    const twice = group(made.layout, shown(made.layout), 'o/c', 'o/a')
    expect(twice.layout.metarepos.map((meta) => meta.name)).toEqual(['b + d', 'a + c'])
    expect(freeNameOf(normalizeLayout({ metarepos: [{ name: 'a + c', repos: [] }] }))).toBe('a + c 2')
  })

  it('joins, leaves, renames, folds and dissolves', () => {
    const start = normalizeLayout({ order: ['o/a', 'meta:m', 'o/b'], metarepos: [{ name: 'm', repos: ['o/c'] }] })
    const joined = join(start, 'o/a', 'm')
    expect(joined.metarepos[0]?.repos).toEqual(['o/c', 'o/a'])
    expect(joined.order).toEqual(['meta:m', 'o/b'])
    const left = leave(joined, shown(joined), 'o/c')
    expect(keys(left)).toEqual(['meta:m', 'o/c', 'o/b', 'o/d'])
    const renamed = rename(left, 'm', '  Family   name ')
    expect(renamed.metarepos[0]?.name).toBe('Family name')
    expect(renamed.order[0]).toBe('meta:Family name')
    expect(rename(renamed, 'Family name', '')).toBe(renamed)
    expect(fold(renamed, 'Family name', true).metarepos[0]?.folded).toBe(true)
    const gone = dissolve(renamed, shown(renamed), 'Family name')
    expect(gone.metarepos).toEqual([])
    expect(keys(gone)).toEqual(['o/a', 'o/c', 'o/b', 'o/d'])
  })
})

describe('the drawer’s clicks', () => {
  it('hides a repository and puts it back where the default rule had it', () => {
    const hidden = hide(DEFAULT_LAYOUT, ['o/b'])
    expect(keys(hidden)).toEqual(['o/a', 'o/c', 'o/d'])
    const back = show(hidden, REPOS, ['o/b'], NOW)
    expect(back.order).toEqual([])
    expect(keys(back)).toEqual(['o/a', 'o/b', 'o/c', 'o/d'])
  })

  it('places a repository the default rule leaves off, after the ones placed', () => {
    const placed = show(normalizeLayout({ order: ['o/c'] }), REPOS, ['o/old', 'o/attic'], NOW)
    expect(placed.order).toEqual(['o/c', 'o/old', 'o/attic'])
    expect(keys(placed)).toEqual(['o/c', 'o/old', 'o/attic', 'o/a', 'o/b', 'o/d'])
    expect(keys(hide(placed, ['o/old']))).not.toContain('o/old')
  })
})

function freeNameOf(layout: Layout): string {
  return group(layout, shown(layout), 'o/c', 'o/a').name
}
