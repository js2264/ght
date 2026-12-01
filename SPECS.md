# ght — specification

ght (*GitHub tracker*) is a board of the GitHub repositories one person maintains: one card per
repository, three views of the same cards — **commits**, **pull requests**, **Actions** — kept
current as things happen, and a link from every name on screen to where it is on GitHub. It is a
desktop app for macOS first, the same page served to a browser by `ght serve`, and a demo on GitHub
Pages.

This document is the contract. A change that alters behaviour changes the section that governs it,
and CHANGELOG.md's Unreleased list, in the same commit (CLAUDE.md).

## 1. Constraints

1. **The token is `gh`'s.** ght never asks for a token, never stores one, and never lets one reach
   a page: it runs `gh auth token` in the process that talks to GitHub (§3.1).
2. **The page never talks to GitHub.** Every request is made by the engine, in Node — the desktop
   app's main process or `ght serve` — and the page receives plain data (§2).
3. **Polling costs nothing when nothing changed.** Every REST poll is conditional (§3.2), so the
   budget is spent on change, not on time.
4. **chromokit's look and rules.** Every colour is a `--cx-*` token and means one thing; a state is
   never colour alone; nothing on screen is under 11 px (§10, `test/sizes.test.ts`).
5. **Links out, not a client.** ght shows where things are and sends the reader to GitHub to act.
   The few actions step 5 adds (§11) are confirmed and done through the same engine.
6. **Nothing names its owner in code.** Which owners are tracked is configuration (§3.4); the code
   would track anybody's.

## 2. Sources

What the views draw is a `Snapshot` (`src/model.ts`): the engine's status, a `RepoState` per
repository, and the two queues. After the first snapshot, changes arrive one at a time — a
repository's state replaced whole, a repository dropped, the queues, the status — and the page
applies them to its copy (`src/engine/client.ts`). The views cannot tell where the data came from.

### 2.1 GitHub, through gh

In the desktop window the engine runs in the main process and the page mirrors it over IPC
(`electron/preload.ts`); in a page `ght serve` handed out, the page mirrors it over HTTP and an
event stream (`node/serve.ts`). `src/app/connect.ts` picks the source once, at start, by the build
the page belongs to.

### 2.2 The demo

The site, its archived copies and its pull request previews are on GitHub Pages, which runs no
process that could hold a token. They run the demo (`src/demo/`): the **names** of real public
repositories of js2264 and koszullab, so the board reads as it will on the desktop, with **made-up
activity** under them — commits, branches, pull requests, runs — that moves as the real thing does:
runs tick through their jobs and finish, pushes land and start workflows, Dependabot opens pull
requests, reviews arrive. The status bar and About say it is sample data. No private repository is
named, because the demo is published, and no avatar is fetched.

`?still` stops the simulation and `?now=<ISO>` fixes the clock, so a picture comes out the same
twice (`scripts/ui-gallery.mjs`).

## 3. The engine

`src/engine/sync.ts`, shared by both hosts through `node/start.ts`.

### 3.1 The token

`node/token.ts` finds `gh` — on the PATH, then where Homebrew and the usual installers put it,
then by asking a login shell, since an app opened from the Dock does not inherit a terminal's
PATH — and asks it for the token each time ght starts. `GHT_TOKEN`, `GH_TOKEN` and `GITHUB_TOKEN`
win, for a machine without `gh`. Without a token the engine says why (*run gh auth login*), and a
refresh asks `gh` again: nothing needs restarting.

### 3.2 The two APIs

- **REST, always conditional.** Every GET carries the ETag of the last answer to the same URL; an
  unchanged answer is a 304, which GitHub does not count against the hourly budget
  (`src/engine/github.ts`).
- **GraphQL, only on change.** A branch's commits with their check rollups, and each pull request's
  review decision, mergeability and checks, are one query each per repository — sent only when a
  conditional REST poll said something changed.

What each part polls:

| part | the poll (REST, conditional) | the detail, on change |
| --- | --- | --- |
| branches | `/repos/{o}/{r}/branches` | GraphQL: the twelve most recently moved branches and the default one, each with its ten latest commits, their checks, and how far ahead and behind the default branch it is |
| pulls | `/repos/{o}/{r}/pulls?state=open` | GraphQL: every open pull request's review decision, mergeability, checks, size, labels |
| runs | `/repos/{o}/{r}/actions/runs` | — the list is the data |
| jobs | `/repos/{o}/{r}/actions/runs/{id}/jobs`, for a running run | — |
| workflows | `/repos/{o}/{r}/actions/workflows` | — |

A run that starts or finishes marks its repository's commits and pull requests stale, because their
check rollups moved with it; a detail that failed to be read stays owed, so a following free 304
does not hide it. Every response's rate headers keep the budget current without asking.

Discovery lists each owner's repositories every ten minutes; the queues (§5.2) are two searches
every two minutes. Four requests run at once at most.

### 3.3 The cadence

