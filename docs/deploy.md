# Publishing ght

ght is published three ways, by three workflows, as chromosomix is:

| what | where | by |
| --- | --- | --- |
| the site, signed in with a token | `https://js2264.github.io/ght/` | `deploy.yml`, every push to `main` |
| every push, kept | `…/ght/v/<commit>/`, a release also at `…/ght/v/<tag>/` | `deploy.yml` |
| every pull request | `…/ght/pr/<number>/` | `preview.yml`, then `deploy.yml` |
| the macOS app | a draft release, for the tag | `release.yml`, every `v*` tag |

## One-time setup

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.** Until then the deploy
   builds and its upload fails at the last step.
2. Nothing else: the archive branch, `pages-archive`, is made by the first deploy, and every
   workflow uses the repository's own token.

## Every push stays reachable

Because the site is rebuilt from `main` on every push, it serves only the newest build — so every
deploy also builds a copy of the same commit for `v/<commit>/` (`npm run build:pinned`, which
refuses to build without the `PINNED_BASE` it will be served from, and checks the shape of what it
built). The copies live on the `pages-archive` branch between deploys, with `versions.json`, and are
copied back into the site before it is uploaded.

What is kept (`scripts/versions-manifest.mjs`, tested): the last twenty pushes; every tagged commit,
for ever, with a redirect at `v/<tag>/`; and the oldest build of each `package.json` version, for
ever — the *oldest*, because `npm version` bumps and tags the same commit.

**About → Run build** lists them all, newest first, the previews after them. Picking one is a
navigation to that build; the address bar's view comes along. An archived build or a preview says
so in a bar across the foot of the window, with a button back to the newest.

## Pull requests get a preview

`preview.yml` builds every pull request from a branch of this repository — not a fork's, whose
token cannot write the archive — at `pr/<number>/`, writes it into `pages-archive`, and asks
`deploy.yml` to publish (Pages replaces the whole site on every deployment, and the root is `main`'s
build). It posts one comment with the address, updated on every push. A preview is replaced on every
push and removed when the pull request closes; the deploy also drops the preview of any pull request
it finds closed, because a removal queued while a deploy runs can be evicted from the `pages` group.

A preview asks for a token, as the site does (SPECS §2.3): a page on Pages cannot sign in through
`gh`. A token kept by the site is the previews' too, since they share its origin, so a preview of a
pull request opens on your own board. The demo is not published: it is `npm run dev`'s, and the
gallery's pictures, which CI uploads with every pull request (SPECS §2.2).

## Cutting a release

```bash
npm version minor        # or patch, or major
```

```bash
git push --follow-tags
```

`npm version` typechecks and tests (`preversion`), bumps `package.json`, names CHANGELOG.md's
`## [Unreleased]` section after the version (`scripts/changelog-check.mjs`), commits and tags. Write
the entries under `[Unreleased]` beforehand and leave its heading alone.

Pushing the tag does two things. The deploy that publishes that commit keeps it for ever, at
`v/<tag>/`. And `release.yml` refuses a tag that is not `package.json`'s version — a tag made by
hand would build an app that calls itself the previous one — then builds the macOS app on a macOS
runner and attaches the `.dmg` and `.zip` files to a **draft** release whose notes are the version's
changelog section: look at it, then publish it.

**Never make the tag or the release by hand.** If a release goes wrong, cut the next version.

## The app is signed ad hoc

There is no Apple Developer ID behind the app, so macOS will not open it with a double-click the
first time: right-click it in Applications and choose **Open**, once. Signing and notarising it is
a Developer ID and two secrets away, when that is wanted.
