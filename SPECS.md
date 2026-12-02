# ght — specification

ght (*GitHub tracker*) is a board of the GitHub repositories one person maintains: one card per
repository, five views of the same cards — **commits**, **pull requests**, **Actions**,
**issues**, **releases** — kept current as things happen, and a link from every name on screen to where it is on GitHub. It is a
desktop app for macOS first, the same page served to a browser by `ght serve`, and a site on GitHub
Pages that asks for a GitHub token before it shows anything.

This document is the contract. A change that alters behaviour changes the section that governs it,
and CHANGELOG.md's Unreleased list, in the same commit (CLAUDE.md).

## 1. Constraints

1. **The token is `gh`'s.** ght never asks for a token, never stores one, and never lets one reach
   a page: it runs `gh auth token` in the process that talks to GitHub (§3.1). The one exception is
   the site, which has no process to run gh in: there the reader gives it a token of their own, and
   it shows nothing until given one; it keeps the token in the browser (§2.3).
2. **The page never talks to GitHub.** Every request is made by the engine, in Node — the desktop
   app's main process or `ght serve` — and the page receives plain data (§2). On the site signed in
   with a token, the same engine runs in the page (§2.3).
3. **Polling costs nothing when nothing changed.** Every REST poll is conditional (§3.2), so the
   budget is spent on change, not on time.
4. **chromokit's look and rules.** Every colour is a `--cx-*` token and means one thing; a state is
   never colour alone; nothing on screen is under 11 px (§10, `test/sizes.test.ts`).
5. **Links out, not a client.** ght shows where things are and sends the reader to GitHub to act.
   The few actions step 5 adds (§11) are confirmed and done through the same engine. Forwarding
   webhooks (§3.7), once the configuration asks for it, puts a webhook on each repository forwarded,
   through gh, for as long as ght runs. Working clones (§3.9) are git in a folder the reader chose:
   what reaches GitHub from them is confirmed first, and a push is never forced.
6. **Nothing names its owner in code.** Which owners are tracked is configuration (§3.4); the code
   would track anybody's.

## 2. Sources

What the views draw is a `Snapshot` (`src/model.ts`): the engine's status, a `RepoState` per
repository, the two queues, the board as the reader arranged it (§5.5), the selected
repository's history (§3.6) and working clone (§3.9), and your inbox (§6.3). After the first
snapshot, changes arrive one at a time — a repository's state replaced whole, a repository
dropped, the queues, the status, the arrangement, the history, the working clone, the inbox — and
the page applies them to its copy
(`src/engine/client.ts`). The views cannot tell where the data came from.

The page sends back four things: a refresh, the selection (§3.3), a change to the configuration
(§3.4) — the arrangement, the owners, the repositories included and left out, how many have their
webhooks forwarded, the folder for working clones — which the engine checks as it checks the file,
keeps, and sends to every page as a change; and an action (§3.8, §3.9), which the engine checks,
does, and answers with what happened.
The page draws its own arrangement at once, without waiting for the answer.

### 2.1 GitHub, through gh

In the desktop window the engine runs in the main process and the page mirrors it over IPC
(`electron/preload.ts`); in a page `ght serve` handed out, the page mirrors it over HTTP and an
event stream (`node/serve.ts`). `src/app/connect.ts` picks the source once, at start, by the build
the page belongs to.

### 2.2 The demo

The demo (`src/demo/`) is the development page's: `npm run dev` with `?demo`, or `?still` (below).
The gallery and the window's tests run on it, and nothing else does: no build has it — not the
site's, nor the desktop app's, nor `ght serve`'s. `import.meta.env.DEV` keeps it out of
`src/app/connect.ts` in a build, and the build drops its modules (`vite.config.ts`). It shows the
**names** of real public repositories of js2264 and koszullab, so the board reads as it will on the
desktop, with **made-up activity** under them — commits, branches, pull requests, runs — that moves as the real thing does:
runs tick through their jobs and finish, pushes land and start workflows, Dependabot opens pull
requests, reviews arrive. The status bar and About say it is sample data. No private repository is
named, because the demo's pictures are published with every pull request, and no avatar is
fetched. The demo's arrangement opens with
two metarepos, one open and one folded, and what the reader arranges is kept in the browser; its
owners and repositories are fixed. Its repositories' facts, packages and histories are made up too
(`src/demo/facts.ts`, `src/demo/graph.ts`): versions, downloads and builds are sample numbers, and
a history agrees with its card — the default branch's newest commits, each branch forked as far
back as it is behind, each open pull request at its branch's head — with a published site's
`gh-pages` here and Bioconductor's `RELEASE_*` branches there, hidden by the same rule as on the
desktop. Its inbox is made up on the same repositories and agrees with the board — the reviews
asked of you are the queue's, a workflow that fails on a default branch arrives in it, Dependabot's
new pull requests too, and now and then one is read and leaves (`src/demo/inbox.ts`); its webhooks
are said to be live on the repositories of yours that moved last, and the panel says it is a
sample. Its activity feed is read off its board like the desktop's (§6.3).

`?still` stops the simulation and `?now=<ISO>` fixes the clock, so a picture comes out the same
twice (`scripts/ui-gallery.mjs`).

### 2.3 The site, signed in

GitHub Pages runs no process that could hold a token, so the site asks the reader for one before
anything else. With no token kept, the page is **the sign-in** and nothing else (`src/ui/SignIn.ts`):

- ght's mark, and one field for the token;
- *Create a token*: GitHub's form for a classic token with gh's scopes (`repo`, `read:org`,
  `workflow`), filled in. A fine-grained token works too, but GitHub shows notifications only to a
  classic one;
- *Kept in this browser.*

A token pasted whole is sent at once; one typed is sent on Enter. GitHub is asked whose it is
(`/user`). A refusal is said in a few words — *That is not a GitHub token.*, *GitHub refused this
token.*, or why GitHub could not be reached — and the field shakes once. Accepted, the token is
kept and the page opens again, signed in.

It is **kept in this browser** (`localStorage`), where every page of the origin can read it — the
reader's other Pages sites, this site's previews — so the site and its previews open signed in.
**Sign out** (About, the palette) forgets it, with the board and the lists kept beside it, and the
page is the sign-in again.

Signed in, the engine the desktop app runs in its main process runs in the page. It uses the
browser's `fetch`, called as a plain function, as a browser requires (`unbound`,
`src/engine/github.ts`), and sends only the headers a cross-origin preflight lets through (no user
agent, no API version). What it cannot do there, it says:

