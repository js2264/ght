/**
 * Diffs, read and made (SPECS §6.7): pure functions the full-window Tree's
 * diff browser draws with, and the demo makes its changes with.
 *
 * - A unified diff's hunks, read into lines with their numbers on each side.
 * - Within a run of lines taken out and put in, the lines paired one to one,
 *   as a reader compares them, and in each pair the words that changed.
 * - Whitespace set aside on request: a pair that differs only in it reads as
 *   unchanged.
 * - A line diff of two texts (Myers' O(ND)), for a patch made from two
 *   versions of a file.
 */

export interface DiffLine {
  kind: 'context' | 'add' | 'del'
  text: string
  /** Its number in the file before, and after; `null` on the side it is not in. */
  old: number | null
  new: number | null
}

export interface Hunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  /** What git names after the `@@`: the function or heading the hunk is in. */
  section: string
  lines: DiffLine[]
  /** `\ No newline at end of file` was said of the old side, or of the new. */
  noNewline: { old: boolean; new: boolean }
}

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

/** A unified diff's hunks — from its first `@@`; the lines before it (`diff --git`, `---`, `+++`) are skipped. */
export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = []
  let hunk: Hunk | null = null
  let old = 0
  let now = 0
  let last: 'context' | 'add' | 'del' | null = null
  for (const raw of patch.split('\n')) {
    const header = HEADER.exec(raw)
    if (header !== null) {
      old = Number(header[1])
      now = Number(header[3])
      hunk = { oldStart: old, oldLines: header[2] === undefined ? 1 : Number(header[2]), newStart: now, newLines: header[4] === undefined ? 1 : Number(header[4]), section: header[5] ?? '', lines: [], noNewline: { old: false, new: false } }
      hunks.push(hunk)
      last = null
      continue
    }
    if (hunk === null) continue
    const sign = raw[0]
    const text = raw.slice(1)
    if (sign === '\\') {
      // Said of the line before it: which side that line was on.
      if (last === 'del') hunk.noNewline.old = true
      else if (last === 'add') hunk.noNewline.new = true
      else if (last === 'context') hunk.noNewline = { old: true, new: true }
      continue
    }
    if (sign === '+') {
      hunk.lines.push({ kind: 'add', text, old: null, new: now })
      now += 1
      last = 'add'
    } else if (sign === '-') {
      hunk.lines.push({ kind: 'del', text, old, new: null })
      old += 1
      last = 'del'
    } else if (sign === ' ' || (raw === '' && hunk.lines.length < hunk.oldLines + hunk.newLines)) {
      // A blank context line may come without its space, where an editor trimmed it.
      hunk.lines.push({ kind: 'context', text, old, new: now })
      old += 1
      now += 1
      last = 'context'
    }
  }
  // A patch ends with a newline: the empty line after it is not a line of the hunk.
  for (const each of hunks) {
    const tail = each.lines[each.lines.length - 1]
    if (tail !== undefined && tail.kind === 'context' && tail.text === '' && countOld(each) > each.oldLines) each.lines.pop()
  }
  return hunks
}

const countOld = (hunk: Hunk): number => hunk.lines.filter((line) => line.kind !== 'add').length

/** One line taken out beside the one put in its place, either of them absent. */
export interface Pair {
  del: DiffLine | null
  add: DiffLine | null
}

/**
 * The rows of a hunk side by side: context on both sides; a run of lines
 * taken out and the run put in after it paired one to one, in order, the
 * longer run's rest alone on its side.
 */
export function pairs(hunk: Hunk): Pair[] {
  const rows: Pair[] = []
  let dels: DiffLine[] = []
  let adds: DiffLine[] = []
  const flush = (): void => {
    for (let index = 0; index < Math.max(dels.length, adds.length); index += 1) rows.push({ del: dels[index] ?? null, add: adds[index] ?? null })
    dels = []
    adds = []
  }
  for (const line of hunk.lines) {
    if (line.kind === 'context') {
      flush()
      rows.push({ del: line, add: line })
    } else if (line.kind === 'del') {
      // A deletion after additions starts a new run.
      if (adds.length > 0) flush()
      dels.push(line)
    } else adds.push(line)
  }
  flush()
  return rows
}

