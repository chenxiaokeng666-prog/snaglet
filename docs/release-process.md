# Release process

How a release is checked and built: the local gates, what the GitHub Actions
workflows define, the desktop artifacts, signing and shipping, and the
documentation gate.

## Branches

- **`staging`** is where work lands. Every pull request targets it.
- **`main`** is what has been released. It changes only through a pull request
  from `staging`, one per release.

A release goes like this:

1. Merge the pull requests for the release into `staging`.
2. Run `pnpm release:notes` to draft the version's notes. It reads the **Release note** line of
   every pull request merged into `staging` since the last release tag and groups them as
   Added / Changed / Fixed by the pull request title's Conventional Commit type. Pull requests
   whose note is `None` are left out, and any merged without a note are listed under **Needs a
   note**. Pass `--from <tag>` or `--to <ref>` for another range; it needs an authenticated `gh`.
   Edit the draft into a heading for the version in `CHANGELOG.md`, for example
   `## [1.0.1] - 2026-12-01`, together with anything still under `[Unreleased]`, and cut it to
   the significant user-facing changes. The release page's "What's new" section is copied from
   there, and shipping fails if the version has none.
3. Open a pull request from `staging` to `main` and wait for its checks.
4. Merge it with a merge commit, so `staging` and `main` keep the same history.
5. The merge is tagged with the version, for example `v1.0.1` (see [Tags](#tags)).
6. Build, sign and publish that tag from `main` (see [Signing and shipping](#signing-and-shipping)).
7. Raise the version on `staging` for the next release.

An urgent fix follows the same path: a pull request to `staging`, then
`staging` to `main`.

### Tags

The `Tag` workflow (`.github/workflows/tag.yml`) names each commit by the branch
it landed on. The version comes from `package.json`.

| Landed on | Tag                                 | Meaning                           |
| --------- | ----------------------------------- | --------------------------------- |
| `staging` | `v1.0.1-beta.1`, `v1.0.1-beta.2`, … | A candidate for the next release. |
| `main`    | `v1.0.1`                            | The release.                      |

A tag is only a name for a commit. It builds nothing and publishes nothing, and
installed apps do not see it: they update from a published release (see
[Signing and shipping](#signing-and-shipping)).

After a release, raise the version on `staging` for the next one, in a pull
request:

```bash
pnpm version:set 1.0.2
```

That writes the version to every `package.json`, the Tauri config and the
desktop crate (`Cargo.toml` and `Cargo.lock`). Until it is raised, the `Tag`
workflow fails on purpose with
"already released: raise the version", because a tag never moves to a new
commit.

## Local gates

These are the release checks. Run them at the root of a clean checkout:

```bash
pnpm install --frozen-lockfile
pnpm format:check
pnpm lint
pnpm typecheck:all
pnpm test
pnpm build:browser-preview
```

`pnpm verify` runs the build, `typecheck:all`, the package-export and
tool-registry checks, `pnpm test:ui` and `pnpm test` in one go.
Run `pnpm lint` as well.

Also run these when a change touches the database, packaging or UI flows:

```bash
pnpm test:integration
pnpm test:e2e
pnpm test:e2e:app   # after pnpm build:desktop
```

## GitHub Actions workflows

`.github/workflows/` defines four GitHub Actions workflows: `ci.yml`, `release-note.yml`,
`release.yml` and `tag.yml` (see [Tags](#tags)). `release-note.yml` runs on pull requests to
`staging`, including when the description is edited, and fails while the description's
**Release note** section is empty. Whether they run depends on the repository's Actions settings, so
the local gates above are the checks to run before a pull request.

`ci.yml` targets pushes and pull requests to `main` and `staging` and defines these jobs:

- **Source and package contracts** (Ubuntu): `pnpm format:check`,
  `pnpm lint:baseline` (ESLint and Knip may not exceed
  `quality-baseline.json`), `pnpm lint:realtime`, `pnpm lint:docs`,
  `pnpm typecheck:all`, `pnpm test:package-exports`, `pnpm test:tool-registry` and
  `pnpm test:build-profiles`.
- **Server and shared unit tests**, **Managed PostgreSQL integration tests** and
  **Desktop UI tests** (Ubuntu, one job each so they run side by side): `pnpm test:unit`,
  `pnpm test:integration` and `pnpm test:desktop-ui`.
- **Browser preview artifact** (Ubuntu): a clean `pnpm build:browser-preview`,
  then `pnpm verify:artifacts --profile browser-preview`.
- **Desktop preview artifact** (macOS 15, Apple Silicon): PostgreSQL runtime
  and fresh-database checks, `pnpm build:desktop-preview`, then
  `pnpm verify:artifacts --profile desktop-preview`.
- **Windows x64 desktop and runtime** (Windows Server 2022, started only by
  hand): builds the PostgreSQL runtime and the desktop preview, runs the unit,
  integration and
  desktop UI tests and a native embedding check, then
  `pnpm verify:artifacts --profile desktop-preview`.
- **Secret scan**: gitleaks over the full history.

`release.yml` ("Production candidate") starts only by hand. It repeats the
source gates, builds a macOS Apple Silicon candidate with `pnpm build:desktop`,
and checks it with `pnpm verify:artifacts --profile desktop-production`. Its
optional publish job always fails on purpose: the workflow holds no signing
credentials, so signed releases are built and shipped from a Mac that has them.

## Desktop artifacts

| Artifact        | Command                      | Output                              |
| --------------- | ---------------------------- | ----------------------------------- |
| Server bundle   | `pnpm build:server`          | `dist/bundle`                       |
| Browser preview | `pnpm build:browser-preview` | `dist/browser-preview`              |
| Desktop preview | `pnpm build:desktop-preview` | `dist/desktop-preview/artifacts`    |
| Desktop app     | `pnpm build:desktop`         | `dist/desktop-production/artifacts` |

Desktop builds need Rust ([Development environment](./dev-environment.md)).
Before a release build, run `pnpm pg:runtime:build --strict --force` once so
the bundled PostgreSQL runtime carries its license files. Build releases with
the macOS 26 SDK: an older SDK skips the Apple speech-to-text helper, and
`ship-desktop.mjs` refuses a build without it.

Before you ship a desktop build, run `pnpm test:e2e:app`. It launches the app in
a throwaway home and checks health and the Dashboard, then checks that an
existing home upgrades with a backup taken first (skipped while
`0001_init.sql` is the only migration). Then open the app and check by hand:

- A first launch and an existing home both open.
- You can add a model provider, chat with an agent, and create and edit a doc.
- Quitting, even from the splash screen, leaves no `node` or `postgres`
  process; killing the Node sidecar shows the crash dialog, and Restart Snaglet
  recovers.
- Outside links open in the system browser. A trackpad pinch zooms an image,
  and ⌘+ / ⌘− zoom the whole app.

## Schema compatibility

Migrations ship with the code that needs them. A packaged build must open every
earlier released schema, or fail before it changes user data. Before you ship a
migration, run it on a copy of realistic data, check that the pre-migration
backup still works, and check that older builds refuse newer data.

## Signing and shipping

Tags look like `v1.0.0`, and the ship script refuses a tag that does not match
the built app. Change the version only with `pnpm version:set` (see
[Tags](#tags)): the build runs with `--locked` and stops when `Cargo.toml` and
`Cargo.lock` differ.

`pnpm build:desktop` makes an unsigned candidate (`releaseEligible: false` in
its manifest): ad-hoc signed, not Developer ID signed or notarized. A copy you
build and open on your own Mac opens normally. A copy downloaded from the
internet is checked by Gatekeeper, which blocks an app that is not notarized.
Windows candidates are unsigned too; see
[Windows development](./windows-development.md).

One-time setup on the Mac that signs:

1. Join the [Apple Developer Program](https://developer.apple.com/programs/).
2. Put a **Developer ID Application** certificate in the login keychain and
   check it with `security find-identity -v -p codesigning`.
3. Store notarization credentials with an
   [app-specific password](https://support.apple.com/102654):

```bash
xcrun notarytool store-credentials snaglet-notary \
  --apple-id <apple-id-email> --team-id <TEAMID> --password <app-specific>
```

Sign after `pnpm build:desktop` and
`pnpm verify:artifacts --profile desktop-production`, never before: the
verifier expects the unsigned candidate. Then ship:

```bash
export SNAGLET_SIGNING_IDENTITY="Developer ID Application: <Name> (<TEAMID>)"
node scripts/release/sign-and-notarize.mjs --notary-profile snaglet-notary
export TAURI_SIGNING_PRIVATE_KEY_PATH=<updater-key-file>
read -rs TAURI_SIGNING_PRIVATE_KEY_PASSWORD && export TAURI_SIGNING_PRIVATE_KEY_PASSWORD
node scripts/ship-desktop.mjs --version vX.Y.Z
```

`sign-and-notarize.mjs` signs every binary with the hardened runtime and the
entitlements in `scripts/release/entitlements/`, notarizes, staples, and
rewrites the manifest and checksums for the signed files. `ship-desktop.mjs`
publishes a DMG, a zip, the in-app update files (see below) and checksums as a
GitHub release on the repository named in
`packages/shared/constants/release.json`. It refuses an unsigned build unless
you pass `--allow-unsigned`, and an un-notarized build ships only with
`--no-updater`: it is never offered as an in-app update. To rehearse signing
without a certificate, pass `--identity - --skip-notarize`; the build then stays
blocked from shipping. A tag with a pre-release suffix, such as `v1.2.0-rc.1`, is
published as a GitHub pre-release without the in-app update files: installed
apps only update to full releases and never see a pre-release as the latest.

`--dry-run` does everything except publish. It does not build unless you also
pass `--build`, and it signs the update with the real key unless you pass
`--no-updater`. Keep signing keys outside the repository.

### In-app updates

The desktop app reads `latest.json` from the latest release (the endpoint in
`plugins.updater.endpoints` in `apps/desktop/src-tauri/tauri.conf.json`). The
user starts an update from the update notification or **Settings → Updates**
and confirms with **Install**. The app then downloads the archive that file
names (about 120 MB) and installs it only if the archive's signature matches
`plugins.updater.pubkey`, the update public key in the same file, and the
signature names the archive for the version offered. Before it stops anything,
it makes a copy of the current version beside the app (`Snaglet (previous
version).app`) and refuses to update when it cannot. It keeps that copy until
the new version passes a launch check (its executable runs and
`codesign --verify --deep --strict` passes), and puts it back if that check
fails. A copy left behind by a quit or crash mid-install is removed at the next
start, once the running app passes the same check. Only the production build
updates itself or posts the update notice: preview builds carry no key or
endpoint, and development runs refuse. Where an update cannot install, the
notice and **Settings → Updates** give the reason and the release page instead
of asking.

`ship-desktop.mjs` adds three files to every release:

- `Snaglet-vX.Y.Z-macos-arm64.app.tar.gz`: the signed, notarized and stapled
  `Snaglet.app`. The script makes it after signing, because Tauri's own updater
  archive (`createUpdaterArtifacts`, off in `tauri.production.conf.json`) would
  hold the unsigned build.
- `Snaglet-vX.Y.Z-macos-arm64.app.tar.gz.sig`: its signature, made with
  `tauri signer sign`.
- `latest.json`: the version, the archive's download URL and its signature.

The update key is a minisign key pair made with `tauri signer generate`. The
script takes the private key only from the environment, never as an argument:
`TAURI_SIGNING_PRIVATE_KEY_PATH` (or `TAURI_SIGNING_PRIVATE_KEY` holding the key
itself) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty for a key without a
password). It never prints or writes the key. Without them it refuses to ship.

Before it publishes, the script checks that the archive holds only what the
updater can unpack (no AppleDouble, sparse or hard-link entries), that it
unpacks to a `Snaglet.app` that passes `codesign --verify --deep --strict`,
`xcrun stapler validate` and Gatekeeper, that the shipped app embeds the public
key, and that the signature names the archive and verifies against the public
key in `tauri.conf.json`. A wrong key fails here instead of on users' Macs.

Before signing, the script also reads the published `latest.json` of the
latest release and compares the key that signed it with the public key in
`tauri.conf.json`. Installed copies trust the published key, so a different
key stops the release. Pass `--rotate-update-key` only for a deliberate key
change; see below. When there is no published `latest.json` (the first release
with in-app updates, or a latest release shipped without them) the script says
so and continues. When GitHub cannot be reached it stops; pass
`--skip-key-continuity-check` to ship without the comparison.

`--no-updater` ships a release without the three files. Installed copies cannot
update to it: they still show the update notice, but **Install** fails with a
message that the release may not offer an in-app update, and offers the release
page. Use it only when the private key is not available.

If the private key is lost, no installed copy will accept another update signed
by it. Make a new key pair with
`pnpm --filter @snaglet/desktop-shell exec tauri signer generate -w <new-key-file>`,
put the new public key in `tauri.conf.json`, and ship the next release with
`--no-updater`: users install that release by hand once, and it trusts the new
key. Say so in its release notes. Later releases ship normally and install
from inside the app. (If you ship the key-change release with update files
instead, pass `--rotate-update-key`; installed copies will refuse that update,
so they still need the release page.)

### Known limits of in-app updates

- **Quit during an install.** Closing the window while an update installs does
  not quit Snaglet: the install finishes and Snaglet relaunches. Quit from the
  app menu cannot be refused: Snaglet hides its window and waits up to three
  minutes for the swap to finish before it exits.
- **Administrator prompt.** Snaglet refuses to update when your account cannot
  write to the app or its folder. If macOS still refuses the plain rename (App
  Management permission, a locked file), the updater asks for an administrator
  password on the main thread. A quit from the app menu at that moment cannot
  run that prompt, so the wait above runs out and Snaglet exits. Nothing has
  been moved at that point: the rename was refused, so the previous app stays in
  place.

## Documentation gate

Run `pnpm lint:docs` (part of `pnpm lint`). What it checks, and the rules for
writing docs, are in [CONTRIBUTING.md](../CONTRIBUTING.md#documentation). The
gate only proves that scripts exist, so before a release also follow the
README's Install steps on a clean checkout.
