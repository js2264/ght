# Changelog

All notable changes to ght. Versions follow [semver](https://semver.org); what a major version
protects is the configuration file and the address bar's `#view/owner/name`.

## [Unreleased]

### Added

- **The engine** (SPECS §3): the token from `gh auth token` (`gh` found on the PATH, where Homebrew
  puts it, or by asking a login shell); discovery of every repository of the configured owners;
  each part of each repository polled on its own clock — ten seconds while a workflow runs, half an
  hour for a repository untouched for months — by conditional REST requests that cost nothing when
  nothing changed, and GraphQL only on change; the budget read from every response and respected.
- **`~/.config/ght/config.yml`**: owners, repositories included by name, repositories left out, and
  the board as arranged (SPECS §3.4) — written from the app in place, comments and unknown keys
  kept, one write per burst of changes; **Settings** (`,`) edits the owners, the lists and the
  board's rule.
- **The board** (SPECS §5): one card per repository in three views —
  - **commits** (`q`): a branch dropdown opening on the most recently moved branch, its latest
    commits with their checks, and the other recent branches ahead and behind the default one;
  - **pull requests** (`w`): open pull requests with review state, checks, conflicts and size,
    Dependabot's folded into one line, the recently merged and closed greyed under them (gone with
    *only open*), and two queues — reviews asked of you, your pull requests elsewhere;
  - **Actions** (`e`): what is running now with its jobs and clock, each workflow's last runs on the
    default branch, and the latest runs on every other branch.
- **The board by hand** (SPECS §5.5): one order for every view, by dragging a card's grip or with
  `Shift+J` / `Shift+K`; **metarepos**, made by dropping one card on another, open as a frame of
  their cards or folded into one summary card, renamed, dissolved, and, selected, summed up in
  Repository with their members' commits merged into one timeline in Tree; what is on the board by
  default — not archived, moved in the last six months — and the rest chosen in the drawer.
- **The window** (SPECS §6), chromosomix's: the repository drawer on `\`, by owner, most recent
  first, where a click puts a repository on the board or takes it off and Escape closes it and
  nothing else; four columns on `1` `2` `3` `4` — **Triage** (what needs you) and **Health** (every
  repository on one line) on the left, Tree and Repository on the right; a top bar of filters per
  view, its refresh turning until the engine has asked again; the status bar; the command palette
  (`⌘K`) and the keys (`?`). A narrow window folds the header — the tabs' keys, then the search,
  then the tabs' words — before it runs past the edge.
- **Live updates patched in place** (SPECS §6.5): a sync morphs what is on screen instead of
  replacing it, so an open dropdown, the tooltip under the pointer and a field being typed in
  survive the stream of changes a running workflow sends.
- **The engine's GraphQL checked against GitHub's published schema** in the test suite.
- **The history in Tree** (SPECS §3.6, §6.2): the selected repository's every branch, tag and open
  pull request as a graph of its newest 300 commits, from a bare, history-only clone (commits
  alone) that the engine keeps in ght's cache, cloned once and fetched after; git run with none of
  your configuration and the token only ever in its environment.
- **Everything about a repository in Repository** (SPECS §3.5, §6.2): its topics, homepage, licence,
  languages, numbers and latest release from GitHub, read again only after a push; and its
  packages as PyPI (with pypistats' downloads), Bioconductor (release and devel, their builds, years,
  rank, downloads) and bioconda say, found from its own `pyproject.toml`, `setup.cfg`, `setup.py` or
  `DESCRIPTION`, and asked about on a slow clock of their own, never with the GitHub token.
- **Triage** lists failing Bioconductor builds, and releases on GitHub that PyPI or bioconda does
  not serve yet.
- **Branches hidden in the history** (SPECS §3.6): `gh-pages` and other published sites,
  Bioconductor's `RELEASE_*`, Dependabot's and the other bots' and release tools' branches, and any
  branch whose newest commit a bot made are left out of Tree by default; one click on a branch's
  chip draws or hides it, kept per repository in `config.yml`; the patterns are edited in
  Settings. Hidden branches cost nothing: only the drawn ones' commits are read.
- **The inbox** (SPECS §3.2, §6.3): your unread notifications in the status bar, and on `n` a
  panel of them, newest first — each where GitHub shows it, at its latest comment, with why you were
  told, a review asked of you in the accent; read with one conditional request no more often than
  GitHub's `X-Poll-Interval` asks. A token GitHub shows no notifications to says so, and costs
  nothing else.
- **The activity feed** (SPECS §6.3): the newest thing that happened on the board as a ticker in
  the status bar, and on `f` the last seven days under their days — pushes with their checks, pull
  requests opened, merged and closed, workflows that failed or pass again, releases, versions
  published — read off what the engine already holds, so it costs no request.
- **Instant updates through webhooks** (SPECS §3.7): for the repositories you administer, gh's
  webhook extension (`gh webhook forward`) brings their events as they happen, and each one makes
  the poll of what it moved come at once. Off until `webhooks:` in `config.yml`, or **Settings** →
  *instant updates*, says how many repositories; the status bar's *instant* says which are live.
- **Issues** (`r`, SPECS §5.6): each repository's open issues with their labels, assignees and
  comments, and the recently closed greyed with their word — completed, not planned, duplicate;
  *only with issues*, *only open*, *mine*.
