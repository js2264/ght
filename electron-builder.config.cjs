/**
 * The installers: what `npm run dist:desktop` packs, and what
 * .github/workflows/release.yml attaches to a release.
 *
 * macOS first, because that is where ght is used: a .dmg and a .zip for each
 * architecture. Signed ad hoc (`identity: '-'`), as chromosomix's are — there
 * is no Apple Developer ID behind them, so the first launch is a right-click
 * and Open, and the README says so. A Linux AppImage rides along for anyone
 * who wants one.
 *
 * Only the bundles go in: the renderer, the main process and the preload,
 * which carry everything they import. No node_modules.
 */
module.exports = {
  appId: 'io.github.js2264.ght',
  productName: 'ght',
  copyright: 'Copyright © 2026 Jacques Serizay. All rights reserved.',
  directories: {
    output: 'release',
    buildResources: 'build',
  },
  asar: true,
  npmRebuild: false,
  publish: null,
  artifactName: '${name}-${version}-${os}-${arch}.${ext}',
  files: ['dist-electron/main/**/*', 'dist-electron/renderer/**/*', 'package.json', '!node_modules/**/*', '!**/*.map'],
  electronFuses: {
    runAsNode: false,
    enableNodeCliInspectArguments: false,
    enableNodeOptionsEnvironmentVariable: false,
    onlyLoadAppFromAsar: true,
    resetAdHocDarwinSignature: true,
  },
  mac: {
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] },
    ],
    icon: 'build/icon.png',
    category: 'public.app-category.developer-tools',
    identity: '-',
    hardenedRuntime: false,
    notarize: false,
  },
  linux: {
    target: [{ target: 'AppImage', arch: ['x64'] }],
    icon: 'build/icon.png',
    category: 'Development',
    maintainer: 'Jacques Serizay <js2264@users.noreply.github.com>',
    synopsis: 'A tracker for the GitHub repositories you maintain',
  },
}
