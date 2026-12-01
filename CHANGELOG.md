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
- **`~/.config/ght/config.yml`**: owners, repositories included by name, repositories left out.
- **The board** (SPECS §5): one card per repository in three views —
  - **commits** (`c`): a branch dropdown opening on the most recently moved branch, its latest
    commits with their checks, and the other recent branches ahead and behind the default one;
  - **pull requests** (`p`): open pull requests with review state, checks, conflicts and size,
    Dependabot's folded into one line, and two queues — reviews asked of you, your pull requests
    elsewhere;
  - **Actions** (`a`): what is running now with its jobs and clock, each workflow's last runs on the
    default branch, and the latest runs on every other branch.
- **The window** (SPECS §6), chromosomix's: the repository drawer on `\`, by owner, most recent
  first; four columns on `1` `2` `3` `4` — Tree and Repository on the right, two reserved on the
  left with their suggestions; a top bar of filters per view; the status bar; the command palette
  (`⌘K`) and the keys (`?`).
- **The demo** on recorded data, moving, for the site and the previews (SPECS §2.2).
- **The desktop app** (SPECS §9.1): Electron 43.7.9, the engine in the main process, a sandboxed
  window on its own `app://` scheme; macOS `.dmg` and `.zip` for Apple silicon and Intel.
- **`ght serve`** (SPECS §9.2): the same engine behind a local server, for a browser tab.
- **Versions** (SPECS §8): the site on Pages, every push kept at `v/<commit>/`, every pull request
  previewed at `pr/<number>/`, About → *Run build*; releases by `npm version`, building the macOS
  app into a draft release.
