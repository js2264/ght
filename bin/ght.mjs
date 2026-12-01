#!/usr/bin/env node
// `ght`: runs the server bundle `npm run build:server` writes (node/cli.ts).
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const bundle = fileURLToPath(new URL('../dist-server/ght.mjs', import.meta.url))
if (!existsSync(bundle)) {
  process.stderr.write('ght: dist-server/ght.mjs is missing — run `npm run build:server` first.\n')
  process.exit(1)
}
await import(bundle)
