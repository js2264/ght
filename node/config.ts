/**
 * `~/.config/ght/config.yml`: which repositories ght tracks (SPECS §3.4).
 *
 * A file a person can read and edit, and keep with their dotfiles, rather than
 * a store only the app can see:
 *
 *     # The owners whose repositories ght tracks.
 *     owners:
 *       - js2264
 *       - koszullab
 *     # More repositories, from owners not tracked whole.
 *     include:
 *       - Bioconductor/Contributions
 *     # Repositories to leave out.
 *     exclude:
 *       - js2264/old-thing
 *     # How many of the repositories you administer have their webhooks
 *     # forwarded, the most recently active first (SPECS §3.7); 0: none.
 *     webhooks: 6
 *
 *     # The board, as you arranged it in the app (SPECS §5.5).
 *     board:
 *       idleMonths: 6
 *       order: [meta:HiCverse, koszullab/metaTOR]
 *       hidden: [js2264/old-thing]
 *       metarepos:
 *         - name: HiCverse
 *           folded: false
 *           repos: [js2264/HiCExperiment, js2264/HiContacts]
 *       # The history's branches left out by default, and by hand (SPECS §3.6).
 *       maskedBranches: [gh-pages, dependabot/*, RELEASE_*]
 *       maskBotBranches: true
 *       branches:
 *         js2264/HiContacts: { shown: [RELEASE_3_22], hidden: [] }
 *
 * Written once, with only your own login, the first time ght runs without one,
 * and again whenever the app changes it — a drag, a metarepo, a repository put
 * on or off the board, the settings. The app changes **its own keys in place**:
 * a comment written in the file, and any key ght does not know, stay where
 * they were. `XDG_CONFIG_HOME` moves it; `GHT_CONFIG` names the file itself.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isMap, parse, parseDocument, stringify } from 'yaml'
import type { Layout } from '../src/model'
import type { Config } from '../src/engine/sync'
import { parseRepoKey } from '../src/engine/sync'
import { MAX_HOOKS } from '../src/engine/hooks'
import { normalizeLayout } from '../src/layout'

export function configPath(): string {
  if (process.env.GHT_CONFIG !== undefined && process.env.GHT_CONFIG !== '') return process.env.GHT_CONFIG
  const base = process.env.XDG_CONFIG_HOME !== undefined && process.env.XDG_CONFIG_HOME !== '' ? process.env.XDG_CONFIG_HOME : join(homedir(), '.config')
  return join(base, 'ght', 'config.yml')
}

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
}

/** Read a configuration's text, keeping what is well formed and dropping the rest. */
export function parseConfig(text: string): Config {
  let raw: unknown
  try {
    raw = parse(text)
  } catch {
    raw = null
  }
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const keys = (value: unknown): string[] => names(value).map(parseRepoKey).filter((key): key is string => key !== null)
  const webhooks = record['webhooks']
  const clones = typeof record['clones'] === 'string' ? record['clones'].trim() : ''
  return {
    owners: names(record['owners']).filter((owner) => /^[A-Za-z0-9-]+$/.test(owner)),
    include: keys(record['include']),
    exclude: keys(record['exclude']),
    webhooks: typeof webhooks === 'number' && Number.isInteger(webhooks) ? Math.min(MAX_HOOKS, Math.max(0, webhooks)) : 0,
    // A folder: absolute, or under ~ (SPECS §3.9).
    ...(/^(?:\/|~\/|~$)[^\u0000\n\r]{0,1023}$/.test(clones) ? { clones } : {}),
  }
}

/** The board section of a configuration's text, read as untrusted. */
export function parseBoard(text: string): Layout {
  let raw: unknown
  try {
    raw = parse(text)
  } catch {
    raw = null
  }
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  return normalizeLayout(record['board'])
}

/** The board as the file writes it: the order of its keys is the order a person reads them in. */
function boardRecord(layout: Layout): Record<string, unknown> {
  return {
    idleMonths: layout.idleMonths,
    order: layout.order,
    hidden: layout.hidden,
    metarepos: layout.metarepos.map((meta) => ({ name: meta.name, folded: meta.folded, repos: meta.repos })),
    maskedBranches: layout.maskedBranches,
    maskBotBranches: layout.maskBotBranches,
    branches: layout.branches,
  }
}

