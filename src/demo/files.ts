/**
 * The files a made-up commit changed (SPECS §2.2, §6.7): for each, its text
 * before and after, and the patch between them, made by src/diff.ts — so
 * the diff browser reads a change whose every line is where the file says,
 * and the context it leaves out can be shown. The same commit makes the
 * same files every time, in the repository's own language: TypeScript,
 * Python or R, with Markdown beside them. A commit about the deck changes an
 * image too, so the before-and-after view is seen.
 */

import type { CommitFile, GraphCommit, RepoState } from '../model'
import { makePatch } from '../diff'
import { rng } from './data'

export interface DemoChange {
  file: CommitFile
  before: string
  after: string
  /** `null` for an image, which is shown before and after. */
  patch: string | null
  image: { before: string | null; after: string | null } | null
}

/** Two small pictures of a deck: four cells, then the same four reflowed. Made up. */
const DECK_BEFORE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAABwCAIAAADHdOglAAAC80lEQVR42u3dsWoUURSH8c2yb2ERyQYCEklpZWEgpLC3E3wDC8HK0kqw8A0Eu/QpQiAWVpbBIAQywRS+gWJrMbBNltnN7OyZcye/r072/mfvN2fPvcW9G3/+/hsBbRn7CkAgEAgEAoEAAoFAKIWJryAb0+k0T5iqqpr/YMNGInVW0egOAl1d3+R5pO2tzYFlntlzcnqWJ/PhwX6zQ8sKdHV9s7e7k+fBzi8uFzpUUObanqqqcmaexWvZRGd7qtFotLe701xdCsqc1p5Z5lqdub+w4xLtWeiQzGHv6rhQexqerazM9Wt9cnqWPHPdmd0uQvaBsBIEAoHQHyvtRD98dRST8tfnF1191O/nb2IyPzj+2NVHPX79Mibzj09f4ipQmD0djhVmT4djhdnTbqxxfnu6GjHSnq5GjLSn3Yh6IGiiQSAQCAQCCIQCBOpwZy9sxA539sJGbLGzFzziuMcZjR8r0qGuxop0qMVYkwzzWlZViCe+DumBQCAQCAQCCAQCISctl/Ffv32Pz/rs6ZNV/l3mdWRWgdBHBVrxxeoFmfVAIBAIBBAIA13Gr69tlHkdmVUgWMbLrAeCJhoEAgiE4S/je+kNZe6hAm1vbZ5fXKbVf+7Jy2Vlrk/QPTzYT565PnH89lHRSx00nvPc0+azxgvKnPmc6NGis8aX6oESvtMLT6ovKPPsGO+0mRtOqndXRpbMA78rAwEM/LYe3EON3BeGXpfxAIGwRu6wE13iKgxZBCrxxkJk+Qkr8cZCZBGo0Jv0kEKgEm8shFUYCAQCAZ0t4+fy4f2jmJRv3/00VUOrQGH2BI+FCIHiZ5RDeiAQCCAQCAQCgUBAS4Hid/bsJQ6tAkXOKHvSMjGv0AOBQCAQCAQQCATCwJfxJd7+BxUIQ6lAigFUIBAIBAKBoIlOs4zXnqtAUIHUCahAIBAIBAIBuZbxevD7UoFKvLEQkQz2xkIk6oFKvLEQiSrQrA7lyc2e8gQCLONBIBAIBAIIBAKhX/4DlVmBGJQEtIwAAAAASUVORK5CYII='
const DECK_AFTER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAABwCAIAAADHdOglAAADB0lEQVR42u3dP2tTYRTH8ZuQd+FQaQoFqXR06mChdHB3E3wHDoKTo5PQwXcguHV3KIU6ODkWi1Dwig6+A8XV4WIIJOb+TW7ucz7fOQmcH997cp47PGf06/efDGjKWAQgEAgEAoFAAIFAIBAIBALKmFT/6NdvPyIksre7I43qaUyq23N4sB8hsuub29LUpFHvLyxOXlmWHR7sr+4u0qgnUKi8SlOTRj2BAua1IjVpOIXBMR4EQjJM2nz57tPzodf//e3jrn7q56PnQ0/jzvuzzXWgBOzpsIoE7GlWxTiyPV3VkoY9zWoxA8EQDQKBQCAQQCAMQKAO37/1TvtaGrx/21rq1jLuMfc07EnJoQZVTLYh/ZjPrhkIIBAIBAKBQCAQsKFj/IePn1JK4eHRgzZfj5yGDoQ+OlDLRzYxIqehA4FAIBAIBEN00gfX9Y26kdPQgeAY7xhvBgKBQCCAQHCMH9g8GzmNkg60t7tzfXMb8MFaej+yNBYZVdmZGu120tW3a0uj9gwU6skrvZtdGrU70OzJixCZXRm10hhZ+w3HeBAIw6TGe6DpdBohkTzPaVGdSjNQEHVotBaBZvZcXF5FSOT05LiKQ05hlQQq7MnzPNqOvlnh/7PHxsLyITqgPdm/3ViFOkv/u20srHcKs6NPGk02FhYP38XlVdgdfcXMN9+EbCxs0oGAVn9hAIGwLlpd83v/2ZOh1//5zbuufur1q3tDT+PFyy+b60AJ2NNhFQnY06yKcWR7uqolDXua1WIGgiEaBAKBQCCAQBiAQB2+f+ud9rU0eP+2tdStZdxj7mnYk5JDDaqYbEP6MZ9dMxBAIBAIBAKBQCBgQ8d4GwuloQOhvw5k1YE0dCAQCAQCgWCIDnBwtbFwHWnoQHCMd4w3A4FAIBBAIDjGD2yetbFwCcU9t6cnx2F39BU3js9fFW1j4SKrLhqPeU90VnbXuI2FVWeg2WXbAXf0rbip3sbCqh1ovg9ldmUs9KEIaXSzsdC2HrQSKJRG1FmXQEC9IRogEAgEAiFV/gLqBIEY6tDclgAAAABJRU5ErkJggg=='