/**
 * The hunks with whitespace set aside: in each run of changes, a line taken
 * out and the line put in its place that differ only in spaces and tabs read
 * as one unchanged line, numbered on both sides; the changes around it keep
 * their order, deletions before additions.
 */
export function ignoringWhitespace(hunks: Hunk[]): Hunk[] {
  const squash = (text: string): string => text.replace(/\s+/g, '')
  return hunks.map((hunk) => {
    const lines: DiffLine[] = []
    let dels: DiffLine[] = []
    let adds: DiffLine[] = []
    const flush = (): void => {
      let takenOut: DiffLine[] = []
      let putIn: DiffLine[] = []
      for (let index = 0; index < Math.max(dels.length, adds.length); index += 1) {
        const del = dels[index]
        const add = adds[index]
        if (del !== undefined && add !== undefined && squash(del.text) === squash(add.text)) {
          lines.push(...takenOut, ...putIn, { kind: 'context', text: add.text, old: del.old, new: add.new })
          takenOut = []
          putIn = []
          continue
        }
        if (del !== undefined) takenOut.push(del)
        if (add !== undefined) putIn.push(add)
      }
      lines.push(...takenOut, ...putIn)
      dels = []
      adds = []
    }
    for (const line of hunk.lines) {
      if (line.kind === 'context') {
        flush()
        lines.push(line)
      } else if (line.kind === 'del') {
        if (adds.length > 0) flush()
        dels.push(line)
      } else adds.push(line)
    }
    flush()
    return { ...hunk, lines }
  })
}

/** The words of a line: runs of letters and digits, runs of spaces, and each other character alone. */
function words(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+|\s+|./gu) ?? []
}

/**
 * What changed within a pair of lines: the character ranges of each that the
 * other does not have, by an LCS of their words. Lines too long to compare
 * quickly are marked whole.
 */
export function wordDiff(before: string, after: string): { before: Array<[number, number]>; after: Array<[number, number]> } {
  const a = words(before)
  const b = words(after)
  if (a.length * b.length > 250_000) return { before: before === '' ? [] : [[0, before.length]], after: after === '' ? [] : [[0, after.length]] }
  // LCS table, from the end.
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    const row = table[i] as number[]
    const next = table[i + 1] as number[]
    for (let j = b.length - 1; j >= 0; j -= 1) row[j] = a[i] === b[j] ? (next[j + 1] as number) + 1 : Math.max(next[j] as number, row[j + 1] as number)
  }
  const kept = { a: new Array<boolean>(a.length).fill(false), b: new Array<boolean>(b.length).fill(false) }
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      kept.a[i] = true
      kept.b[j] = true
      i += 1
      j += 1
    } else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) i += 1
    else j += 1
  }
  const ranges = (tokens: string[], keep: boolean[]): Array<[number, number]> => {
    const out: Array<[number, number]> = []
    let at = 0
    for (const [index, token] of tokens.entries()) {
      const end = at + token.length
      if (!keep[index]) {
        const last = out[out.length - 1]
        if (last !== undefined && last[1] === at) last[1] = end
        else out.push([at, end])
      }
      at = end
    }
    return out
  }
  return { before: ranges(a, kept.a), after: ranges(b, kept.b) }
}

/** An edit script of two lists of lines (Myers' O(ND) diff): what is kept, taken out and put in, in order. */
export function lineDiff(a: string[], b: string[]): Array<{ kind: 'context' | 'add' | 'del'; text: string }> {
  const max = a.length + b.length
  const offset = max + 1
  const trace: number[][] = []
  let v = new Array<number>(2 * max + 3).fill(0)
  outer: for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v[offset + k - 1] as number) < (v[offset + k + 1] as number)) ? (v[offset + k + 1] as number) : (v[offset + k - 1] as number) + 1
      let y = x - k
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v[offset + k] = x
      if (x >= a.length && y >= b.length) break outer
    }
  }
  // Walked back from the end through the traces.
  const script: Array<{ kind: 'context' | 'add' | 'del'; text: string }> = []
  let x = a.length
  let y = b.length
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    v = trace[d] as number[]
    const k = x - y
    const down = k === -d || (k !== d && (v[offset + k - 1] as number) < (v[offset + k + 1] as number))
    const previous = down ? k + 1 : k - 1
    const px = v[offset + previous] as number
    const py = px - previous
    while (x > px && y > py) {
      script.push({ kind: 'context', text: a[x - 1] as string })
      x -= 1
      y -= 1
    }
    if (d === 0) break
    if (down) script.push({ kind: 'add', text: b[y - 1] as string })
    else script.push({ kind: 'del', text: a[x - 1] as string })
    x = px
    y = py
  }
  return script.reverse()
}