Each part of each repository is polled on its own clock, set by the repository's **tier**
(`src/engine/schedule.ts`):

| tier | when | runs | branches, pulls |
| --- | --- | --- | --- |
| hot | a workflow running or queued in it, or the reader has it selected | 10 s | 15 s, 30 s |
| active | something happened in the last week | 1 min | 1 min |
| warm | in the last three months | 5 min | 5 min |
| cold | longer ago, or archived | 30 min | 30 min |

Every clock is offset by a fixed jitter per repository, so forty repositories do not poll in the
same second. Below a quarter of a budget every interval doubles, below a tenth it is six times as
long, and below two per cent polling waits for the budget to refill.

### 3.4 The configuration

`~/.config/ght/config.yml` (`XDG_CONFIG_HOME` moves it, `GHT_CONFIG` names it):

```yaml
owners:        # every repository you can see of each owner
  - js2264
  - koszullab
include:       # more repositories, from owners not tracked whole
  - Bioconductor/Contributions
exclude:       # repositories left out
  - js2264/old-thing
```

Written the first time ght runs, with the signed-in login alone. `--owner` and `GHT_OWNERS`
override the owners for one run. An owner that cannot be listed — an organisation restricting what
an OAuth app may see — costs that owner's cards and a line in the status, not the others'.

## 4. Repositories

Every repository of every configured owner is tracked: forks too (shown with their parent, and
linked to it), archived ones too (left off the board by default, listed in the drawer).

### 4.1 Recency

A repository's **activity** is the latest of its last push, its newest branch's commit, the last
update to an open pull request and its newest run. The drawer and the board order by it, newest
first, and the cadence (§3.3) is measured from it.

## 5. The board

One card per repository, the **same cards in every view**, in one order: the views change what a
card says, never which cards there are or where they stand (until a view's own filter hides some).
The head of a card is what the repository is — owner and name, fork of what, private, archived,
*live* while a workflow runs — and a stripe along its top is the state of its default branch:
its newest commit's checks and each workflow's latest run there, the worst of them.

A card is rebuilt only when its repository's state changed; a card that changed while on screen
glows for a moment. Every name on a card is a link to it on GitHub, in a new tab (in the desktop
app, the system browser).

### 5.1 Commits (`c`)

The latest commits of one branch — each with its checks' ring, its short SHA, its headline, its
author and its age — and a dropdown of every branch read. **The branch shown first is the one that
moved most recently**: the default branch on a quiet day, the feature branch on a busy one. Picking
another keeps it for that card until the app reloads. Under the list, the other branches that moved
lately, each with how far ahead and behind the default branch it is, linked to the comparison.

### 5.2 Pull requests (`p`)

Every open pull request — its checks, number, title, author, review state (approved, changes
requested, waiting for review, draft), conflicts, size and comments — people's first, newest first.
The bots' (Dependabot's above all) are **folded into one line** per repository saying how many and
how their checks stand, and open into the list. Merged and closed pull requests are never fetched.

At the head of the view, two cards that are not a repository, **the queues**: *review requested
from you*, anywhere on GitHub, and *your pull requests elsewhere* — open, yours, in repositories ght
does not track, such as the upstream of a fork.

### 5.3 Actions (`a`)

Every run going now, on any branch, with its jobs counted and its clock running; then one row per
workflow with the strip of its last runs **on the default branch**, oldest to newest; then the
latest runs on every other branch. Logs stay on GitHub: every ring is a link to its run.

### 5.4 The top bar

Each view's own filters and viewing options, kept per view: a filter box (`/`), the owner, forks
and archived repositories on or off; then the view's own — the branch strip and the bots' commits
(commits), only repositories with something open, drafts, the bots folded (pull requests), only
repositories with a workflow, the default branch only (Actions); and the order — most recent
first, by name, failing first — compact cards, and a refresh. Toggles are lit when on and plain when
off; nothing live is dimmed.

## 6. The window

A header, a body, a status bar. The body is chromosomix's: the board in the middle, two columns on
each side that the board gives way to, and a drawer that floats over the left edge.

### 6.1 The drawer (`\`)

Every tracked repository, **one section per owner** in the configuration's order, the most recently
active first in each, each row with its default branch's state, its running workflows and its open
pull requests. A **drawer**, not a column: it floats over the board with a shadow, is resized by its
inner edge, closes on Escape, and takes neither the keyboard nor a click outside it, so the board
stays live behind it. A row selects its repository and brings its card into view.

### 6.2 The columns (`1` `2` `3` `4`)

Two on the left and two on the right, on the digit row in the order they stand, matched by the
key's place (AZERTY's `&` is the `1`). chromosomix's columns: named, with their key beside the
name; folded to a strip that stands a named tab on its edge, which is how a folded column is found
again; resized by the inner edge, a double-click putting the default back; fold and width kept as
preferences.

- **3 — Tree**: the selected repository's branches against the default one. Step 3 makes it the
  full commit graph.
