/**
 * The board as the reader arranged it: which repositories are on it, in what
 * order, and which are gathered into metarepos (SPECS §5.5).
 *
 * Pure functions over a `Layout` (src/model.ts): the board draws what
 * {@link boardEntries} says, a drag or a key calls one of the operations
 * below and hands the result to the engine, and the engine keeps it in the
 * configuration file. A layout arrives from a file a person edits and from a
 * page the engine does not trust, so {@link normalizeLayout} reads it as
 * untrusted input, and every operation returns a normalised layout.
 *
 * **The default rule.** A repository nobody placed is on the board if it is
 * not archived and moved within `idleMonths` months — the brief's *hide what
 * has been idle for half a year* — and it stands after the placed ones, newest
 * first. A repository named in `order`, or in a metarepo, is on the board
 * whatever its age; one named in `hidden` is off it whatever its activity.
 *
 * **One metarepo per repository**: the first to claim one keeps it.
 */

import type { BranchChoice, Layout, Metarepo, RepoState } from './model'
import { DEFAULT_LAYOUT, DEFAULT_MASKED_BRANCHES, REPO_KEY } from './model'

const KEY = REPO_KEY
const META = 'meta:'
const NAME_LIMIT = 60
const MONTH = 30.44 * 24 * 60 * 60 * 1000

export type Entry = { kind: 'repo'; key: string } | { kind: 'meta'; name: string }

export function metaKey(name: string): string {
  return `${META}${name}`
}

export function isMetaKey(key: string): boolean {
  return key.startsWith(META)
}

export function metaName(key: string): string {
  return key.slice(META.length)
}

export function entryKey(entry: Entry): string {
  return entry.kind === 'repo' ? entry.key : metaKey(entry.name)
}

function cleanName(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT)
}

function keys(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && KEY.test(item)))]
}

/** A branch name git would take: no space, no control character, none of `~^:?*[\\`, not too long. */
const BRANCH = /^[^\s\x00-\x1f\x7f~^:?*[\\]{1,255}$/
/** A pattern of branch names: the same, with `*` allowed. */
const PATTERN = /^[^\s\x00-\x1f\x7f~^:?[\\]{1,100}$/

function stringList(value: unknown, pattern: RegExp, limit: number): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter((item) => pattern.test(item)))].slice(0, limit)
}

/** The branches shown and hidden by hand, per repository, well formed; a repository with neither is dropped. */
function branchChoices(value: unknown): Record<string, BranchChoice> {
  const record = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const out: Record<string, BranchChoice> = {}
  for (const [key, raw] of Object.entries(record).slice(0, 500)) {
    if (!KEY.test(key)) continue
    const choice = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
    const hidden = stringList(choice['hidden'], BRANCH, 500)
    const shown = stringList(choice['shown'], BRANCH, 500).filter((name) => !hidden.includes(name))
    if (shown.length > 0 || hidden.length > 0) out[key] = { shown, hidden }
  }
  return out
}

/** A layout from anywhere, made well formed: unknown fields dropped, duplicates and second claims removed. */
export function normalizeLayout(raw: unknown): Layout {
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const claimed = new Set<string>()
  const names = new Set<string>()
  const metarepos: Metarepo[] = []
  for (const item of Array.isArray(record['metarepos']) ? record['metarepos'] : []) {
    if (typeof item !== 'object' || item === null) continue
    const meta = item as Record<string, unknown>
    const name = cleanName(meta['name'])
    if (name === '' || names.has(name)) continue
    const repos = keys(meta['repos']).filter((key) => !claimed.has(key))
    for (const key of repos) claimed.add(key)
    names.add(name)
    metarepos.push({ name, repos, folded: meta['folded'] === true })
  }
  const order: string[] = []
  for (const item of Array.isArray(record['order']) ? record['order'] : []) {
    if (typeof item !== 'string' || order.includes(item)) continue
    if (isMetaKey(item) ? names.has(metaName(item)) : KEY.test(item) && !claimed.has(item)) order.push(item)
  }
  const hidden = keys(record['hidden'])
  const months = Number(record['idleMonths'])
  const idleMonths = Number.isInteger(months) && months >= 0 && months <= 120 ? months : DEFAULT_LAYOUT.idleMonths
  return {
    order: order.filter((key) => !hidden.includes(key)),
    hidden,
    metarepos,
    idleMonths,
    // Absent, the default patterns; an empty list is a choice, and kept.
    maskedBranches: Array.isArray(record['maskedBranches']) ? stringList(record['maskedBranches'], PATTERN, 60) : [...DEFAULT_MASKED_BRANCHES],
    maskBotBranches: record['maskBotBranches'] !== false,
    branches: branchChoices(record['branches']),
  }
}

/** The metarepo a repository is in, if any. */
export function metarepoOf(layout: Layout, key: string): Metarepo | undefined {
  return layout.metarepos.find((meta) => meta.repos.includes(key))
}