export function configText(config: Config, layout?: Layout): string {
  const list = (items: string[]): string => (items.length === 0 ? ' []' : `\n${items.map((item) => `  - ${item}`).join('\n')}`)
  return [
    '# ght: which repositories to track. Read when ght starts.',
    '#',
    '# The owners whose repositories ght tracks, every repository you can see of',
    '# each: your own login, and the organisations you maintain repositories in.',
    `owners:${list(config.owners)}`,
    '',
    '# More repositories, by owner/name, from owners not tracked whole.',
    `include:${list(config.include)}`,
    '',
    '# Repositories to leave out, by owner/name.',
    `exclude:${list(config.exclude)}`,
    '',
    '# How many of the repositories you administer have their events forwarded',
    '# to ght as they happen, the most recently active first, through',
    '# `gh webhook forward` (gh extension install cli/gh-webhook). 0: none.',
    `webhooks: ${config.webhooks ?? 0}`,
    '',
    '# The folder working clones are made in, one per repository, for the',
    '# full-window Tree: absolute, or under ~. None until chosen.',
    config.clones === undefined ? '# clones: ~/ght' : `clones: ${JSON.stringify(config.clones)}`,
    '',
    ...(layout === undefined
      ? []
      : [
          '# The board, as arranged in the app: written by ght, and fine to edit.',
          stringify({ board: boardRecord(layout) }).trimEnd(),
          '',
        ]),
  ].join('\n')
}

/** The configuration, written first with `defaults` when there is none. */
export async function loadConfig(defaults: () => Config): Promise<{ config: Config; layout: Layout; path: string; created: boolean }> {
  const path = configPath()
  try {
    const text = await readFile(path, 'utf8')
    return { config: parseConfig(text), layout: parseBoard(text), path, created: false }
  } catch {
    const config = defaults()
    const layout = normalizeLayout({})
    try {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, configText(config), { flag: 'wx' })
      return { config, layout, path, created: true }
    } catch {
      return { config, layout, path, created: false }
    }
  }
}

/**
 * A configuration file's text with ght's keys set and everything else in it
 * kept: the comments, the order, keys ght does not know. A file that is not a
 * YAML map (empty, or broken, which ght read as no configuration at all) is
 * written afresh.
 */
export function updateConfigText(text: string, config: Config, layout: Layout): string {
  const doc = parseDocument(text)
  if (doc.errors.length > 0 || !isMap(doc.contents)) return configText(config, layout)
  doc.set('owners', config.owners)
  doc.set('include', config.include)
  doc.set('exclude', config.exclude)
  // Written once it is asked for, so a file that never mentioned it stays as it was.
  if (doc.has('webhooks') || (config.webhooks ?? 0) !== 0) doc.set('webhooks', config.webhooks ?? 0)
  if (config.clones !== undefined) doc.set('clones', config.clones)
  else if (doc.has('clones')) doc.delete('clones')
  doc.set('board', boardRecord(layout))
  return doc.toString()
}

/**
 * A writer that keeps only the last of a burst — a drag of five cards is five
 * layouts in a second, and one file write — and writes through a temporary
 * file, so a crash mid-write never leaves half a configuration.
 */
export function configWriter(path: string, delay = 400): (config: Config, layout: Layout) => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: { config: Config; layout: Layout } | null = null
  // One write at a time: a write still going when the next burst ends is waited for.
  let writing: Promise<void> = Promise.resolve()
  return (config, layout) => {
    pending = { config: { ...config }, layout }
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      const next = pending
      pending = null
      if (next === null) return
      const temporary = `${path}.${process.pid}.tmp`
      writing = writing
        .then(() => mkdir(dirname(path), { recursive: true }))
        .then(() => readFile(path, 'utf8').catch(() => ''))
        .then((text) => writeFile(temporary, updateConfigText(text, next.config, next.layout)))
        .then(() => rename(temporary, path))
        .catch(() => {})
    }, delay)
  }
}

/** Owners named on the command line or in `GHT_OWNERS`, which win over the file for that run. */
export function ownersOverride(argv: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--owner' && argv[i + 1] !== undefined) out.push(argv[i + 1] as string)
  }
  for (const owner of (process.env.GHT_OWNERS ?? '').split(',')) if (owner.trim() !== '') out.push(owner.trim())
  return out
}
