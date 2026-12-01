/**
 * Put this commit's pinned build into the archive of published builds, and
 * take out what falls out of the window.
 *
 *     node scripts/archive-versions.mjs <archive dir> <pinned build dir>
 *
 * Run by .github/workflows/deploy.yml between building the site and
 * publishing it. The archive is a checkout of the `pages-archive` branch and
 * looks like the part of the site it becomes:
 *
 *     versions.json        the manifest the About dialog reads
 *     v/<commit>/…         one pinned build per kept commit
 *     v/<tag>/index.html   a redirect, for every release still kept
 *     pr/<number>/…        the previews (scripts/archive-preview.mjs)
 *
 * What it decides comes from versions-manifest.mjs, which is tested; this file
 * only moves directories. The commit, its date, its subject and its tag are
 * asked of git here, with no shell between, rather than passed through a YAML
 * string and an argv. Idempotent per commit, so a re-run deploy is safe.
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { droppedCommits, droppedTags, isPublishableTag, nextManifest, parseManifest, tagAliases } from './versions-manifest.mjs'

const [archiveDir, buildDir] = process.argv.slice(2)
if (archiveDir === undefined || buildDir === undefined) fail('usage: node scripts/archive-versions.mjs <archive dir> <pinned build dir>')
if (!existsSync(buildDir)) fail(`no build at ${buildDir} — run \`npm run build:pinned\` first`)

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function fail(message) {
  process.stderr.write(`archive-versions: ${message}\n`)
  process.exit(1)
}

/** The tag on HEAD: a local one, else one the remote advertises (a depth-1 checkout has none). */
function tagFor(head) {
  const local = git(['tag', '--points-at', 'HEAD']).split('\n').map((line) => line.trim()).find(isPublishableTag)
  if (local !== undefined) return local
  if (head === '') return ''
  for (const line of git(['ls-remote', '--tags', 'origin']).split('\n')) {
    const [sha, ref] = line.split('\t')
    if (sha !== head || ref === undefined) continue
    const name = ref.replace(/^refs\/tags\//, '').replace(/\^\{\}$/, '')
    if (isPublishableTag(name)) return name
  }
  return ''
}

function aliasPage(tag, commit) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>ght ${tag}</title>
    <meta name="robots" content="noindex" />
    <!-- Written by scripts/archive-versions.mjs from versions.json on every deploy. -->
    <meta http-equiv="refresh" content="0; url=../${commit}/" />
    <script>location.replace('../${commit}/' + location.search + location.hash)</script>
  </head>
  <body>
    <p>${tag} is the build from commit <a href="../${commit}/">${commit}</a>.</p>
  </body>
</html>
`
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const build = {
  commit: git(['rev-parse', '--short', 'HEAD']),
  version: typeof pkg.version === 'string' ? pkg.version : '',
  date: git(['log', '-1', '--format=%cI']),
  subject: git(['log', '-1', '--format=%s']),
  tag: tagFor(git(['rev-parse', 'HEAD'])),
}
if (build.commit === '') fail('could not read the commit — is this a git checkout?')

const manifestPath = join(archiveDir, 'versions.json')
const previous = existsSync(manifestPath) ? parseManifest(readFileSync(manifestPath, 'utf8')) : parseManifest('')
const next = nextManifest(previous, build)

const here = join(archiveDir, 'v', build.commit)
rmSync(here, { recursive: true, force: true })
mkdirSync(join(archiveDir, 'v'), { recursive: true })
cpSync(buildDir, here, { recursive: true })

const dropped = droppedCommits(previous, next)
for (const commit of dropped) rmSync(join(archiveDir, 'v', commit), { recursive: true, force: true })
for (const tag of droppedTags(previous, next)) rmSync(join(archiveDir, 'v', tag), { recursive: true, force: true })
const aliases = tagAliases(next)
for (const { tag, commit } of aliases) {
  mkdirSync(join(archiveDir, 'v', tag), { recursive: true })
  writeFileSync(join(archiveDir, 'v', tag, 'index.html'), aliasPage(tag, commit))
}
writeFileSync(manifestPath, `${JSON.stringify(next, null, 2)}\n`)

process.stdout.write(
  `archived ${build.commit} (${build.version}${build.tag === '' ? '' : `, tagged ${build.tag}`}) — ${next.versions.length} build(s) kept, ${aliases.length} release alias(es)${dropped.length === 0 ? '' : `, ${dropped.length} pruned: ${dropped.join(' ')}`}\n`,
)
