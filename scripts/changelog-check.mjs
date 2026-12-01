/**
 * The `version` hook of `npm version` (package.json): name CHANGELOG.md's
 * `## [Unreleased]` section after the version being cut, and stage it with the
 * bump, or refuse the release.
 *
 * Between the bump and the commit is where the number is known and the rename
 * unambiguous, so this is where it happens; a section already named for the
 * version is left exactly as written, which is the re-run. A changelog with
 * neither is refused — and since npm has already written the new version into
 * package.json, the message says how to undo that.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('..', import.meta.url)
const changelogPath = new URL('CHANGELOG.md', root)
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))

let changelog
try {
  changelog = readFileSync(changelogPath, 'utf8')
} catch {
  console.error('CHANGELOG.md is missing; a release needs one.')
  process.exit(1)
}

const heading = new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm')
const unreleased = /^## \[Unreleased\].*$/m

if (heading.test(changelog)) {
  console.log(`CHANGELOG.md already documents ${version}; left as written.`)
} else if (unreleased.test(changelog)) {
  const now = new Date()
  const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
  changelog = changelog.replace(unreleased, `## [${version}] - ${date}`)
  writeFileSync(changelogPath, changelog)
  console.log(`CHANGELOG.md: [Unreleased] is now [${version}] - ${date}.`)
} else {
  console.error(
    `CHANGELOG.md has no "## [${version}]" section and no "## [Unreleased]" one to name.\n` +
      'Add one describing what changed, then run `npm version` again.\n' +
      'The bump is already in package.json: `git checkout -- package.json` first.',
  )
  process.exit(1)
}

execFileSync('git', ['add', 'CHANGELOG.md'], { cwd: root, stdio: 'inherit' })
console.log(`Staged with the version bump to ${version}.`)
