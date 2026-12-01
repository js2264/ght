import { describe, expect, it } from 'vitest'
import { layoutGraph } from '../src/graph'
import type { GraphCommit } from '../src/model'

const commit = (sha: string, ...parents: string[]): GraphCommit => ({ sha, parents, subject: sha, author: 'A', date: '2026-12-01T00:00:00Z', refs: [] })
const lanes = (commits: GraphCommit[]): number[] => layoutGraph(commits).rows.map((row) => row.lane)
const lines = (commits: GraphCommit[]): string[] => layoutGraph(commits).rows.map((row) => row.segments.map((s) => `${s.from}>${s.to}`).join(' '))

describe('the history graph’s layout', () => {
  it('draws a straight history in one lane', () => {
    const history = [commit('c', 'b'), commit('b', 'a'), commit('a')]
    expect(lanes(history)).toEqual([0, 0, 0])
    expect(lines(history)).toEqual(['0>0', '0>0', ''])
    expect(layoutGraph(history).width).toBe(1)
  })

  it('opens a lane for a merged branch and closes it where the branch began', () => {
    const history = [commit('m', 'c2', 'b1'), commit('c2', 'c1'), commit('b1', 'c1'), commit('c1')]
    expect(lanes(history)).toEqual([0, 0, 1, 0])
    expect(lines(history)).toEqual(['0>0 0>1', '0>0 1>1', '0>0 1>0', ''])
    const { rows, width } = layoutGraph(history)
    expect(width).toBe(2)
    expect(rows[0]!.segments.find((s) => s.to === 1)!.color).toBe(rows[2]!.color)
    expect(rows[0]!.color).not.toBe(rows[2]!.color)
  })

  it('joins two branch heads where they share a parent', () => {
    const history = [commit('x', 'z'), commit('y', 'z'), commit('z')]
    expect(lanes(history)).toEqual([0, 1, 0])
    expect(lines(history)).toEqual(['0>0', '0>0 1>0', ''])
  })

  it('takes an octopus merge’s parents into lanes of their own', () => {
    const history = [commit('m', 'a', 'b', 'c'), commit('a', 'o'), commit('b', 'o'), commit('c', 'o'), commit('o')]
    expect(lanes(history)).toEqual([0, 0, 1, 2, 0])
    expect(lines(history)[0]).toBe('0>0 0>1 0>2')
    expect(layoutGraph(history).width).toBe(3)
  })

  it('merges into the lane already waiting for the parent, and frees lanes behind it', () => {
    // A merge of main into a feature branch, then the feature merged back.
    const history = [commit('m2', 'm1', 'f2'), commit('f2', 'f1', 'm1'), commit('f1', 'm0'), commit('m1', 'm0'), commit('m0')]
    const { rows, width } = layoutGraph(history)
    expect(rows.map((row) => row.lane)).toEqual([0, 1, 1, 0, 0])
    expect(rows[1]!.segments.map((s) => `${s.from}>${s.to}`)).toEqual(['0>0', '1>1', '1>0'])
    expect(width).toBe(2)
  })

  it('carries the lines of a history cut short down past its last row', () => {
    const { rows } = layoutGraph([commit('b', 'a'), commit('x', 'w')])
    expect(rows[1]!.segments.map((s) => `${s.from}>${s.to}`)).toEqual(['0>0', '1>1'])
  })
})
