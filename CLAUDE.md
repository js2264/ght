# Working in ght

ght is a board of the GitHub repositories one person maintains: a desktop app (Electron, macOS
first), the same page behind `ght serve`, and a site on GitHub Pages signed in with a token. Read
SPECS.md first: it is the contract, and the code's `§` references point into it.

## Commands

```bash
npm ci                    # ELECTRON_SKIP_BINARY_DOWNLOAD=1 skips Electron's binary where no window is opened
npm run dev               # the page: ?demo (or ?still) for the demo, which no build has
npm test                  # vitest: the engine, the rules, the window under jsdom
npm run typecheck         # the renderer, and the Node side (node/, electron/, src/engine)
npm run build             # the site: the sign-in, then the board
npm run build:server      # dist-server/: `node bin/ght.mjs serve`
npm run build:desktop     # dist-electron/, shape-checked
npm run gallery           # gallery/*.png against `npm run dev -- --host 127.0.0.1 --port 5173`
npm run check:site        # the built site signed in, in Chromium, against `vite preview --port 4173`
npm run icons             # src/ui/icons.generated.ts from lucide-static, after editing its list
npm run icons:app         # build/icon.png, after editing the mark
```

## Rules

- **After any change to what is on screen, send a gallery.** Run the dev server and
  `npm run gallery`, look at every picture, light and dark, fix what they show, and send them with a
  line on each. Tests passing is not the deliverable for UI work; the pictures are. CI uploads the
  same gallery as the `gallery` artifact of every pull request, and the pull request's preview is
  at `https://js2264.github.io/ght/pr/<number>/`.
- **SPECS.md is the contract**: a change that alters behaviour changes its section, and
  CHANGELOG.md's `[Unreleased]` list, in the same commit.
- **The page never talks to GitHub, and never sees the token.** Requests are the engine's
  (`src/engine/`), which runs in Node: the desktop app's main process or `ght serve`. The one
  exception is the site signed in with a token the reader gave it (SPECS §2.3): there the same
  engine runs in the page, and nothing else in the page may use the token. The page gets
  plain data — a `Snapshot`, then `Change`s (`src/model.ts`) — over the preload's seven calls or the
  server's stream, and asks for actions (SPECS §3.8, §3.9) the engine checks again and does.
  Anything that crosses is checked on the receiving side.
- **git runs as `node/git.ts` runs it**: none of the reader's configuration, no prompt, the token
  to github.com only and only in git's environment, arguments a list and never a shell line. A
  working clone's push names its refspec whole and is never forced (SPECS §3.9).
- **Every REST poll is conditional, and GraphQL is sent only on change** (SPECS §3.2). A new poll
  goes through `GitHub.get`, which keeps the ETags; a new detail is read only when its list said
  something changed, or when it is owed (`stale`).
- **The demo names no private repository** and fetches nothing: its pictures are published with
  every pull request (SPECS §2.2). It is the development page's only — no build has it. Its activity
  is made up and says so.
- **chromokit's rules**: every colour is a `--cx-*` token and means one thing; a state is drawn with
  `.cx-ring` (its shape and its word, never colour alone); nothing under 11 px
  (`test/sizes.test.ts`). App pieces live in `src/ui/styles.css`, not in chromokit.
- **Generated files are committed and never edited by hand**: `src/ui/icons.generated.ts`
  (`npm run icons`), `build/icon.png` (`npm run icons:app`).
- **Electron is pinned exactly**, as chromosomix pins it, and on the same version; bumping it is a
  CHANGELOG `Changed` entry.
- **Releases** go through `npm version <patch|minor|major>` and `git push --follow-tags`, never a
  tag or a release made by hand (docs/deploy.md).
- **No licence is granted**: the repository is all rights reserved. Do not add a LICENSE file.
