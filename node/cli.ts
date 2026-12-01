/**
 * The `ght` command (SPECS §9.2).
 *
 *     ght serve [--port 7337] [--open] [--owner js2264 --owner koszullab]
 *
 * Starts the engine with the `gh` login, and serves the page and its data on
 * 127.0.0.1. `--open` opens it in the default browser. `--owner` overrides the
 * configuration's owners for this run.
 */

import { execFile } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from './serve'
import { Supervisor } from './start'

const HELP = `ght: a tracker for the GitHub repositories you maintain.

usage:
  ght serve [--port 7337] [--open] [--owner <login>]...

The token is gh's (gh auth login); the repositories tracked are listed in
~/.config/ght/config.yml, written the first time ght runs.
`

function option(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name)
  return at < 0 ? undefined : argv[at + 1]
}

async function main(argv: string[]): Promise<void> {
  const command = argv[0]
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(HELP)
    return
  }
  if (command !== 'serve') {
    process.stderr.write(`ght: no command ${JSON.stringify(command)}\n\n${HELP}`)
    process.exit(2)
  }
  const port = Number(option(argv, '--port') ?? process.env.GHT_PORT ?? 7337)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    process.stderr.write(`ght: --port must be a port number\n`)
    process.exit(2)
  }
  const log = (message: string): void => {
    process.stderr.write(`ght: ${message}\n`)
  }
  const engine = new Supervisor(argv, log)
  await engine.start()
  const root = join(dirname(fileURLToPath(import.meta.url)), 'app')
  const server = await serve({ engine, root, port, log })
  if (argv.includes('--open')) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
    execFile(opener, [server.url], () => {})
  }
  const stop = (): void => {
    server.close()
    engine.stop()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

void main(process.argv.slice(2))
