import { describe, expect, it } from 'vitest'
// @ts-expect-error — a plain ES module script, shared with the deploy, with no types of its own
import { KEEP_RECENT, isPublishableTag, nextManifest, parseManifest, tagAliases, withPull, withoutPull, droppedCommits } from '../scripts/versions-manifest.mjs'
import { parseVersions, splitBase, versionLabel, versionPath, pullPath } from '../src/versions'

type Build = { commit: string; version: string; date: string; subject: string; tag: string }

const build = (n: number, extra: Partial<Build> = {}): Build => ({
  commit: n.toString(16).padStart(7, '0'),
  version: '0.1.0',
  date: `2026-01-01T00:00:${String(n % 60).padStart(2, '0')}Z`.replace('00:00:', `${String(Math.floor(n / 60)).padStart(2, '0')}:00:`),
  subject: `push ${n}`,
  tag: '',
  ...extra,
})

function publish(builds: Build[]): { latest: string; versions: Build[]; pulls: Array<{ number: number; commit: string }> } {
  let manifest = parseManifest('')
  for (const each of builds) manifest = nextManifest(manifest, each)
  return manifest
}

describe('what the site keeps', () => {
  it('keeps the last twenty pushes', () => {
    const manifest = publish(Array.from({ length: 30 }, (_, i) => build(i + 1)))
    expect(manifest.versions).toHaveLength(KEEP_RECENT + 1) // + the oldest of 0.1.0, kept for ever
    expect(manifest.latest).toBe(build(30).commit)
  })

  it('keeps every tagged build, and the oldest build of every version, for ever', () => {
    const builds = [build(1, { version: '0.1.0', tag: 'v0.1.0' }), ...Array.from({ length: 25 }, (_, i) => build(i + 2, { version: '0.2.0' })), ...Array.from({ length: 25 }, (_, i) => build(i + 30, { version: '0.3.0' }))]
    const manifest = publish(builds)
    const kept = new Set(manifest.versions.map((entry) => entry.commit))
    expect(kept.has(build(1).commit)).toBe(true) // the release
    expect(kept.has(build(2).commit)).toBe(true) // the first 0.2.0, which `npm version` tagged
    expect(kept.has(build(26).commit)).toBe(false) // a later 0.2.0, out of the window
    expect(tagAliases(manifest)).toEqual([{ tag: 'v0.1.0', commit: build(1).commit }])
  })

  it('says which builds fell out', () => {
    const before = publish(Array.from({ length: 20 }, (_, i) => build(i + 1, { version: `0.0.${i}` })))
    const after = nextManifest(before, build(21, { version: '0.0.0' }))
    expect(droppedCommits(before, after)).toEqual([])
  })

  it('refuses a tag that could not name a directory, or that looks like a commit', () => {
    expect(isPublishableTag('v0.2.0')).toBe(true)
    expect(isPublishableTag('release/1.0')).toBe(false)
    expect(isPublishableTag('abc1234')).toBe(false)
  })

  it('replaces a pull request’s preview on every push, and drops it when it closes', () => {
    let manifest = publish([build(1)])
    manifest = withPull(manifest, { number: 3, commit: 'aaaaaaa', title: 'one', branch: 'b', date: 'd' })
    manifest = withPull(manifest, { number: 3, commit: 'bbbbbbb', title: 'one', branch: 'b', date: 'd' })
    manifest = withPull(manifest, { number: 5, commit: 'ccccccc', title: 'two', branch: 'c', date: 'd' })
    expect(manifest.pulls.map((row: { number: number; commit: string }) => `${row.number}:${row.commit}`)).toEqual(['5:ccccccc', '3:bbbbbbb'])
    expect(withoutPull(manifest, 3).pulls).toHaveLength(1)
    expect(() => withPull(manifest, { number: -1, commit: 'x' })).toThrow()
  })

  it('reads junk as an empty manifest', () => {
    expect(parseManifest('not json')).toEqual({ latest: '', versions: [], pulls: [] })
    expect(parseManifest('{"versions": [{"commit": "nope"}]}').versions).toEqual([])
  })
})

describe('the version picker’s side', () => {
  it('finds the site and the pin in a base', () => {
    expect(splitBase('/ght/')).toEqual({ site: '/ght/', commit: null, pull: null })
    expect(splitBase('/ght/v/8a6ff40/')).toEqual({ site: '/ght/', commit: '8a6ff40', pull: null })
    expect(splitBase('/ght/pr/12/')).toEqual({ site: '/ght/', commit: null, pull: 12 })
    expect(versionPath('/ght/', 'v0.2.0')).toBe('/ght/v/v0.2.0/')
    expect(pullPath('/ght/', 12)).toBe('/ght/pr/12/')
  })

  it('reads a manifest, dropping what is not a row', () => {
    const versions = parseVersions({
      latest: 'aaaaaaa',
      versions: [{ commit: 'aaaaaaa', version: '0.1.0', date: '2026-12-01', subject: 's', tag: 'v0.1.0' }, { commit: 'nope' }, { commit: 'aaaaaaa' }],
      pulls: [{ number: 2, commit: 'bbbbbbb', title: 't' }, { number: 0, commit: 'ccccccc' }],
    })
    expect(versions?.entries).toHaveLength(1)
    expect(versions?.pulls.map((pull) => pull.number)).toEqual([2])
    expect(versionLabel(versions!.entries[0]!, true)).toBe('0.1.0 · aaaaaaa · 2026-12-01 — release v0.1.0, latest')
    expect(parseVersions({ latest: 'x', versions: [] })).toBeNull()
  })
})
