# Releases

Release Please manages versions, changelogs, release PRs, tags, and GitHub releases for the root npm package. The automation follows the GitHub App setup used in `benhodgson87/release-please-detect-major-changes`.

## One-time setup

1. Install the existing GitHub App (`benhodgson87-actions-bot`) on this repository. Grant the app **Contents: read and write** and **Pull requests: read and write** (and the mandatory metadata access). Accept updated installation permissions if necessary.
2. Add GitHub Actions repository secrets `APP_ID` and `APP_PRIVATE_KEY`, using the same app ID and private key as the example repository. If they are organization secrets, grant this repository access. Do not put the private key in repository files.
3. Create a GitHub Actions environment named `npm`. Add an environment secret `NPM_TOKEN` containing an npm granular access token with package read/write permission and permission to bypass 2FA for automated publishing. For the first publish, the token's package permissions must allow creation of `premium-bonds-client` (an existing-package-only selection cannot cover an unpublished package). Use the publishing npm account's appropriate package-creation permissions; after the first release, narrow access to this package. Track the token's expiry and rotate it before expiry. Never put the token in repository files.
4. Ensure the npm account may publish the unscoped name `premium-bonds-client`. The name returned 404 during setup, but that does not guarantee it remains available. The package will be public, even though the GitHub repository is private. This flow does not request npm provenance.
5. Enable Actions for this repository and allow the actions referenced by the workflows. Use squash merges with Conventional Commit PR titles, such as `feat: add Premium Bonds client` or `fix: correct request timeout`. Release Please reads commits on `main`, so a squash commit's title matters. Grant the app any branch-rule exceptions required to create/update its release branch; do not bypass required checks on `main`.
6. If branch protection is enabled, require `Validate and build package` for PRs. Restrict the `npm` environment to deployments from `main`; the workflow runs on `main` and checks out the release tag for publishing. Required environment reviewers are optional and would add a manual approval to each publish.

Merge this automation PR before the library PR (#2). Until `package.json` exists, CI and Release Please explicitly skip package operations. Merge #2 with its `feat:` title to start the first release.

## Normal flow

- A push to `main` runs Release Please with an installation token for the bot app. This token lets the bot's release PR trigger CI, unlike PRs created with the default `GITHUB_TOKEN`.
- Release Please opens or updates a PR titled `chore: release v…`, updating `package.json`, `package-lock.json`, the manifest, and `CHANGELOG.md`.
- CI runs on all PRs, including opened, updated, reopened, or labeled release PRs. It installs the locked dependencies, checks lint/format/types, runs tests, builds, and packs an npm tarball retained as a workflow artifact. Generated `dist` files are not committed to the release PR.
- Merge the release PR after CI passes. The resulting push makes Release Please create the matching `v…` tag and GitHub release. Only when `release_created` is true does the publish job run.
- Publishing checks out the exact release tag, verifies it matches the package version, repeats the package checks, builds, and runs `npm publish --access public --ignore-scripts`. The npm token is supplied only to the publish step. No package is published from an ordinary feature PR or push.

The initial manifest is `0.0.0` because nothing has been released. The initial-version setting explicitly starts the first release at `0.1.0`. While versions are below 1.0, features bump the minor version and fixes bump the patch version; breaking changes bump the minor version. `feat!:` or a `BREAKING CHANGE:` footer marks a breaking change.

## Recovery

If publishing fails after the GitHub release is created, fix the missing credential or registry issue, then **re-run failed jobs** on that same workflow run. A fresh dispatch may not return `release_created` for an already-created release and therefore is not a publish retry. Check the registry first: npm versions are immutable, so an already-published version must not be republished. A completed publish followed by a runner failure may need no further publish.

Do not delete/recreate release tags or publish a different commit under the same version. Release Please can be run manually with the workflow dispatch to refresh the release PR, but merging the release PR remains the release trigger.