const VERBS = ['read', 'draw', 'bin', 'keep', 'find', 'sum', 'merge', 'split', 'order', 'load', 'parse', 'scale']
const NOUNS = ['Cells', 'Bins', 'Contacts', 'Track', 'Legend', 'Rung', 'Deck', 'Matrix', 'Scale', 'Window', 'Pairs', 'Model']
const NAMES = ['rows', 'cells', 'size', 'bins', 'limit', 'scale', 'span', 'width', 'total', 'start', 'end', 'step']
const TYPES = ['number', 'string', 'Cell[]', 'Track', 'Matrix', 'boolean']
const WORDS = ['The', 'deck', 'keeps', 'each', 'cell', 'where', 'it', 'was', 'drawn,', 'and', 'the', 'legend', 'follows', 'the', 'scale', 'of', 'the', 'map:', 'one', 'bin', 'a', 'pixel,', 'at', 'every', 'zoom.']

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'core'
}

/** A source file of the repository's language, made up from its words. */
function source(language: 'ts' | 'py' | 'r', area: string, random: () => number): string[] {
  const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)] as T
  const lines: string[] = []
  const functions = 4 + Math.floor(random() * 3)
  if (language === 'py') lines.push(`"""${area}: ${pick(VERBS)} the ${pick(NOUNS).toLowerCase()} of a map."""`, '', 'from __future__ import annotations', '', 'import numpy as np', '')
  else if (language === 'r') lines.push(`#' ${area}: ${pick(VERBS)} the ${pick(NOUNS).toLowerCase()} of a map`, "#' @keywords internal", '')
  else lines.push('/**', ` * ${area}: ${pick(VERBS)} the ${pick(NOUNS).toLowerCase()} of a map.`, ' */', '', `import type { Cell, Matrix, Track } from '../model'`, '')
  for (let index = 0; index < functions; index += 1) {
    const name = `${pick(VERBS)}${pick(NOUNS)}`
    const argument = pick(NAMES)
    const local = pick(NAMES)
    const limit = 2 + Math.floor(random() * 30)
    if (language === 'py') {
      const snake = name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
      lines.push('', `def ${snake}(${argument}: np.ndarray, size: int = ${limit}) -> np.ndarray:`, `    """${pick(VERBS)[0]?.toUpperCase()}${pick(VERBS).slice(1)} the ${pick(NOUNS).toLowerCase()}, ${limit} at a time."""`, `    ${local} = ${argument}.shape[0] // size`, `    if ${local} == 0:`, `        return ${argument}`, `    return ${argument}[: ${local} * size].reshape(${local}, size, -1).sum(axis=1)`)
    } else if (language === 'r') {
      lines.push('', `#' ${pick(VERBS)} the ${pick(NOUNS).toLowerCase()}`, "#' @export", `${name} <- function(x, ${argument} = ${limit}) {`, '    stopifnot(is(x, "HiCExperiment"))', `    ${local} <- seq_len(${argument})`, `    if (length(${local}) == 0) return(x)`, `    x[${local}]`, '}')
    } else {
      lines.push(`export function ${name}(${argument}: ${pick(TYPES)}, limit = ${limit}): ${pick(TYPES)} {`, `  const ${local} = Math.min(limit, ${argument}.length ?? 0)`, `  if (${local} === 0) return ${argument}`, `  // ${pick(WORDS)} ${pick(WORDS)} ${pick(WORDS)} ${pick(WORDS)}`, `  return ${argument}.slice(0, ${local})`, '}', '')
    }
  }
  return lines
}

/** A page of the documentation, made up from its words. */
function prose(area: string, random: () => number): string[] {
  const sentence = (): string => Array.from({ length: 9 + Math.floor(random() * 8) }, () => WORDS[Math.floor(random() * WORDS.length)]).join(' ')
  return [`# ${area}`, '', sentence(), sentence(), '', '## Use', '', sentence(), '', '```', `ght ${slug(area)} --limit 10`, '```', '', sentence(), sentence(), '']
}