/** Whether a repository is on the board (see the file header). */
export function isOnBoard(state: RepoState, layout: Layout, now: number): boolean {
  const key = state.repo.key
  if (layout.hidden.includes(key)) return false
  if (layout.order.includes(key) || metarepoOf(layout, key) !== undefined) return true
  if (state.repo.archived) return false
  if (layout.idleMonths === 0) return true
  const at = Date.parse(state.activity || state.repo.pushedAt)
  return Number.isFinite(at) && now - at <= layout.idleMonths * MONTH
}

const byActivity = (a: RepoState, b: RepoState): number => (a.activity < b.activity ? 1 : a.activity > b.activity ? -1 : a.repo.key.localeCompare(b.repo.key))

/**
 * The board's top-level entries in order: the placed ones as placed, then the
 * unplaced repositories on the board, newest first, then any metarepo the
 * order does not name. A metarepo's members are its own, in its own order.
 */
export function boardEntries(repos: RepoState[], layout: Layout, now: number): Entry[] {
  const present = new Map(repos.map((state) => [state.repo.key, state]))
  const out: Entry[] = []
  const placed = new Set<string>()
  const metas = new Set(layout.metarepos.map((meta) => meta.name))
  for (const key of layout.order) {
    if (isMetaKey(key)) {
      if (metas.has(metaName(key))) {
        out.push({ kind: 'meta', name: metaName(key) })
        placed.add(key)
      }
      continue
    }
    const state = present.get(key)
    if (state === undefined || !isOnBoard(state, layout, now) || metarepoOf(layout, key) !== undefined) continue
    out.push({ kind: 'repo', key })
    placed.add(key)
  }
  const unplaced = repos.filter((state) => !placed.has(state.repo.key) && metarepoOf(layout, state.repo.key) === undefined && isOnBoard(state, layout, now)).sort(byActivity)
  for (const state of unplaced) out.push({ kind: 'repo', key: state.repo.key })
  for (const meta of layout.metarepos) if (!placed.has(metaKey(meta.name))) out.push({ kind: 'meta', name: meta.name })
  return out
}

/** A metarepo's members that are present and not hidden, in its own order. */
export function members(meta: Metarepo, repos: RepoState[], layout: Layout): RepoState[] {
  const present = new Map(repos.map((state) => [state.repo.key, state]))
  return meta.repos.map((key) => present.get(key)).filter((state): state is RepoState => state !== undefined && !layout.hidden.includes(state.repo.key))
}

// ---- operations: each returns a new, normalised layout ----------------------

/** Freeze the order the board shows now, so a hand move does not shuffle what was never moved. */
function frozen(layout: Layout, shown: Entry[]): string[] {
  const keys = shown.map(entryKey)
  return [...keys, ...layout.order.filter((key) => !keys.includes(key))]
}

/** Take a repository out of every metarepo it is in. */
function release(metarepos: Metarepo[], key: string): Metarepo[] {
  return metarepos.map((meta) => ({ ...meta, repos: meta.repos.filter((each) => each !== key) }))
}

/**
 * Move an entry before or after another, at the top level or inside a
 * metarepo. Moving a repository next to a top-level entry takes it out of its
 * metarepo; moving it next to a member puts it in that member's metarepo.
 */
export function move(layout: Layout, shown: Entry[], moving: string, target: string, where: 'before' | 'after'): Layout {
  if (moving === target) return layout
  const host = isMetaKey(target) ? undefined : metarepoOf(layout, target)
  if (host !== undefined) {
    if (isMetaKey(moving)) return layout
    const metarepos = release(layout.metarepos, moving).map((meta) => {
      if (meta.name !== host.name) return meta
      const repos = meta.repos.filter((key) => key !== moving)
      const at = repos.indexOf(target) + (where === 'after' ? 1 : 0)
      repos.splice(at, 0, moving)
      return { ...meta, repos }
    })
    return normalizeLayout({ ...layout, metarepos, order: layout.order.filter((key) => key !== moving), hidden: layout.hidden.filter((key) => key !== moving) })
  }
  const order = frozen(layout, shown).filter((key) => key !== moving)
  const at = order.indexOf(target)
  order.splice(at < 0 ? order.length : at + (where === 'after' ? 1 : 0), 0, moving)
  return normalizeLayout({ ...layout, order, metarepos: isMetaKey(moving) ? layout.metarepos : release(layout.metarepos, moving), hidden: layout.hidden.filter((key) => key !== moving) })
}

/** One step earlier or later in its container, for the keyboard (`K` and `J` with Shift). */
export function nudge(layout: Layout, shown: Entry[], key: string, delta: -1 | 1): Layout {
  const host = isMetaKey(key) ? undefined : metarepoOf(layout, key)
  const siblings = host !== undefined ? host.repos : shown.map(entryKey)
  const at = siblings.indexOf(key)
  const neighbour = siblings[at + delta]
  if (at < 0 || neighbour === undefined) return layout
  return move(layout, shown, key, neighbour, delta > 0 ? 'after' : 'before')
}