- **4 — Repository**: the selected repository at a glance, and the way to each part of it on GitHub.
  Step 3 makes it everything GitHub, PyPI, Bioconductor and bioconda say.
- **1 and 2 — reserved**, and each says what it is held for until it is decided: *triage* — what
  needs you, across every repository — and *health* — every repository on one line.

### 6.3 The status bar

One line: where the data comes from and whether it is live, when it last synced; then what is
running, what is failing, the open pull requests, the repositories, the API budget and the build.
Each item opens a panel on hover with the rest. Step 4 adds the inbox and the activity feed.

### 6.4 Words and keys

A key is printed on the control it presses — in its tooltip, beside a column's name, on a view's
tab. Button labels are lowercase. A hint is one sentence. One word per thing: a **repository**, its
**card**, a **run** of a **workflow**, a **pull request**.

## 7. Keys

| key | does |
| --- | --- |
| `c` `p` `a` | commits, pull requests, Actions |
| `\` | the repository drawer |
| `1` `2` `3` `4` | fold or open a column |
| `j` `k` | the next or previous card |
| `o` | the selected repository on GitHub |
| `/` | the filter box |
| `r` | ask GitHub about everything now |
| `t` | the theme |
| `⌘K` / `Ctrl+K` | the command palette: every command and every repository |
| `?` | the keys |

Letters and digits answer when no field has the keyboard; a chord answers everywhere. The command
registry (`src/ui/commands.ts`, `App.commands`) is the one list the palette, the shortcuts dialog
and the key handler read.

## 8. Versions

chromosomix's scheme (docs/deploy.md):

- **The site** at the root of GitHub Pages is the newest build of `main`, on the demo.
- **Every push to main** is also kept at `v/<commit>/` — the last twenty, every release for ever
  (also at `v/<tag>/`), and the oldest build of each version — on the `pages-archive` branch.
- **Every pull request** from a branch of the repository is previewed at `pr/<number>/`, replaced on
  every push, removed when it closes, announced by one comment on the pull request.
- `versions.json` lists them; **About → Run build** offers every one, the previews in a group of
  their own; an archived build or a preview says so in a bar across the foot of the window.
- **A release** is `npm version`, which tests, names the changelog section and tags;
  `git push --follow-tags` publishes the tag's build for ever and builds the macOS app, attached to a
  draft release.

Every build is stamped with its version, its commit and the commit's date (`src/version.ts`).

## 9. Targets

One source, read four ways by four Vite configurations: the site, the pinned copies, the desktop
renderer, the server's page.

### 9.1 The desktop app

Electron, pinned exactly (the same version as chromosomix's). The engine runs in the main process;
the window is sandboxed and isolated, served from its own `app://ght/` scheme with a
Content-Security-Policy, and given four calls over IPC: the snapshot, a refresh, the selection, the
changes. A link opens in the system browser. Built for macOS as a `.dmg` and a `.zip`, Apple silicon
and Intel, signed ad hoc: the first launch is a right-click and Open.

### 9.2 `ght serve`

The same engine behind an HTTP server on 127.0.0.1, for a browser tab: `/api/snapshot`,
`/api/events` (server-sent events, opening with a whole snapshot), `/api/refresh`, `/api/focus`. It
answers only its own `Host`, a POST must be JSON, and no response carries a CORS header. Serving
other machines needs a login in front of it, and is not done.

## 10. Look

chromokit's tokens and components (`--cx-*`, `.cx-ring`, `.cx-badge`, `.cx-chip`, `.cx-kv`…) with a
bolder dashboard on top: the default branch's state as a stripe along each card's top, a running
workflow's stripe and dot that move, a glow on a card that changed, a lift under the pointer, a
dotted board. **Each colour means one thing**: `--cx-state-*` what a job is doing (with the ring's
shape and its word, never colour alone), `--cx-ok` / `--cx-warn` / `--cx-danger` an outcome
(approved, changes requested, conflicts), `--cx-accent` what can be acted on and what is selected,
the plot series to tell people apart in a monogram. Light and dark, by the system or by choice.

## 11. What comes next

One pull request per step, in this order:

1. **This one**: the engine and the live stream, the window, the three views and their cards, the
   keys, the desktop app, the versions.
2. The board by hand: cards dragged into an order of their own, **metarepos** — a frame holding
   related repositories, folding into one summary card, made by dropping one card on another, with
   a merged timeline in the side columns — the configuration written from the app, more filters.
3. Column 4 with everything GitHub, PyPI, Bioconductor and bioconda say; column 3 as the full commit
   graph, from a local history-only clone.
4. The status bar's inbox (notifications) and activity feed; webhook forwarding (`gh webhook
   forward`) for instant updates where you administer the repository.
5. The Issues and Releases views (their keys decided then: `r` is already refresh), and the
   actions: re-run failed jobs, cancel a run, start a manual workflow, mark notifications read,
   approve and merge — each confirmed.
