/**
 * Where each commit of a history graph stands, and the lines between them
 * (SPECS §6.2): the layout of the Tree column, as pure functions over the
 * commits `git log --date-order` gives (src/model.ts `GraphCommit`), newest
 * first and every commit after all of its children.
 *
 * The drawing is a column of rows, one per commit, and **lanes** across them:
 * a commit is a dot in its lane, and a lane carries a line down to the next
 * commit expected in it. The rules are git's own graph's, simplified:
 *
 * - A commit takes the lane that was waiting for it, the leftmost if several
 *   were; one that nobody waited for (a branch's newest commit) takes the
 *   first free lane.
 * - Its first parent continues in its lane. Each further parent (a merge)
 *   is joined to the lane already waiting for it, or starts a new one.
 * - Two lanes waiting for the same commit join at once, into the leftmost:
 *   a lane is freed as soon as it has nothing of its own to carry, so the
 *   graph stays as narrow as the history allows.
 *
 * A lane keeps its colour for as long as it carries one line of descent; a
 * colour is one of chromokit's plot series, by number (`--cx-series-<n>`).
 */

import type { GraphCommit } from './model'

/** A line from one lane on a row to a lane on the next row. */
export interface Segment {
  from: number
  to: number
  /** The series the line is drawn in. */
  color: number
}

export interface GraphRow {
  commit: GraphCommit
  lane: number
  color: number
  /** The lines leaving this row for the next one, the commit's own among them. */
  segments: Segment[]
}

export interface GraphLayout {
  rows: GraphRow[]
  /** How many lanes the widest row needs. */
  width: number
}

/** How many colours the drawing cycles through: chromokit's plot series. */
export const SERIES = 8

export function layoutGraph(commits: GraphCommit[]): GraphLayout {
  /** What each lane waits for: the sha of the next commit down its line, or `null` for a free lane. */
  const lanes: Array<string | null> = []
  const colors: number[] = []
  let nextColor = 0
  let width = 0
  const rows: GraphRow[] = []

  const free = (): number => {
    const at = lanes.indexOf(null)
    if (at >= 0) return at
    lanes.push(null)
    colors.push(0)
    return lanes.length - 1
  }
  const fresh = (): number => {
    const color = nextColor
    nextColor = (nextColor + 1) % SERIES
    return color
  }

  for (const commit of commits) {
    let lane = lanes.indexOf(commit.sha)
    if (lane < 0) {
      lane = free()
      lanes[lane] = commit.sha
      colors[lane] = fresh()
    }
    const color = colors[lane] ?? 0

    // The parents take over: the first in this lane, the others in the lane
    // waiting for them or in new ones. Each new lane is remembered with where
    // its line starts — at this commit, not straight above.
    const starts = new Map<number, number>()
    const [first, ...others] = commit.parents
    lanes[lane] = first ?? null
    for (const parent of others) {
      if (lanes.includes(parent)) {
        starts.set(-1 - lanes.indexOf(parent), lane)
        continue
      }
      const at = free()
      lanes[at] = parent
      colors[at] = fresh()
      starts.set(at, lane)
    }

    // The lines to the next row: every lane still waiting goes straight down,
    // or into the leftmost lane waiting for the same commit; a lane started
    // by this commit leaves from the commit; a merge into a lane already
    // waiting is a line from the commit to that lane.
    const segments: Segment[] = []
    for (let j = 0; j < lanes.length; j += 1) {
      const sha = lanes[j]
      if (sha === null || sha === undefined) continue
      const to = lanes.indexOf(sha)
      const start = starts.get(j)
      if (start !== undefined) segments.push({ from: start, to: j, color: colors[j] ?? 0 })
      else segments.push({ from: j, to, color: colors[j] ?? 0 })
      if (to !== j) lanes[j] = null
    }
    for (const [key, from] of starts) {
      if (key >= 0) continue
      const to = -1 - key
      segments.push({ from, to, color: colors[to] ?? 0 })
    }
    width = Math.max(width, lane + 1, ...segments.map((segment) => Math.max(segment.from, segment.to) + 1))
    rows.push({ commit, lane, color, segments })
    // Trailing free lanes are given back, so a lane number stays small.
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop()
      colors.pop()
    }
  }
  return { rows, width }
}