/** A name not already taken: `HiCverse`, else `HiCverse 2`, `HiCverse 3`… */
export function freeName(layout: Layout, wanted: string): string {
  const base = cleanName(wanted) || 'metarepo'
  const taken = new Set(layout.metarepos.map((meta) => meta.name))
  if (!taken.has(base)) return base
  for (let n = 2; ; n += 1) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

/**
 * Drop one repository on another: they become a metarepo, standing where the
 * target stood — or, if the target is already in one, the dropped repository
 * joins it. Returns the layout and the metarepo's name.
 */
export function group(layout: Layout, shown: Entry[], dropped: string, target: string): { layout: Layout; name: string } {
  if (dropped === target || isMetaKey(dropped)) return { layout, name: '' }
  if (isMetaKey(target)) return { layout: join(layout, dropped, metaName(target)), name: metaName(target) }
  const host = metarepoOf(layout, target)
  if (host !== undefined) return { layout: join(layout, dropped, host.name), name: host.name }
  const name = freeName(layout, `${target.split('/')[1]} + ${dropped.split('/')[1]}`)
  const order = frozen(layout, shown).map((key) => (key === target ? metaKey(name) : key)).filter((key) => key !== dropped)
  const metarepos = [...release(layout.metarepos, dropped), { name, repos: [target, dropped], folded: false }]
  return { layout: normalizeLayout({ ...layout, order, metarepos, hidden: layout.hidden.filter((key) => key !== dropped) }), name }
}

/** Put a repository in a metarepo, last. */
export function join(layout: Layout, key: string, name: string): Layout {
  const metarepos = release(layout.metarepos, key).map((meta) => (meta.name === name ? { ...meta, repos: [...meta.repos, key] } : meta))
  return normalizeLayout({ ...layout, metarepos, order: layout.order.filter((each) => each !== key), hidden: layout.hidden.filter((each) => each !== key) })
}

/** Take a repository out of its metarepo, to stand right after the frame. */
export function leave(layout: Layout, shown: Entry[], key: string): Layout {
  const host = metarepoOf(layout, key)
  if (host === undefined) return layout
  const order = frozen(layout, shown)
  const at = order.indexOf(metaKey(host.name))
  order.splice(at < 0 ? order.length : at + 1, 0, key)
  return normalizeLayout({ ...layout, order, metarepos: release(layout.metarepos, key) })
}

export function rename(layout: Layout, from: string, to: string): Layout {
  const name = cleanName(to)
  if (name === '' || name === from || layout.metarepos.some((meta) => meta.name === name)) return layout
  return normalizeLayout({
    ...layout,
    metarepos: layout.metarepos.map((meta) => (meta.name === from ? { ...meta, name } : meta)),
    order: layout.order.map((key) => (key === metaKey(from) ? metaKey(name) : key)),
  })
}

/** Dissolve a metarepo: its repositories stand where the frame stood, in its order. */
export function dissolve(layout: Layout, shown: Entry[], name: string): Layout {
  const meta = layout.metarepos.find((each) => each.name === name)
  if (meta === undefined) return layout
  const order = frozen(layout, shown).flatMap((key) => (key === metaKey(name) ? meta.repos : [key]))
  return normalizeLayout({ ...layout, order, metarepos: layout.metarepos.filter((each) => each.name !== name) })
}

export function fold(layout: Layout, name: string, folded: boolean): Layout {
  return normalizeLayout({ ...layout, metarepos: layout.metarepos.map((meta) => (meta.name === name ? { ...meta, folded } : meta)) })
}

/** Take repositories off the board: hidden whatever their activity, until put back. Still tracked. */
export function hide(layout: Layout, keys: string[]): Layout {
  const set = new Set(keys)
  return normalizeLayout({ ...layout, hidden: [...layout.hidden.filter((key) => !set.has(key)), ...keys], order: layout.order.filter((key) => !set.has(key)) })
}

/**
 * Put repositories back on the board. One the default rule puts there goes
 * back to its own place, by activity; one it leaves off (idle, archived) is
 * placed, after the ones placed by hand.
 */
export function show(layout: Layout, repos: RepoState[], keys: string[], now: number): Layout {
  const set = new Set(keys)
  const unhidden: Layout = { ...layout, hidden: layout.hidden.filter((key) => !set.has(key)) }
  const byKey = new Map(repos.map((state) => [state.repo.key, state]))
  const placed = keys.filter((key) => {
    const state = byKey.get(key)
    return state !== undefined && !isOnBoard(state, unhidden, now)
  })
  return normalizeLayout({ ...unhidden, order: [...unhidden.order.filter((key) => !placed.includes(key)), ...placed] })
}