/** The text before a change: the text after it, with a few lines changed, taken out and put in. */
function earlier(after: string[], random: () => number): string[] {
  const before = after.slice()
  const sites = 2 + Math.floor(random() * 3)
  for (let site = 0; site < sites && before.length > 6; site += 1) {
    const at = 3 + Math.floor(random() * (before.length - 4))
    const kind = random()
    if (kind < 0.45) {
      // A line said differently: a number, a word, a name.
      before[at] = (before[at] ?? '').replace(/\d+/, (digits) => String(Number(digits) + 1 + Math.floor(random() * 9))).replace(/limit/, 'max').replace(/legend/, 'key')
      if (before[at] === after[at]) before[at] = `${before[at] ?? ''}  // TODO`
    } else if (kind < 0.75) {
      // Lines the commit put in, so not there before.
      before.splice(at, 1 + Math.floor(random() * 3))
    } else {
      // Lines the commit took out.
      before.splice(at, 0, ...Array.from({ length: 1 + Math.floor(random() * 2) }, (_, index) => `${(before[at] ?? '').match(/^\s*/)?.[0] ?? ''}${index === 0 ? 'const unused = true' : 'void unused'}`))
    }
  }
  return before
}

const held = new Map<string, DemoChange[]>()

/** The files a commit of the demo changed, and how; the same every time. */
export function demoChanges(state: RepoState, commit: GraphCommit): DemoChange[] {
  const key = `${state.repo.key}@${commit.sha}`
  const known = held.get(key)
  if (known !== undefined) return known
  const random = rng(parseInt(commit.sha.slice(0, 8), 16) || 1)
  const first = state.info?.languages[0]?.name ?? ''
  const language: 'ts' | 'py' | 'r' = first === 'Python' ? 'py' : first === 'R' ? 'r' : 'ts'
  const part = commit.subject.includes(':') ? (commit.subject.split(':')[0] ?? 'core') : /^bump/i.test(commit.subject) ? 'dependencies' : 'core'
  const area = slug(part)
  const changes: DemoChange[] = []
  const text = (lines: string[]): string => (lines.length === 0 ? '' : `${lines.join('\n')}\n`)
  const add = (path: string, after: string[], status: CommitFile['status'] = 'modified', from: string | null = null): void => {
    const before = status === 'added' ? [] : earlier(after, random)
    const end = status === 'removed' ? [] : after
    const made = makePatch(text(before), text(end))
    changes.push({ file: { path, from, status, additions: made.additions, deletions: made.deletions }, before: text(before), after: text(end), patch: made.patch, image: null })
  }
  if (/^bump/i.test(commit.subject)) {
    const manifest = language === 'py' ? 'pyproject.toml' : language === 'r' ? 'DESCRIPTION' : 'package.json'
    const [, name = 'vite', from = '1.0.0', to = '1.0.1'] = /bump (\S+) from (\S+) to (\S+)/i.exec(commit.subject) ?? []
    const lines = (version: string): string[] => (language === 'ts' ? ['{', '  "name": "ght",', '  "private": true,', '  "devDependencies": {', '    "typescript": "^5.9.3",', `    "${name}": "^${version}",`, '    "vitest": "^3.2.7"', '  }', '}'] : ['[project]', 'name = "metator"', 'dependencies = [', '  "numpy>=1.26",', `  "${name}>=${version}",`, '  "pandas>=2.2",', ']'])
    const made = makePatch(text(lines(from)), text(lines(to)))
    changes.push({ file: { path: manifest, from: null, status: 'modified', additions: made.additions, deletions: made.deletions }, before: text(lines(from)), after: text(lines(to)), patch: made.patch, image: null })
    held.set(key, changes)
    return changes
  }
  const ext = language === 'py' ? 'py' : language === 'r' ? 'R' : 'ts'
  const main = language === 'py' ? `src/${state.repo.name.toLowerCase()}/${area.replace(/-/g, '_')}.py` : language === 'r' ? `R/${area}.R` : `src/${area}/index.ts`
  add(main, source(language, part, random))
  if (random() < 0.8) add(language === 'py' ? `tests/test_${area.replace(/-/g, '_')}.py` : language === 'r' ? `tests/testthat/test-${area}.R` : `test/${area}.test.ts`, source(language, `${part}, tested`, random), random() < 0.3 ? 'added' : 'modified')
  if (random() < 0.6) add(`docs/${area}.md`, prose(part, random))
  if (random() < 0.35) add(`src/${area}/old-${area}.${ext}`, source(language, `${part}, the old way`, random), 'removed')
  if (random() < 0.3) add(language === 'r' ? 'NEWS.md' : 'CHANGELOG.md', ['# Changelog', '', '## [Unreleased]', '', `- ${commit.subject}`, '- The deck keeps the selected cell.', ''])
  if (area === 'deck') changes.push({ file: { path: 'docs/images/deck.png', from: null, status: 'modified', additions: 0, deletions: 0 }, before: '', after: '', patch: null, image: { before: DECK_BEFORE, after: DECK_AFTER } })
  held.set(key, changes)
  return changes
}
