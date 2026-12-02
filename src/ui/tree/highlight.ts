/**
 * Code coloured in the diff browser (SPECS §6.7), by highlight.js, with
 * chromokit's `--cx-hl-*` tokens (src/ui/styles.css). Loaded the first time a
 * diff is drawn, as a chunk of its own with the languages these repositories
 * are written in (./languages.ts); the diff is drawn plain until it has come.
 */

import type { HLJSApi } from 'highlight.js'

let loading: Promise<HLJSApi> | null = null
let ready: HLJSApi | null = null

/** highlight.js, once loaded: `null` until then. */
export function highlighterNow(): HLJSApi | null {
  return ready
}

/** Load highlight.js and its languages, once: one chunk (./languages.ts). */
export function loadHighlighter(): Promise<HLJSApi> {
  loading ??= import('./languages').then((module) => {
    ready = module.default
    return ready
  })
  return loading
}

/**
 * A block of lines coloured: one string of HTML per line, every span the
 * colouring opened closed at the line's end and opened again on the next, so
 * each line stands alone in its row. `null` where nothing colours it.
 */
export function highlightLines(lines: string[], language: string | null): string[] | null {
  const hljs = ready
  if (hljs === null || language === null || lines.length === 0 || hljs.getLanguage(language) === undefined) return null
  // Past this, colouring costs more than it gives.
  if (lines.length > 6000 || lines.some((line) => line.length > 2000)) return null
  const html = hljs.highlight(lines.join('\n'), { language, ignoreIllegals: true }).value
  const out: string[] = []
  const open: string[] = []
  let line = ''
  for (const match of html.matchAll(/(<span[^>]*>)|(<\/span>)|(\n)|([^<\n]+)/g)) {
    if (match[1] !== undefined) {
      open.push(match[1])
      line += match[1]
    } else if (match[2] !== undefined) {
      open.pop()
      line += '</span>'
    } else if (match[3] !== undefined) {
      out.push(line + '</span>'.repeat(open.length))
      line = open.join('')
    } else line += match[4] ?? ''
  }
  out.push(line + '</span>'.repeat(open.length))
  return out.length === lines.length ? out : null
}