- **No webhooks**: forwarding them takes gh (§3.7).
- **No clone**: Tree reads the history through GitHub's API instead (`src/engine/remote-history.ts`)
  — the refs, judged by the same rule (§3.6), then the commits of the drawn ones in one query, the
  default branch's 120 newest and 30 of each other, fifteen refs at most — a few GraphQL points each
  time the selection, its branches or its pull requests move.
- **No Bioconductor**: its pages say nothing of other origins, so a tab may not read them; its
  package is listed with that sentence. The other registries are asked without conditions, which
  would need a preflight they do not answer: the browser's own cache asks instead.
- **The configuration** — the owners, the lists, the board — is kept in the browser beside the
  token, and Settings says so.

`?demo` and `?still` are the development page's (§2.2); the site has no demo to show.
`scripts/site-check.mjs` (`npm run check:site`, run in CI) opens the site's build in Chromium,
against a fake GitHub that answers as GitHub's CORS does. It checks that the page is the sign-in
alone, that a refused token is said so, that a pasted one ends on a board with Tree, Issues and
Releases drawn, that every request is one a tab may send, and that signing out comes back to the
sign-in.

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
| branches | `/repos/{o}/{r}/branches` | GraphQL: the twelve most recently moved branches and the default one, each with its ten latest commits, their checks and how many of them are fine of how many (counted by state, one context each), and how far ahead and behind the default branch it is; a commit's checks one by one only when its ring is pointed at (§5.1) |
| pulls | `/repos/{o}/{r}/pulls?state=open` | GraphQL: every open pull request's review decision, mergeability, checks, size, labels; and the six most recently closed or merged |
| runs | `/repos/{o}/{r}/actions/runs` | — the list is the data |
| jobs | `/repos/{o}/{r}/actions/runs/{id}/jobs`, for a running run | — |
| workflows | `/repos/{o}/{r}/actions/workflows` | — |
| issues | `/repos/{o}/{r}/issues?state=open` and `?state=closed` (the ten updated last), pull requests left out | — the lists are the data |
| releases | `/repos/{o}/{r}/releases` (the six latest) | GraphQL, once the latest release or the default branch's head moved: the commits the default branch holds since that release (the tag's ref compared with it) |
| info | — | GraphQL, once the repository was pushed to since it was last read (discovery's list carries `pushed_at`), or a webhook said a release or a tag moved (§3.7): its topics, licence, languages, counts, latest release, and the files that name its packages (§3.5) |

A run that starts or finishes marks its repository's commits and pull requests stale, because their
check rollups moved with it; a detail that failed to be read stays owed, so a following free 304
does not hide it. Every response's rate headers keep the budget current without asking.

Discovery lists each owner's repositories every ten minutes; the queues (§5.2) are two searches
every two minutes. **The inbox** (§6.3) is `/notifications` — your unread notifications, the fifty
newest, conditional like every other poll — once a minute, or as much less often as GitHub's
`X-Poll-Interval` asks. GitHub shows notifications only to an OAuth token with the `notifications`
or `repo` scope, which is what `gh auth login` gives; a fine-grained token or an app's is refused,
and the inbox says why and is asked again ten minutes later, while the rest stays live. Four requests run at once at most; a repository's info is read with what that
leaves, after the parts above.

### 3.3 The cadence

Each part of each repository is polled on its own clock, set by the repository's **tier**
(`src/engine/schedule.ts`):

| tier | when | runs | branches, pulls |
| --- | --- | --- | --- |
| hot | a workflow running or queued in it, or the reader has it selected | 10 s | 15 s, 30 s |
| active | something happened in the last week | 1 min | 1 min |
| warm | in the last three months | 5 min | 5 min |
| cold | longer ago, archived, or off the board (§5.5) and not selected | 30 min | 30 min |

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
webhooks: 6    # how many of the repositories you administer have their events forwarded (§3.7); 0: none
clones: ~/Code/ght   # the folder working clones are made in (§3.9): absolute, or under ~; none until chosen
```

Below them, the board as arranged in the app (§5.5), which ght writes and a person may edit:

```yaml
board:
  idleMonths: 6          # what nobody placed is on the board if it moved in this many months; 0: always
  order: [meta:HiCverse, koszullab/metaTOR]
  hidden: [js2264/old-thing]
  metarepos:
    - name: HiCverse
      folded: false
      repos: [js2264/HiCExperiment, js2264/HiContacts]
  maskedBranches: [gh-pages, pages, pages-archive, RELEASE_*, dependabot/*, renovate/*]   # §3.6
  maskBotBranches: true
  branches:
    js2264/HiContacts: { shown: [RELEASE_3_22], hidden: [] }
```

Written the first time ght runs, with the signed-in login alone, and again whenever the app changes
it — a drag, a metarepo, a repository put on or off the board, a branch of a history shown or
hidden, **Settings** (`,`): the owners, the repositories included and left out, the webhooks, the
months, the branches hidden by default, the folder for working clones (the desktop app offers the
system's folder dialog). `webhooks` and `clones` are written once they are asked for, so a file
that never named them stays without them. The app changes its own keys **in place**: a
comment written in the file and a key ght does not know stay where they were. A burst of changes —
a drag of five cards — is one write, through a temporary file, so a crash never leaves half a file.
Whatever comes from a page is checked as the file is: an owner is a GitHub login, a repository is
`owner/name`, the rest is dropped. A change to the owners or to either list is acted on at once:
the owners are listed again, and what is no longer tracked leaves the board.

`--owner` and `GHT_OWNERS` override the owners for one run (the file keeps its own). An owner that
cannot be listed — an organisation restricting what an OAuth app may see — costs that owner's cards
and a line in the status, not the others'.

### 3.5 The registries

What PyPI, Bioconductor and bioconda say of the packages a repository publishes
(`src/engine/registries.ts`), for the Repository column and Triage (§6.2).

**Which packages** a repository's own files say (`src/engine/packages.ts`): a Python project's
name in `pyproject.toml` (`[project]`, or `[tool.poetry]`), `setup.cfg` or `setup.py`; an R
package's in `DESCRIPTION`, a Bioconductor one when it has `biocViews`. Each is looked for on its
registry and on bioconda, under the name bioconda gives it (the Python name in lower case,
`bioconductor-<name>`); a registry that does not have it answers 404 and the package is not shown.
A fork publishes nothing of its own.

| registry | what is read | from |
| --- | --- | --- |
| PyPI | the latest version, when it was uploaded, the Pythons it installs on; the last 30 days' downloads | `pypi.org/pypi/<name>/json`; `pypistats.org/api/packages/<name>/recent` |
| Bioconductor | the release and devel versions, each one's build, the years in Bioconductor, the rank by downloads, the last whole month's downloads | the build indexes (`checkResults/{release,devel}/bioc-LATEST/meat-index.dcf`), the badges under `bioconductor.org/shields/`, `packages/stats/bioc/<name>/<name>_stats.tab` |
| bioconda | the latest version, when it was first uploaded, every build's downloads | `api.anaconda.org/package/bioconda/<name>` |

Read by the engine, never by the page, and never with GitHub's token. Every request is
conditional where the registry allows it, and an answer is parsed once. Each repository's packages
are asked about every hour while it is active, every six hours when it is quiet, every quarter of
an hour while it is selected, at once when its files name a new one, and on a refresh; two requests
at most at once. A registry that cannot be reached keeps what it said last, and says so.

### 3.6 The history

The Tree column draws the selected repository's whole history (§6.2) from a clone of its own that
the engine keeps (`node/history.ts`): **bare and history-only** (`git clone --bare
--filter=tree:0` — commits, no file and no directory, a few megabytes for years of history), in
ght's cache directory (`~/Library/Caches/ght/history` on a Mac, `$XDG_CACHE_HOME/ght` elsewhere,
`GHT_CACHE` to move it), never in a working copy of the reader's.

- **When.** A repository is cloned the first time it is selected and has stayed selected for 0.4 s
  (walking the board with `j` clones nothing on the way), fetched every time after, again when its
  branches or its open pull requests move while it is selected, and on a refresh. Each repository
  is read on its own; git runs twice at once at most.
- **What.** Its branches, its tags and the heads of its open pull requests (`refs/pull/<n>/head`),
  those of closed ones let go. The refs are read first, with `git for-each-ref`, each with the
  author of its newest commit; then the newest 300 commits of the **drawn** ones (below), with `git
  rev-list --date-order`, given the refs on its standard input (a fork can have thousands; unlike
  `git log`, `rev-list` reads no tree). A tag draws nothing of its own: it marks the commits the
  drawn branches bring.
- **Which branches are drawn** (`src/branches.ts`). The default branch, always. Then, a branch
  shown or hidden by hand in this repository stays so (`board.branches` in the configuration).
  Otherwise the rule: a branch whose name matches one of the board's patterns (`maskedBranches`:
  `gh-pages`, `pages`, `pages-archive`, `RELEASE_*`, `dependabot/*`, `renovate/*`,
  `pre-commit-ci*`, `release-please--*`, `changeset-release/*`, `create-pull-request/*`,
  `gh-readonly-queue/*`, `snyk-*` until changed in Settings; `*` is any run of characters, case is
  ignored) is hidden, and so is one whose newest commit a bot made (`maskBotBranches`). An open
  pull request goes with its head branch; one from a fork is always drawn. A change to what is
  drawn reads the history again from the clone, without fetching.
- **How git runs.** Found like `gh` (§3.1) — on a Mac never through the stand-in `/usr/bin/git`
  that asks to install the developer tools — and 2.33 or newer. With nothing of the user's
  configuration (no global or system file: a `url.insteadOf` there could turn the URL into SSH),
  no prompt, no credential helper, no lazy fetch. The token goes to github.com only, as an HTTP
  header set in git's environment: never on a command line, never written into the clone.
- **What the page sees.** The history as plain data (`Graph`, `src/model.ts`): `cloning` with how
  far, `fetching` with the commits already read, `ready`, or `failed` and `unavailable` with why;
  the commits drawn, and every branch, drawn or not, and why.

### 3.7 Webhooks

Polling hears of a change at the next poll: within seconds while a workflow runs, up to half an
hour for a quiet repository. GitHub tells a **webhook** at once, and where you **administer** a
repository (discovery's list says so: `permissions.admin`), gh's webhook extension —
`gh webhook forward`, installed with `gh extension install cli/gh-webhook` — can bring its webhooks
to ght (`node/hooks.ts`).

- **Which.** None until the configuration says how many (`webhooks`, §3.4; **Settings** → *instant
  updates*; twenty at most): then the repositories you administer that are on the board and not
  archived, the most recently active first, chosen again after each discovery and whenever the
  board or the number changes.
- **How.** One `gh webhook forward --repo=<owner/name> --events=…` per repository, with ght's token
  in its environment (never on its command line) — `push`, `create`, `delete`, `pull_request` and
  its reviews and comments, `issue_comment`, `workflow_run`, `workflow_job`, `check_suite`,
  `status`, `release`. Given no `--url`, the extension writes each payload to its standard output,
  so ght opens no port and runs no server: the payloads come up the pipe from the process ght
  started. The extension puts a webhook on the repository while it runs; each forward runs in a
  process group of its own, stopped with gh and the extension together when ght quits or lets the
  repository go. One that stops by itself — the forwarding service gone, *you do not have access to
  this feature* — says why, and is started again after half a minute, then longer, up to every
  half hour.
- **What a delivery does.** It names the parts to poll **now** (`src/engine/hooks.ts`): a push the
  branches; a pull request, a review or a comment on one the pull requests; a run or a job the runs;
  a check suite or a status the branches and the pull requests; a release or a tag the info. What
  only the detail holds — a review decision, a commit's checks — is read even if the list answers
  304. A delivery never replaces a poll: the poll, conditional as ever, reads what changed, so a
  dropped event costs only the wait for the next poll, and nothing on screen comes from a payload.
  A payload for another repository than the forward's is not believed.
- **Where it cannot be done** — no `gh`, no extension — the status bar says so and how to fix it,
  and a refresh asks again.

### 3.8 The actions

What a maintainer does from a card, done by the engine through the same token
(`src/engine/sync.ts` `act`), each **confirmed** on the page first in a dialog that says what will
happen and has the one button that does it (`src/ui/confirm.ts`):

| action | where | the request |
| --- | --- | --- |
| re-run the failed jobs | a workflow whose latest run failed, a failed run on another branch | `POST …/actions/runs/{id}/rerun-failed-jobs` |
| cancel a run | a run going now | `POST …/actions/runs/{id}/cancel` |
| start a workflow by hand | every workflow; its file is read first (one GraphQL query), and one without `workflow_dispatch` says it cannot be | `POST …/actions/workflows/{id}/dispatches`, on the branch picked, with the inputs its file declares — a box, a switch or a choice each, the required ones asked for |
| approve | an open pull request, not a draft | `POST …/pulls/{n}/reviews` (`APPROVE`, a comment if one was written) |
| merge | an open pull request, not a draft, not in conflict; the dialog offers the methods the repository allows (squash first where it may) and says when its checks failed, are running, or nobody approved it | `PUT …/pulls/{n}/merge` |
| mark read | a notification in the inbox: a second click on its mark confirms; *mark all read* has its dialog | `PATCH /notifications/threads/{id}`, `PUT /notifications` |

A row's actions are small buttons over its right edge, shown while the row is under the pointer
or has the keyboard; a pull request in the queues, which ght does not track, is acted on on GitHub.
**Checked again by the engine** (`src/engine/actions.ts`), whatever the page checked: a repository
ght tracks, numbers that are numbers, a ref that is a ref, at most ten inputs of strings. Then one
request, and the parts it moved are polled at once — what the cards say still comes from GitHub,
never from the action. The answer is said in a notice for a few seconds; a refusal stays in its
dialog, in GitHub's words, until it is read. The demo does what GitHub would have done to its
board, and says it is a sample.

### 3.9 Working clones

A **working clone** is an ordinary clone of a repository — every file there, `origin` GitHub, the
default branch checked out — in the folder the reader chose (§3.4), at `<folder>/<owner>/<name>`,
where an editor and a terminal can use it too. The full-window Tree (§6.6) makes one when asked
(*make a working clone*), shows the selected repository's, and does git's work in it. git runs where
the engine does — the desktop app's main process and `ght serve` (`node/working.ts`); a browser tab
has none, and says so; the demo makes one up (`src/demo/working.ts`).

**How git runs** (`node/git.ts`), as for the history (§3.6): none of the reader's configuration,
no prompt, no editor, no credential helper; the token sent to github.com only, as a header in
git's environment, never on a command line and never written into the clone. Arguments are a list
git reads, never a shell's line: a name after `--end-of-options` or as an option's value, a path
after `--`, a message on standard input. A commit is the reader's: the name and email their own git
configuration gives, else their GitHub login's (`<login>@users.noreply.github.com`). Commits are
not signed, since the configuration that would sign them is not read. One operation runs in a
clone at a time.

**What is read** — when the repository is selected, every ten seconds while it stays selected (its
files change outside ght), after every operation, and on a refresh: the branch checked out and how
far it is from what it follows on GitHub; the files staged, changed and in conflict (four hundred
listed, the rest counted); the branches here, GitHub's as the last fetch saw them, the tags and
the stashes; a merge, cherry-pick or revert stopped on its conflicts, or a rebase begun outside
ght; and the history — every branch here, GitHub's that the board's rule draws (§3.6), the commit
checked out — which the full-window Tree draws instead of the history-only clone's.

**What it does**, each operation one or two git commands, confirmed first where marked:

| operation | git | confirmed |
| --- | --- | --- |
| make the clone | `clone`, beside its place, moved in whole; marked as ght's (`.git/ght`) | |
| fetch | `fetch --prune --tags origin` | |
| pull | `pull --ff-only`: when both sides moved, it says so — merge, or rebase in a terminal | |
| push | `push origin refs/heads/<b>:refs/heads/<b>` (`--set-upstream` the first time): **never forced** | yes |
| switch | `switch <b>`; a branch only GitHub has, `switch --track origin/<b>` | |
| check out a commit | `switch --detach <sha>` | yes |
| make a branch, rename one | `switch --create` or `branch`; `branch --move` | the name |
| delete a branch here | `branch --delete`; `--force` only when asked, its commits then left to the reflog | yes |
| delete a branch on GitHub | `push origin --delete refs/heads/<b>`: never the default branch | yes |
| merge | `merge --no-edit <branch or tag>` into the branch checked out | yes |
| cherry-pick, revert | `cherry-pick <sha>`, `revert --no-edit <sha>`: a single commit, never a merge | yes |
| abort, continue | `<operation> --abort`; `<operation> --continue` (a merge: `commit --no-edit`) | abort |
| take a side of a conflict | `checkout --ours` or `--theirs`, then `add` | |
| tag, delete a tag, push a tag | `tag` (annotated with a message), `tag --delete`, `push origin refs/tags/<t>:refs/tags/<t>` | the push |
| reset | `reset --soft`, `--mixed` or `--hard` to a commit | yes |
| stash, apply, pop, drop | `stash push --include-untracked`, `stash apply`, `stash pop`, `stash drop` | the drop |
| stage, unstage, discard | `add`, `restore --staged`, `restore --source=HEAD --staged --worktree` (a new file: `clean`, `rm`) | the discard |
| commit | `commit --file=-` | |
| delete the clone | the folder, whole: only a clone ght made, only inside the folder | yes |

**Checked again by the engine** (`src/engine/working.ts`), whatever the page checked: a branch or a
tag is a name git takes and never an option, a commit is hexadecimal, a path is relative and
inside the clone — and one the clone lists as changed, for what stages or discards it — a message
is text. Nothing can ask for force: there is no field for it, and a refspec is built whole by the
host, never from what the page sent; GitHub refuses a push that does not fast-forward, and ght
says so in a sentence. A stopped operation is not a failure: the answer says how many files are in
conflict, and the window shows them. What reaches GitHub — a push, a branch or tag deleted or
pushed there — has the repository's branches, pull requests and releases asked about again, and its
history fetched.

### 3.10 A commit, read whole

For the full-window Tree's side and the commit inspected (§6.6, §6.7) — asked for when a commit is
chosen or inspected, never polled. Three questions the page sends the engine (`src/engine/sync.ts`
`act`): a commit (`commit`), one file's change in it (`diff`), a file as a commit left it (`blob`),
each **checked again** by the engine (`src/engine/actions.ts`): a repository ght tracks, a SHA of
40 to 64 hexadecimal digits, a path relative and inside the repository.

- **From the working clone**, when it has the commit — every commit made there, pushed or not, and
  every one fetched (`node/working.ts`): its message, author and committer (`git log -1`); every
  file it changed against its first parent, a root commit against the empty tree, renames found,
  with the lines each gained and lost (`git diff-tree -r -M`, `--numstat` and `--name-status`); a
  file's diff (`git diff --no-ext-diff -M -U3 <parent> <sha> -- <path>`, its old path too for a
  rename; over 4 MB, too large); a file's content (`git cat-file`; 2 MB at most).
- **From GitHub** otherwise: `GET /repos/{o}/{r}/commits/{sha}`, which lists 300 files a page,
  each with its diff, followed to the tenth page — 3,000 files, the inspector saying when there
  are more — and kept for the visit, the last twenty-four commits; a file with no diff there is
  binary, or a rename with nothing changed, or, when it gained or lost lines, too large for GitHub's
  API. A file's content is `GET /repos/{o}/{r}/contents/{path}?ref={sha}` (GitHub sends a megabyte
  at most this way).
- A file with a NUL in its first 8,000 bytes is **binary**, as git decides; a PNG, JPEG, GIF, WebP,
  SVG or icon is read as a picture, to be shown before and after.

## 4. Repositories

Every repository of every configured owner is tracked: forks too (shown with their parent, and
linked to it), archived ones too. What is **on the board** is the reader's choice, with a default
for what was never chosen (§5.5); every tracked repository is listed in the drawer either way.

### 4.1 Recency

A repository's **activity** is the latest of its last push, its newest branch's commit, the last
update to an open pull request and its newest run. The drawer and the board order by it, newest
first, and the cadence (§3.3) is measured from it.

## 5. The board

One card per repository on the board, the **same cards in every view**, in one order — the
reader's (§5.5): the views change what a card says, never which cards there are or where they stand
(until a view's own filter hides some, or another order is asked for a while).
The head of a card is what the repository is — owner and name, fork of what, private, archived,
*live* while a workflow runs — and a stripe along its top is the state of its default branch:
its newest commit's checks and each workflow's latest run there, the worst of them.

A card is drawn again only when its repository's state changed, and then patched in place rather
than replaced (§6.5); a card that changed while on screen glows for a moment. Every name on a card
is a link to it on GitHub, in a new tab (in the desktop app, the system browser).

### 5.1 Commits (`q`)

The latest commits of one branch — each with its checks' ring and how many are fine of how many
(*4/5*: passed, skipped or neutral, as GitHub's summary counts them), its short SHA, its headline,
its author and its age — and a dropdown of every branch read. **A ring under the pointer lists its
checks**, each with its job, its workflow and its state in words, linked to its run: read from the
engine when the pointer rests (one GraphQL query for that commit), kept while the ring says the
same, in a card the pointer can move into (`src/ui/checksCard.ts`). **The branch shown first is the one that
moved most recently**: the default branch on a quiet day, the feature branch on a busy one. Picking
another keeps it for that card until the app reloads. Under the list, the other branches that moved
lately, each with how far ahead and behind the default branch it is. A branch's name, here and
wherever it is drawn (Tree, Triage), goes to the repository at that branch on GitHub
(`/tree/<branch>`). A branch picked in the dropdown is drawn at once.

### 5.2 Pull requests (`w`)

Every open pull request — its checks (the ring, *4/5*, and the list under the pointer, as a
commit's), number, title, author, review state (approved, changes
requested, waiting for review, draft), conflicts, size and comments — people's first, newest first.
The bots' (Dependabot's above all) are **folded into one line** per repository saying how many and
how their checks stand, and open into the list.

Under them, **recently closed**: those merged or closed in the last two weeks (the six latest are
read with the open ones), **greyed**, each with its mark and its word — a merge mark and *merged*,
a cross and *closed* — so the grey is never the only cue. *Only open* leaves them out, and a
repository with nothing else to show leaves the view with them.

At the head of the view, two cards that are not a repository, **the queues**: *review requested
from you*, anywhere on GitHub, and *your pull requests elsewhere* — open, yours, in repositories ght
does not track, such as the upstream of a fork.

### 5.3 Actions (`e`)

Every run going now, on any branch, with its jobs counted and its clock running; then one row per
workflow with the strip of its last runs **on the default branch**, oldest to newest; then the
latest runs on every other branch. Logs stay on GitHub: every ring is a link to its run.

### 5.4 The top bar

Each view's own filters and viewing options, kept per view: a filter box (`/`), the owner, the
registries — PyPI, Bioconductor, bioconda, each with its mark and its name, several lit at once, a
repository staying when it has a package on any lit one (as the registries say it, §3.5) — forks on
or off; then the view's own — the branch strip and the bots' commits (commits); only open, only
mine, drafts, the bots folded (pull requests); only repositories with a workflow, only the failing
ones, the default branch only (Actions); and the order — **your order** (§5.5), most recent first,
by name, failing first — compact cards, and a refresh, whose mark turns from the press until the
engine has asked again. Toggles are lit when on and plain when off; nothing live is dimmed. What is
on the board at all is the drawer's (§6.1), not a filter's.

### 5.5 Arranging the board

**What is on it.** A repository nobody placed is on the board if it is not archived and moved in
the last `idleMonths` months (six by default; 0 is always), after the placed ones, newest first. One
placed by hand — moved, put back from the drawer, in a metarepo — is on it whatever its age; one
taken off in the drawer is off it whatever its activity, still tracked, polled as cold.

**Your order** is one order for every view, kept in the configuration (§3.4). The other orders
rearrange the board for a while and leave it as it was; cards move by hand only in yours, so a
drag started in another order brings yours back first, and the drop lands in it.

**By hand.** Every card and every metarepo has a grip, the only place a drag starts, so a drag never
begins on a link. Dropped near the left or right edge of a card, a card goes before or after it;
on its middle, the two become a **metarepo**; on a metarepo, it joins it; next to a card in a
metarepo, it joins there; on the board's empty space, it goes last. What a drop will do is said on
the card under it while the drag is over it. Every drag has a keyboard way: `Shift+J` and `Shift+K`
move the selected card or metarepo one place, in its own container; the palette (`⌘K`) puts the
selected repository in a metarepo, makes one of it and the card after it, takes it out, and
renames, folds and dissolves the selected metarepo.

**Metarepos** gather related repositories — one project's packages, an app and its kit. A
repository is in one at most. Open, a metarepo is a frame across the board holding its members'
cards, in its own order, with its name, its members' states and what they add up to. Folded, it is
one card: a line per member and the totals. A new one is named after its first two members and its
name is offered for editing at once (a double-click or the pencil renames it later); dissolved, its
members stand where it stood. A view's filters apply to its members, and a metarepo with none left
leaves that view, except in commits with nothing narrowed, where an empty one waits for a card.
**Selected**, a metarepo fills the columns: its summary in Repository, its members' default
branches merged into one timeline in Tree.

### 5.6 Issues (`r`)

The open issues, most recently updated first — each with its number, title, author, labels,
assignees, comments and age, the rest as a count linking to GitHub (the facts count them all, §3.2)
— then, **greyed**, the recently closed ones, each with its mark and its word (*completed*, *not
planned*, *duplicate*). Pull requests, which GitHub also lists as issues, are left out. The top
bar's own: *only with issues* (on: a repository with nothing to show leaves the view), *only open*,
*mine* (opened by you or assigned to you). A repository with issues turned off has none.

### 5.7 Releases (`t`)

The latest release — its tag, its name, a pre-release said so, its age — and what the default
branch holds since it, *n commits on main since v1.4.0*, linked to the comparison; a draft waiting,
to those who can push; what each registry serves (§3.5), Bioconductor's builds as rings, and a
registry behind GitHub's latest release said so, in the warning's colour and its words; then the
releases before. The top bar's own: *only released* (on: a repository that never released, on
GitHub or on a registry, leaves the view) and *unreleased commits* (only the repositories whose
default branch moved since their latest release: what is waiting to be released).

## 6. The window

A header, a body, a status bar. The body is chromosomix's: the board in the middle, two columns on
each side that the board gives way to, and a drawer that floats over the left edge.

### 6.1 The drawer (`\`)

Every tracked repository, **one section per owner** in the configuration's order, the most recently
active first in each, each row with its default branch's state, its metarepo, its running
workflows and its open pull requests. A **drawer**, not a column: it floats over the board with a
shadow, is resized by its inner edge, and takes neither the keyboard nor a click outside it, so the
board stays live behind it.

It is where **the board is chosen**: a click on a row (or Space or Enter on it) puts its repository
on the board or takes it off — a tick, and an *off* after the name, say which — and each owner has
*all* and *none*. A repository put back goes where the default rule would have it, or, if the rule
leaves it off, after the placed ones (§5.5). The crosshair at a row's end selects the repository
instead, opening it in Tree and Repository and bringing its card into view.

**Escape closes the drawer and does nothing else**: what the columns show stays. With the drawer
closed, Escape lets go of the selection.

### 6.2 The columns (`1` `2` `3` `4`)

Two on the left and two on the right, on the digit row in the order they stand, matched by the
key's place (AZERTY's `&` is the `1`). chromosomix's columns: named, with their key beside the
name; folded to a strip that stands a named tab on its edge, which is how a folded column is found
again; resized by the inner edge, a double-click putting the default back; fold and width kept as
preferences.

- **1 — Triage**: what needs you, across the board, in lists to work down: *failing on the default
  branch* (the latest run of a workflow there failed); *Bioconductor builds failing* (release or
  devel, in error or out of time); *reviews asked of you*, anywhere on GitHub; *changes requested on
  yours*; *yours, ready to merge* (approved, green, no conflict); *Dependabot, green* (a press of
  merge each); *released, not yet published* (a release on GitHub more than a day old whose version
  PyPI or bioconda does not serve yet); *gone quiet* (your pull requests, and branches ahead of the
  default one, untouched for a month). A list with nothing in it is not drawn; with none, the column
  says nothing needs you.
- **2 — Health**: every repository on the board on one line — its default branch's state, its open
  pull requests by people and by bots, its running workflows, its age — worst first, by name or most
  recent first, over a count of failing, running and passing, and of what is off the board.
- **3 — Tree**: the selected repository's history as a graph (§3.6). Over it, every branch as a
  toggle — lit when drawn, plain, dashed and marked with a struck eye when hidden, its tooltip
  saying why — and **one click draws or hides it**; more than six hidden fold into a count that
  opens; *show all* draws every one, *defaults* forgets what was chosen by hand here. Then a row
  per commit, newest first — what points at it as chips (the default branch first, then the other branches, pull
  requests and tags, two at most and a count of the rest), its checks' ring where the engine read
  them, its subject, who and when — and the lanes beside them, a lane's colour one of the plot
  series. Every chip and subject links to GitHub. While a first clone runs, its progress over the
  branches as the cards read them; where there is no git, or a clone failed, why. For a metarepo,
  its members' default branches as one timeline. The button beside its heading, or `g`, opens it
  across the window (§6.6).
- **4 — Repository**: everything ght knows of the selected repository — its description, homepage
  and topics; its default branch, health, visibility, licence, age and size; its stars, watchers,
  forks, open issues and pull requests, commits, releases and tags, each a link; its languages as a
  bar; its latest release; and each package it publishes, as its registry says it (§3.5), with a
  Bioconductor build as a ring and its word, and a registry behind GitHub's latest release said in
  words — then the way to each part of it on GitHub. For a metarepo, its summary and its members.

A row that names a repository selects it and brings its card into view; its links go to GitHub.

### 6.3 The status bar

One line: where the data comes from and whether it is live, when it last synced, and the newest
thing that happened on the board; then your inbox, what is running, what is failing, the open pull
requests, the repositories, the webhooks, the API budget and the build — the build, then the
repositories and the open pull requests, then the budget and the webhooks giving way on a narrower
window, so that the newest thing keeps its room. A number's item
opens a panel on hover with the rest. Two are lists to work through, and open a panel that stays
— on a click, or a key — until Escape, a click elsewhere or the same key again
(`src/ui/sheets.ts`):

- **The inbox** (`n`): your unread notifications, newest first, anywhere on GitHub — each its
  title, where GitHub shows it (a pull request or an issue at its latest comment, a commit; a
  release or a run at their list), its repository, its number, and why you were told in words
  (*review requested*, *mentioned*, *assigned*, *your thread*, *your run*, *watching*…), a review
  asked of you in the accent, as what can be acted on. The item counts them. Reading one on GitHub
  marks it read, and it leaves at the next poll; marking from here is step 5's.
- **The activity feed** (`f`): what happened on the board in the last seven days, newest first,
  under its day, read off what the engine already holds — so it costs no request, and says
  nothing a card does not (`src/feed.ts`): a push, a run of one person's commits on one branch,
  with its newest commit's checks; a pull request opened, merged or closed; a workflow that failed,
  or passes again after failing (a pass is otherwise on its push's ring), the workflows of one
  commit as one; the latest release; a version a registry published. What is off the board is out
  of it, and so are the branches the history hides by default (§3.6). The item is a ticker of the
  newest.
- **The webhooks** (*instant*): how many forwards are live out of how many were asked, and on hover
  each repository, its state and its last event, or why webhooks cannot be forwarded here (§3.7).

A repository named in either panel selects it when ght tracks it; every title is a link to GitHub.

### 6.4 Words and keys

A key is printed on the control it presses — in its tooltip, beside a column's name, on a view's
tab. Button labels are lowercase. A hint is one sentence. One word per thing: a **repository**, its
**card**, a **run** of a **workflow**, a **pull request**, a **metarepo**.

A narrow window folds the header before it runs past the edge: the tabs' keys go below 1,280 px,
the search below 1,100 (`⌘K` or `Ctrl+K` still opens it), the tabs' words below 960 — each tab
keeps its icon, and its name and key in its tooltip.

### 6.5 Live, in place

The engine sends a repository's state whole whenever anything in it moves — a running workflow's
jobs every few seconds, the budget after every answer. Nothing on screen is replaced for it: each
view draws itself afresh off the page and the drawing is **morphed** into what is on screen
(`src/ui/morph.ts`), keeping every element that is still the same thing and bringing only its
text and attributes up to date. So the element under the pointer keeps its tooltip, and a dropdown
stays open through any number of syncs; a card whose dropdown has the keyboard is not touched at
all until it lets go — except to draw what was just picked in it, at once. What the reader did is never undone by a sync: a fold opened, a field's
text, an animation running. The toolbar is built once; only what changed in it is patched.

### 6.6 The full-window Tree (`g`)

The selected repository's history across the window, over the four columns and the board, under
the header and over the status bar (`src/ui/tree/`). Opened by the button beside the Tree column's
heading, by `g`, or from the palette; closed by its ✕ or Escape — a menu or a dialog open closes
first. The selection stays as it was.

- **The bar**: *Tree*, the repository (a list of the board's, those with a working clone marked,
  choosing one selects it), a link to it on GitHub, how many commits, branches and tags are drawn;
  the filter, by subject, author, SHA or branch — what does not match fades, and the bar says how
  many do; then the working clone's branch (choosing another switches to it; a branch GitHub alone
  has is listed apart, and choosing it makes one here that follows it), how far it is ahead and
  behind, *fetch*, *pull* and *push* — or *make a working clone*, or why there can be none (a
  browser tab; no folder chosen, with a way to Settings).
- **One row per commit**, newest first, under heads that name the columns: its lanes, the commit
  checked out ringed; what points at it — the branch checked out filled in, the default branch in
  the accent, the other branches here, GitHub's copy of a branch dashed with a cloud where it
  differs from the one here, a branch not on GitHub dotted, tags, pull requests; its subject; its
  checks and how many are fine, where the engine read them, the list of them under the pointer
  (§5.1); who wrote it; when, exactly under the pointer; and its short SHA, which **a click copies
  whole**. Every name is a link to GitHub, but a branch only this clone has. `j` and `k`, or the
  arrows, move along the rows; `/` is the filter; Enter, or a double click on a row, inspects the
  commit (§6.7).
- **The side**: the commit chosen, whole — its subject and message, what points at it, its SHA
  (copied by a click), who wrote it (a link) and when, when it was committed where that differs,
  its parents (a click goes to one), and every file it changed with what each gained and lost
  (§3.10) — a click on one inspects the commit on that file — *browse the changes*, and links to
  it, its files and its comparison with the default branch on GitHub. Under it, the working clone
  (§3.9): its path (copied by a click); a merge, cherry-pick or revert stopped on conflicts, with
  *abort* and *continue*; the files in conflict, each with *this branch's side*, *the other side*,
  or *stage* once resolved by hand; the files staged (*unstage*) and changed (*stage*, *discard*,
  *stage all*, *stash*); the commit's message and its button (`⌘↩`); the stashes (*apply*, *pop*,
  *drop*); the branches, each with how far it is from GitHub's, a click on its name switching to it
  and a menu of the rest; the tags; and *delete this clone*.
- **The right-click menu** (`src/ui/ContextMenu.ts`), where the pointer is, also on Shift+F10 or the
  menu key for the commit chosen: on a commit, *inspect its changes* (§6.7), *copy its SHA*, *its
  short SHA*, *its subject*, *open it on GitHub*, *browse its files*, *compare it with the default branch*, and, with a working clone,
  *make a branch here*, *tag it*, *check it out*, *cherry-pick it onto* the branch checked out,
  *revert it*, *reset to it*; on a branch, *switch to it*, *merge it into* the branch checked out,
  *make a branch here*, *push it*, *rename it*, *delete it here*, *delete it on GitHub*, *open it on
  GitHub*, *compare it*, *copy its name*; on a tag, *push it*, *delete it here*, *open its release*;
  on a pull request, *open it*. The arrows walk it, Enter does the item, Escape closes it; what
  cannot be done is greyed, its tooltip saying why. Each git operation is confirmed as §3.9 says.

### 6.7 A commit inspected

Every file a commit changed, and each one's diff, in the full window in place of the history
(`src/ui/tree/CommitView.ts`), read as §3.10 says. Opened from the history (Enter, a double click,
the menu's *inspect its changes*) or from the side (*browse the changes*, or a file's name, which
opens on that file); Escape, or *history*, goes back to the history on the same commit.

- **The head**: the commit's subject (its message whole under the pointer), its short SHA (a click
  copies it whole), who wrote it and when, how many files and lines it changed; *newer* and *older*,
  the commits above and under it in the history; the layout, **unified** or **side by side**;
  *ignore whitespace*, which reads a line changed only in its spaces as unchanged; *wrap lines*; and
  where it was read — the working clone, or GitHub — against which parent, a merge's first, and a
  link to it on GitHub. The layout, whitespace and wrapping are kept as preferences.
- **The files**: a tree of every file the commit changed, a folder that holds one folder alone
  folded into it (`src/ui`), folders opened and closed by a click; each file with its status — a
  letter in a box, *A* added, *M* modified, *D* deleted, *R* renamed, its word in the tooltip —
  and the lines it gained and lost. A filter by path (`/`) lists the files that match, whole; Enter
  or ↓ goes back to the list, Escape empties the filter first. The first file is shown when a
  commit opens.
- **The diff** of the file chosen, under a head with its status, its path (the old one before a
  rename), its counts, and *path* (copied), *the file* and *before* (the file at the commit and at
  its parent on GitHub) and *its history* on GitHub. Each hunk is headed by its place and the
  function git names; each line has its numbers before and after, its sign and its code. In a
  line changed in a few words, **the words that changed** are marked on both sides; a line
  rewritten through is not, its colour says it. The code is **coloured as its language** is —
  highlight.js, with chromokit's code tokens, a chunk loaded the first time a diff is drawn — and
  plain until then, or for a language it does not know. **The lines a diff leaves out** between
  hunks, and before the first and after the last, are a row that says how many, and shows twenty
  more from either side, or all, read from the file as the commit left it. Side by side, a line
  taken out faces the line put in its place, and a side with no line is hatched. A diff is drawn
  3,000 lines at most until asked for all.
- **What is not lines** is said in words: an image is shown before and after, each with its size;
  a binary file, a rename with nothing changed, a diff too large for GitHub's API (with the way to
  it on GitHub, or a working clone, which reads it whole).
- **Colour is never the only cue**: a line put in and a line taken out are tinted with two of
  chromokit's plot series — the series are the colours for telling lines apart — and always carry
  their sign, `+` or `−`, and their numbers on one side only.
- **Keys**: `j` and `k`, or the arrows in the list, the next and previous file; `]` and `[` the
  next and previous hunk; `u` and `s` unified or side by side; `w` whitespace; `/` the filter;
  Escape back to the history.

## 7. Keys

| key | does |
| --- | --- |
| `q` `w` `e` | commits, pull requests, Actions — the first keys of the row under the left hand, matched by their place, so they are the same keys on any layout |
| `\` | the repository drawer |
| `n` | the inbox (§6.3) |
| `f` | the activity feed |
| `g` | the full-window Tree (§6.6); in it, `j` `k` move along the commits, `/` filters them, and Enter inspects the one chosen (§6.7) |
| `j` `k`, `]` `[` | inspecting a commit: the next or previous file, the next or previous hunk |
| `u` `s`, `w` | inspecting a commit: the diff unified or side by side; whitespace set aside or not |
| `1` `2` `3` `4` | fold or open a column |
| `j` `k` | the next or previous card (a metarepo, then its cards) |
| `Shift+J` `Shift+K` | move the selected card or metarepo one place later or earlier (§5.5) |
| `Esc` | close a menu or a dialog; then the commit inspected; then the full-window Tree; then the status bar's panel; then the drawer; with all closed, let go of the selection |
| `o` | the selected repository on GitHub |
| `/` | the filter box |
| `r` `t` | issues, releases — the same row, by place |
| `⌘R` / `Ctrl+R` | ask GitHub about everything now (the desktop app's window reload is `⇧⌘R`) |
| `⌘T` / `Ctrl+T` | the theme — in the desktop app; a browser keeps the chord for a new tab, and the header's button stays |
| `,` | the settings: owners, repositories, the board's rule |
| `⌘K` / `Ctrl+K` | the command palette: every command and every repository |
| `?` | the keys |

Letters and digits answer when no field has the keyboard; a chord answers everywhere. The command
registry (`src/ui/commands.ts`, `App.commands`) is the one list the palette, the shortcuts dialog
and the key handler read.

## 8. Versions

chromosomix's scheme (docs/deploy.md):

- **The site** at the root of GitHub Pages is the newest build of `main`; like every copy below, it
  asks for a token first (§2.3).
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
Content-Security-Policy, and given seven calls over IPC: the snapshot, the changes, a refresh, the
selection, a change to the configuration, an action (answered with what happened), and the
system's folder dialog, for the working clones' folder (answered with a path, or nothing). A link opens in the system browser. Built for macOS as a `.dmg` and a `.zip`, Apple silicon
and Intel, signed ad hoc: the first launch is a right-click and Open.

### 9.2 `ght serve`

The same engine behind an HTTP server on 127.0.0.1, for a browser tab: `/api/snapshot`,
`/api/events` (server-sent events, opening with a whole snapshot), `/api/refresh`, `/api/focus`,
`/api/configure`, `/api/act` (answered with what happened). It answers only its own `Host`, a POST
must be JSON (and, to configure, an object of at most 512 KB), and no response carries a CORS
header. Serving
other machines needs a login in front of it, and is not done.

## 10. Look

chromokit's tokens and components (`--cx-*`, `.cx-ring`, `.cx-badge`, `.cx-chip`, `.cx-kv`…) with a
bolder dashboard on top: the default branch's state as a stripe along each card's top, a running
workflow's stripe and dot that move, a glow on a card that changed, a lift under the pointer, a
dotted board; a metarepo as a tray across it, or, folded, a card with the others stacked behind.
**The selection** stands as it is while every other card steps back to half its opacity (most of
the way forward under the pointer); a repository folded into a metarepo has that metarepo's card
stand for it; a card brought into view (a search, an inbox row, j and k) lifts for a moment, in
shadow, never a ring of colour; none selected, and nothing steps back and nothing keeps a mark. **Each colour means one thing**: `--cx-state-*` what a job is doing (with the ring's
shape and its word, never colour alone) — running is ght's own gold-brown, #936921, set over
chromokit's violet and lifted to #b39664 in the dark so that it reads there, and a failure is a
filled square with rounded corners where a pass is a filled dot, rather than chromokit's struck
circle — `--cx-ok` / `--cx-warn` / `--cx-danger` an outcome
(approved, changes requested, conflicts), `--cx-accent` what can be acted on,
the plot series to tell people apart in a monogram. Light and dark, by the system or by choice.

## 11. What comes next

One pull request per step, in this order:

1. Done: the engine and the live stream, the window, the three views and their cards, the keys, the
   desktop app, the versions.
2. Done: the board by hand — cards dragged into an order of their own, **metarepos**, the drawer
   choosing what is on the board, the configuration written from the app — Triage and Health in
   columns 1 and 2, the recently closed pull requests, updates patched in place, and the engine's
   GraphQL checked against GitHub's schema in CI.
3. Done: column 3 as the full commit graph, from a history-only clone the engine keeps (§3.6);
   column 4 with everything GitHub, PyPI, Bioconductor and bioconda say (§3.5); Triage told of
   failing Bioconductor builds and of releases not yet published.
4. Done: the status bar's inbox (your notifications, §6.3) and activity feed; webhook forwarding
   (`gh webhook forward`, §3.7) for instant updates where you administer the repository.
5. Done: the Issues and Releases views (§5.6, §5.7, on `r` and `t`), and the actions — re-run
   failed jobs, cancel a run, start a manual workflow, mark notifications read, approve and merge —
   each confirmed (§3.8); the site signed in with a token (§2.3), which it asks for before anything
   else.
6. **This one**: the full-window Tree (§6.6) — the history across the window, a row per commit
   with everything known of it, a bar of controls and a right-click menu, short SHAs copied on a
   click — and working clones (§3.9) in a folder you choose, where it switches, makes and deletes
   branches, cherry-picks, reverts and merges (a conflict shown, aborted or continued), tags, resets
   and stashes, stages and commits, fetches and pulls, and pushes once confirmed — never forced;
   each clone deletable whole.