/** A unified diff of two texts, three lines of context about each change, as git writes one (hunks only). */
export function makePatch(before: string, after: string, context = 3): { patch: string; additions: number; deletions: number } {
  const a = before === '' ? [] : before.replace(/\n$/, '').split('\n')
  const b = after === '' ? [] : after.replace(/\n$/, '').split('\n')
  const script = lineDiff(a, b)
  const changed = script.map((step) => step.kind !== 'context')
  const out: string[] = []
  let additions = 0
  let deletions = 0
  let index = 0
  let old = 1
  let now = 1
  while (index < script.length) {
    if (!changed[index]) {
      index += 1
      old += 1
      now += 1
      continue
    }
    // A hunk: the change, the context before it, and every change within twice the context after it.
    const start = Math.max(0, index - context)
    let end = index
    let quiet = 0
    for (let at = index; at < script.length; at += 1) {
      if (changed[at]) {
        end = at
        quiet = 0
      } else if ((quiet += 1) > context * 2) break
    }
    end = Math.min(script.length - 1, end + context)
    const lead = index - start
    let oldStart = old - lead
    let newStart = now - lead
    const body: string[] = []
    let oldLines = 0
    let newLines = 0
    for (let at = start; at <= end; at += 1) {
      const step = script[at] as { kind: 'context' | 'add' | 'del'; text: string }
      if (step.kind === 'context') {
        body.push(` ${step.text}`)
        oldLines += 1
        newLines += 1
      } else if (step.kind === 'del') {
        body.push(`-${step.text}`)
        oldLines += 1
        deletions += 1
      } else {
        body.push(`+${step.text}`)
        newLines += 1
        additions += 1
      }
    }
    if (oldLines === 0) oldStart -= 1
    if (newLines === 0) newStart -= 1
    out.push(`@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`, ...body)
    // On past the hunk: the old and new line counts move with what it held.
    for (let at = index; at <= end; at += 1) {
      const step = script[at] as { kind: 'context' | 'add' | 'del' }
      if (step.kind !== 'add') old += 1
      if (step.kind !== 'del') now += 1
    }
    index = end + 1
  }
  return { patch: out.length === 0 ? '' : `${out.join('\n')}\n`, additions, deletions }
}

/** The language highlight.js reads a file in, by its name; `null` for one it does not. */
export function languageOf(path: string): string | null {
  const name = path.split('/').pop()?.toLowerCase() ?? ''
  if (name === 'dockerfile' || name.endsWith('.dockerfile')) return 'dockerfile'
  if (name === 'makefile' || name.endsWith('.mk')) return 'makefile'
  if (name === 'description' || name === 'namespace') return 'yaml'
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
  const languages: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    py: 'python', pyi: 'python', r: 'r', rd: 'plaintext', rmd: 'markdown', qmd: 'markdown',
    json: 'json', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', cfg: 'ini',
    md: 'markdown', markdown: 'markdown', css: 'css', scss: 'css', html: 'xml', xml: 'xml', svg: 'xml',
    sh: 'bash', bash: 'bash', zsh: 'bash', rs: 'rust', go: 'go', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp',
    java: 'java', sql: 'sql', diff: 'diff', patch: 'diff',
  }
  return languages[extension] ?? null
}

const IMAGES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon' }

/** An image's media type by its name, or `null`: an image is shown before and after rather than diffed. */
export function imageType(path: string): string | null {
  const name = path.toLowerCase()
  return IMAGES[name.slice(name.lastIndexOf('.') + 1)] ?? null
}
