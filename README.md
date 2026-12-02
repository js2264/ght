# ght

**A tracker for the GitHub repositories you maintain.** One card per repository, five views of the
same cards — **commits**, **pull requests**, **Actions**, **issues**, **releases** — kept current
as things happen, and a
link from every name on screen to where it is on GitHub.

- **Live, and nearly free.** Every poll is a conditional request: an unchanged answer costs nothing
  against GitHub's budget, so a running workflow is watched every ten seconds and a repository
  nobody touched since 2019 every half hour.
- **Your `gh` login.** ght asks `gh auth token` for the token it reads with; it never asks for one
  and never stores one.
- **Arranged by hand.** Drag the cards into your own order, drop one on another to make a
  **metarepo** of related repositories, and choose in the drawer what is on the board. It is kept in
  the configuration file, beside the owners.
- **chromosomix's window.** The board in the middle, two columns on each side — **Triage** and
  **Health** on the left, **Tree** and **Repository** on the right (`1` `2` `3` `4`) — a drawer of
  every repository by owner (`\`), a status bar, and chromokit's look.
- **The whole story of a repository.** Tree draws its history — every branch, tag and open pull
  request — from a clone of its commits alone that ght keeps in its cache, `gh-pages`, release and
  bots' branches hidden until a click shows them; Repository says what GitHub, PyPI, Bioconductor
  and bioconda say of it and of its packages.
- **The history across the window, and git in it.** `g` opens Tree over everything: a row per
  commit with what points at it, its checks, who and when, a short SHA a click copies, every name a
  link, a right-click menu. In a folder you choose, ght keeps working clones where it switches,
  makes and deletes branches, merges, cherry-picks and reverts (conflicts shown, resolved, aborted or
  continued), tags, resets, stashes, stages and commits, fetches and pulls — and pushes once you
  confirm, never with force.
- **Every change a commit made.** Enter on a commit lays out every file it changed as a tree you
  can filter, and each file's diff, unified or side by side: the words that changed marked, the
  code coloured, the lines between hunks a click away, whitespace set aside on request, images
  before and after — from the working clone when it has the commit, unpushed ones too.
- **What is asked of you, and what just happened.** The status bar holds your GitHub inbox (`n`)
  and a feed of what happened on the board (`f`); where you administer a repository, its webhooks
  can be forwarded to ght for updates the moment they happen.

The site is at <https://js2264.github.io/ght/>: it asks for a GitHub token, then shows your board.

## Run it

**The desktop app (macOS).** Download the `.dmg` from the
[latest release](https://github.com/js2264/ght/releases), drag ght to Applications, and open it
with a right-click and **Open** the first time: it is signed ad hoc, not by an Apple developer ID.
It needs [`gh`](https://cli.github.com), signed in, and git 2.33 or newer for the Tree column's
history (the developer tools' git, or Homebrew's):

```bash
brew install gh
```

```bash
gh auth login
```

**On the site**, <https://js2264.github.io/ght/>: paste a GitHub token (*Create a token* makes a
classic one with gh's scopes), and the page reads your own repositories from the tab, as the desktop
app does with gh's. The token is kept in the browser until you sign out (in About). A tab cannot
forward webhooks, clone histories (Tree reads them through GitHub instead) or read Bioconductor.

**In a browser**, from a clone:

```bash
npm ci
```

```bash
npm run build:server && node bin/ght.mjs serve --open
```

**The desktop app from a clone:**

```bash
npm ci && npm run start:desktop
```

## Which repositories

`~/.config/ght/config.yml`, written the first time ght runs with your login alone. Add the
organisations you maintain repositories in:

```yaml
owners:
  - js2264
  - koszullab
include:        # more repositories, from owners not tracked whole
  - Bioconductor/Contributions
exclude:        # repositories left out
  - js2264/old-thing
```

Change them in the app — **Settings**, on `,` — or in the file, which ght reads when it opens. The
app keeps the board's arrangement in the same file, under `board:`, and leaves your comments in it
alone.

### Instant updates

ght polls, and an unchanged answer costs nothing; but a quiet repository is asked only every half
hour. For the repositories you administer, gh's webhook extension can bring their events to ght as
they happen:

```bash
gh extension install cli/gh-webhook
```

then say how many repositories in **Settings** → *instant updates*, or in the file (`webhooks: 6`):
the ones that moved most recently are forwarded, each with a webhook the extension puts on it for
as long as ght runs. The status bar's *instant* says which are live.

## Keys

`q` `w` `e` `r` `t` the five views · `\` the drawer · `1` `2` `3` `4` the columns · `n` the inbox · `f`
the activity feed · `j` `k` the next and previous card · `Shift+J` `Shift+K` move it · `o` open it
on GitHub · `/` filter · `⌘R` refresh · `⌘T` theme · `,` settings · `⌘K` everything · `?` the keys.

## Developing

```bash
npm ci                 # ELECTRON_SKIP_BINARY_DOWNLOAD=1 to skip Electron's binary
npm run dev            # the page at http://localhost:5173: the sign-in, or ?demo for the demo
npm test               # the suite
npm run typecheck
npm run gallery        # screenshots of every view and panel, light and dark, against npm run dev
npm run check:site     # the built site signed in, in Chromium, against a fake GitHub
```

`GHT_API=http://127.0.0.1:7337 npm run dev` drives the dev page off a running `ght serve` instead of
the demo. SPECS.md is the contract, CLAUDE.md the working rules, docs/deploy.md how the site, its
previews and the releases are published.

## Versions

Every push to `main` is published on Pages and kept at `v/<commit>/`; every pull request is
previewed at `pr/<number>/`; About → *Run build* offers them all. A release is `npm version minor`
and `git push --follow-tags`, which builds the macOS app and attaches it to a draft release.

---

Copyright © 2026 Jacques Serizay. All rights reserved.