- **Releases** (`t`, SPECS §5.7): the latest release, the commits the default branch holds since it
  (one small GraphQL comparison, only when either moved), a draft waiting, what each registry serves
  and whether it is behind, and the releases before; *only released*, *unreleased commits*.
- **How many checks are fine, and which** (SPECS §5.1, §5.2): beside every commit's and pull
  request's ring, *4/5*; under the pointer, each check with its job, its workflow and its state,
  linked to its run — read when the pointer rests on the ring, one query for that commit.
- **A failure is a filled square with rounded corners**, a pass a filled dot: no more struck circle.
- **The site signed in with a token** (SPECS §2.3): with no token kept, the site is a sign-in and
  nothing else — the mark, one field, *Create a token* — and a token pasted is sent at once. It is
  checked with GitHub, kept in the browser, and the engine runs in the page — the board, the inbox,
  the actions, as the desktop app has them; Tree reads histories through GitHub's API; no webhooks,
  no Bioconductor in a tab. *Sign out* forgets it and shows the sign-in again. `npm run check:site`
  signs the built site in, in Chromium, against a fake GitHub that answers as GitHub's CORS does.
- **The actions** (SPECS §3.8), each confirmed in a dialog that says what will happen and done by
  the engine: re-run a run's failed jobs, cancel a run, start a workflow by hand with the inputs its
  file declares, approve and merge a pull request (the methods its repository allows, a caution
  when its checks failed or nobody approved it), mark a notification read (a second click) or all
  of them; the engine checks each again, and the parts it moved are polled at once. Over IPC as a
  sixth call, over `ght serve` as `POST /api/act`; the demo does to its board what GitHub would.
- **Running is gold-brown** (#936921; #b39664 in the dark) instead of chromokit's violet, and a
  view's own toggles stand apart; a card's workflows share their columns, so their strips of runs
  line up whatever their times say.
- **Refresh on `⌘R`, the theme on `⌘T`**: `r` and `t` are the issues and the releases now; the
  desktop app's window reload moves to `⇧⌘R`.
- **Package filters** (SPECS §5.4): PyPI, Bioconductor and bioconda beside the owners, each with its
  mark, several at once — a repository stays when it has a package on any of those lit.
- **The full-window Tree** (SPECS §6.6, `g`, or the button beside Tree's heading): the selected
  repository's history over the columns and the board — a bar with the repository, a filter and the
  working clone's branch, fetch, pull and push; a row per commit with its lanes, what points at it,
  its subject, checks, author, age and short SHA, which a click copies whole; the commit chosen read
  whole at the side, its files and what changed in each; a right-click menu on commits and names.
  `Esc` closes it.
- **Working clones** (SPECS §3.9) in a folder chosen in Settings (the desktop app's folder dialog,
  or a path): made and deleted whole from the full-window Tree, and there ght switches, makes,
  renames and deletes branches (on GitHub too, confirmed, never the default one), merges,
  cherry-picks and reverts — a stop on conflicts shown with its files, each resolved to a side or by
  hand, then continued or aborted — tags, resets, stashes, stages, discards and commits as you, and
  fetches, pulls (fast-forward only) and pushes once confirmed, **never forced**. git runs with none
  of your configuration and nothing interactive, the token to github.com alone; every operation is
  checked again by the engine. The desktop app's bridge has a seventh call, the folder dialog.
- **A commit inspected** (SPECS §3.10, §6.7; Enter or a double click on a commit in the full-window
  Tree, *browse the changes*, or a file's name at the side): every file the commit changed — read
  from the working clone when it has the commit, unpushed ones too, else from every page GitHub
  lists, up to 3,000 files — as a tree you can filter, and each file's diff: unified or side by
  side, the words that changed marked, the code coloured as its language is (highlight.js, loaded
  the first time), the lines between hunks shown twenty at a time or all, whitespace set aside on
  request, long lines wrapped, an image shown before and after. `j` `k` move between files, `]`
  `[` between hunks, `u` `s` `w` lay it out, Escape goes back to the history.
- **The selection drawn by the rest stepping back** (SPECS §10): every other card at half its
  opacity, the selected one as it is, a folded metarepo standing for its selected member; a card
  brought into view lifts for a moment instead of glowing blue; Escape, and the board is whole again
  with no mark left.
- **A branch's name goes to the repository at that branch** (`/tree/<branch>`), on the cards, in
  Tree and in Triage; a branch picked in a card's dropdown is drawn at once.
- **The grip works in every order**: a drag started in another order brings your order back first.
- **The demo** on recorded data, moving, for the development page (`?demo`), the gallery and the
  tests (SPECS §2.2); no build has it.
- **The desktop app** (SPECS §9.1): Electron 43.7.9, the engine in the main process, a sandboxed
  window on its own `app://` scheme; macOS `.dmg` and `.zip` for Apple silicon and Intel.
- **`ght serve`** (SPECS §9.2): the same engine behind a local server, for a browser tab.
- **Versions** (SPECS §8): the site on Pages, every push kept at `v/<commit>/`, every pull request
  previewed at `pr/<number>/`, About → *Run build*; releases by `npm version`, building the macOS
  app into a draft release.
