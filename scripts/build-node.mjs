/**
 * Bundle what runs in Node: the server (`ght serve`) or the desktop app's main
 * process and preload.
 *
 *     node scripts/build-node.mjs server     # node/cli.ts      → dist-server/ght.mjs
 *     node scripts/build-node.mjs desktop    # electron/main.ts → dist-electron/main/main.cjs
 *                                            # electron/preload.ts → dist-electron/main/preload.cjs
 *
 * Bundled rather than compiled file by file, for two reasons. The engine is
 * written as ES modules under src/, and Electron's main process loads
 * CommonJS; and an installed app or server should carry no node_modules — the
 * one package the engine imports (yaml) is inside the bundle.
 *
 * The preload is bundled on its own and may import nothing but `electron`: a
 * sandboxed preload cannot `require` a file, so the channel names are inlined.
 */

import { build } from 'esbuild'
import { readFileSync } from 'node:fs'

const which = process.argv[2]
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const common = { bundle: true, platform: 'node', target: 'node22', sourcemap: false, legalComments: 'none', logLevel: 'warning' }

if (which === 'server') {
  await build({
    ...common,
    entryPoints: ['node/cli.ts'],
    outfile: 'dist-server/ght.mjs',
    format: 'esm',
    // A bundled CommonJS dependency may still call `require`: an ES module has none of its own.
    banner: { js: "import { createRequire as __ghtRequire } from 'node:module'; const require = __ghtRequire(import.meta.url);" },
  })
  process.stdout.write(`build-node: dist-server/ght.mjs (ght ${pkg.version})\n`)
} else if (which === 'desktop') {
  await build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main/main.cjs', format: 'cjs', external: ['electron'] })
  await build({ ...common, entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/main/preload.cjs', format: 'cjs', external: ['electron'] })
  process.stdout.write('build-node: dist-electron/main/main.cjs, dist-electron/main/preload.cjs\n')
} else {
  process.stderr.write('usage: node scripts/build-node.mjs <server|desktop>\n')
  process.exit(2)
}
