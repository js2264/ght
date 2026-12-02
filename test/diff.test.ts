import { describe, expect, it } from 'vitest'
import { ignoringWhitespace, imageType, languageOf, lineDiff, makePatch, pairs, parsePatch, wordDiff } from '../src/diff'

const rows = (patch: string): string[] => parsePatch(patch).flatMap((hunk) => hunk.lines.map((line) => `${line.kind[0]} ${line.old ?? '-'} ${line.new ?? '-'} ${line.text}`))

describe('a diff, read', () => {
  it('reads hunks into lines with their numbers on each side, skipping what comes before the first @@', () => {
    const patch = ['diff --git a/plot.py b/plot.py', 'index 1..2 100644', '--- a/plot.py', '+++ b/plot.py', '@@ -3,4 +3,5 @@ def plot(data):', '     axes = figure()', '-    legend = True', '+    legend = "outside"', '+    title = None', '     return axes', '', '@@ -20 +21,0 @@', '-# done', ''].join('\n')
    const hunks = parsePatch(patch)
    expect(hunks.map((hunk) => [hunk.oldStart, hunk.oldLines, hunk.newStart, hunk.newLines, hunk.section])).toEqual([
      [3, 4, 3, 5, 'def plot(data):'],
      [20, 1, 21, 0, ''],
    ])
    expect(rows(patch)).toEqual(['c 3 3     axes = figure()', 'd 4 -     legend = True', 'a - 4     legend = "outside"', 'a - 5     title = None', 'c 5 6     return axes', 'c 6 7 ', 'd 20 - # done'])
  })

  it('says which side lacks a newline at the end', () => {
    const [hunk] = parsePatch('@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a\n')
    expect(hunk?.noNewline).toEqual({ old: true, new: false })
  })

  it('pairs a run taken out with the run put in, one to one, the rest alone', () => {
    const [hunk] = parsePatch('@@ -1,4 +1,3 @@\n x\n-y\n-z\n+Y\n w\n')
    if (hunk === undefined) throw new Error('no hunk')
    expect(pairs(hunk).map((pair) => `${pair.del?.text ?? '·'}|${pair.add?.text ?? '·'}`)).toEqual(['x|x', 'y|Y', 'z|·', 'w|w'])
  })

  it('sets whitespace aside on request: a line changed only in its spaces reads as unchanged', () => {
    const lines = ignoringWhitespace(parsePatch('@@ -1,3 +1,3 @@\n-  a = 1\n-b\n+a = 1\n+c\n x\n'))[0]?.lines ?? []
    expect(lines.map((line) => `${line.kind} ${line.old ?? '-'} ${line.new ?? '-'} ${line.text}`)).toEqual(['context 1 1 a = 1', 'del 2 - b', 'add - 2 c', 'context 3 3 x'])
  })

  it('finds the words that changed within a pair of lines', () => {
    expect(wordDiff('const legend = true', 'const legend = false')).toEqual({ before: [[15, 19]], after: [[15, 20]] })
    expect(wordDiff('same', 'same')).toEqual({ before: [], after: [] })
    expect(wordDiff('', 'new line')).toEqual({ before: [], after: [[0, 8]] })
  })
})

describe('a diff, made', () => {
  it('finds the shortest edit between two lists of lines', () => {
    const script = lineDiff(['a', 'b', 'c', 'd'], ['a', 'c', 'd', 'e'])
    expect(script.map((step) => `${step.kind[0]}${step.text}`)).toEqual(['ca', 'db', 'cc', 'cd', 'ae'])
    expect(lineDiff([], ['x'])).toEqual([{ kind: 'add', text: 'x' }])
    expect(lineDiff(['x'], [])).toEqual([{ kind: 'del', text: 'x' }])
  })

  it('writes a patch git would, that reads back into the same change', () => {
    const before = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n'
    const after = 'one\ntwo\nTHREE\nfour\nfive\nsix\nseven\neight\nnine\nten\neleven\n'
    const made = makePatch(before, after, 2)
    expect(made).toMatchObject({ additions: 2, deletions: 1 })
    expect(made.patch).toBe(['@@ -1,5 +1,5 @@', ' one', ' two', '-three', '+THREE', ' four', ' five', '@@ -9,2 +9,3 @@', ' nine', ' ten', '+eleven', ''].join('\n'))
    // Read back, every line of the new file is where the new side says.
    const lines = after.split('\n')
    for (const hunk of parsePatch(made.patch)) for (const line of hunk.lines) if (line.new !== null) expect(lines[line.new - 1]).toBe(line.text)
    expect(makePatch('', 'a\nb\n').patch).toBe('@@ -0,0 +1,2 @@\n+a\n+b\n')
    expect(makePatch('same\n', 'same\n')).toEqual({ patch: '', additions: 0, deletions: 0 })
  })

  it('knows the languages and the images by their names', () => {
    expect(languageOf('src/engine/sync.ts')).toBe('typescript')
    expect(languageOf('R/plot.R')).toBe('r')
    expect(languageOf('Dockerfile')).toBe('dockerfile')
    expect(languageOf('LICENSE')).toBeNull()
    expect(imageType('docs/logo.SVG')).toBe('image/svg+xml')
    expect(imageType('src/a.ts')).toBeNull()
  })
})
