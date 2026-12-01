/**
 * Which packages a repository publishes, read from its own files (SPECS §3.5).
 *
 * A Python project names itself in `pyproject.toml` (`[project]`, or
 * `[tool.poetry]`), `setup.cfg` (`[metadata]`) or `setup.py`; an R package in
 * `DESCRIPTION`, and a `biocViews` field there makes it a Bioconductor one.
 * Each is looked for on its registry, and on bioconda under the name bioconda
 * gives it: the Python name in lower case, `bioconductor-<name>` for a
 * Bioconductor package. A registry that does not have it says so with a 404,
 * and the package is simply not shown.
 *
 * A fork publishes nothing of its own: its files name its parent's packages.
 */

import type { PackageRef, Repo } from '../model'

export interface PackageFiles {
  pyproject: string | null
  setupCfg: string | null
  setupPy: string | null
  description: string | null
}

const PYTHON_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/
const R_NAME = /^[A-Za-z][A-Za-z0-9.]*[A-Za-z0-9]$/

/** The `key = value` lines of one `[section]` of a TOML or INI file. */
function section(text: string, name: string): string[] {
  const lines: string[] = []
  let inside = false
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[{1,2}\s*([^\]]+?)\s*\]{1,2}\s*$/.exec(line)
    if (header !== null) {
      inside = header[1] === name
      continue
    }
    if (inside) lines.push(line)
  }
  return lines
}

function quotedName(lines: string[]): string | null {
  for (const line of lines) {
    const match = /^\s*name\s*=\s*(["'])([^"']+)\1/.exec(line)
    if (match !== null) return match[2] ?? null
  }
  return null
}

/** The name a Python project publishes under, from the first of its files that says. */
export function pythonName(files: PackageFiles): string | null {
  const candidates: Array<string | null> = []
  if (files.pyproject !== null) candidates.push(quotedName(section(files.pyproject, 'project')), quotedName(section(files.pyproject, 'tool.poetry')))
  if (files.setupCfg !== null) {
    for (const line of section(files.setupCfg, 'metadata')) {
      const match = /^\s*name\s*[=:]\s*([^\s#;]+)/.exec(line)
      if (match !== null) candidates.push(match[1] ?? null)
    }
  }
  if (files.setupPy !== null) {
    const call = files.setupPy.slice(Math.max(0, files.setupPy.indexOf('setup(')))
    candidates.push(/\bname\s*=\s*["']([^"']+)["']/.exec(call)?.[1] ?? null)
  }
  return candidates.find((name): name is string => name !== null && PYTHON_NAME.test(name)) ?? null
}

/** An R package's name, and whether it is a Bioconductor one, from its `DESCRIPTION`. */
export function rPackage(description: string | null): { name: string; bioconductor: boolean } | null {
  if (description === null) return null
  const name = /^Package:\s*(\S+)\s*$/m.exec(description)?.[1]
  if (name === undefined || !R_NAME.test(name)) return null
  return { name, bioconductor: /^biocViews:/m.test(description) }
}

/** A Python name as indexes compare it (PEP 503): lower case, runs of `-_.` as one `-`. */
export function normalizePython(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-')
}

/** The packages a repository's files say it publishes, on each registry ght reads. */
export function detectPackages(files: PackageFiles, repo: Pick<Repo, 'fork'>): PackageRef[] {
  if (repo.fork) return []
  const refs: PackageRef[] = []
  const python = pythonName(files)
  if (python !== null) refs.push({ registry: 'pypi', name: python }, { registry: 'bioconda', name: normalizePython(python) })
  const r = rPackage(files.description)
  if (r !== null && r.bioconductor) refs.push({ registry: 'bioconductor', name: r.name }, { registry: 'bioconda', name: `bioconductor-${r.name.toLowerCase()}` })
  return refs
}
