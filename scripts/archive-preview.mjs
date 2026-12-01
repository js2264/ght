/**
 * Put a pull request's preview into the archive, or take it out.
 *
 *     node scripts/archive-preview.mjs <archive dir> <pinned build dir> <number>
 *     node scripts/archive-preview.mjs <archive dir> --remove <number>
 *
 * Run by .github/workflows/preview.yml. A preview is replaced on every push to
 * its pull request — one directory, `pr/<number>/`, and one row in
 * versions.json's `pulls` — and removed when the pull request closes.
 * PR_TITLE and PR_BRANCH name it in the About dialog; they come through the
 * environment rather than argv, being text anybody could have typed.
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseManifest, pullDirectory, withPull, withoutPull } from './versions-manifest.mjs'

function fail(message) {
  process.stderr.write(`archive-preview: ${message}\n`)
  process.exit(1)
}

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

const args = process.argv.slice(2)
const archiveDir = args[0]
const removing = args[1] === '--remove'
const buildDir = removing ? null : args[1]
const numberText = args[2]
const number = Number(numberText)
if (archiveDir === undefined || numberText === undefined || !Number.isInteger(number) || number <= 0) {
  fail('usage: node scripts/archive-preview.mjs <archive dir> <pinned build dir> <number>\n       node scripts/archive-preview.mjs <archive dir> --remove <number>')
}
if (!removing && !existsSync(buildDir)) fail(`no build at ${buildDir} — run \`npm run build:pinned\` with PINNED_BASE=…/pr/${number}/ first`)

const manifestPath = join(archiveDir, 'versions.json')
const previous = existsSync(manifestPath) ? parseManifest(readFileSync(manifestPath, 'utf8')) : parseManifest('')
const here = join(archiveDir, pullDirectory(number))

if (removing) {
  rmSync(here, { recursive: true, force: true })
  const next = withoutPull(previous, number)
  writeFileSync(manifestPath, `${JSON.stringify(next, null, 2)}\n`)
  process.stdout.write(`removed the preview of #${number} — ${next.pulls.length} left\n`)
} else {
  const row = {
    number,
    commit: git(['rev-parse', '--short', 'HEAD']),
    title: process.env.PR_TITLE ?? '',
    branch: process.env.PR_BRANCH ?? '',
    date: git(['log', '-1', '--format=%cI']),
  }
  if (row.commit === '') fail('could not read the commit — is this a git checkout?')
  rmSync(here, { recursive: true, force: true })
  mkdirSync(join(archiveDir, 'pr'), { recursive: true })
  cpSync(buildDir, here, { recursive: true })
  const next = withPull(previous, row)
  writeFileSync(manifestPath, `${JSON.stringify(next, null, 2)}\n`)
  process.stdout.write(`archived the preview of #${number} (${row.commit}${row.branch === '' ? '' : `, ${row.branch}`}) — ${next.pulls.length} preview(s) published\n`)
}
