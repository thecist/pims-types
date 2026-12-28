# PIMS data types

See the [draft input standards](standards/README.md) for independent operation IDs, group claims and offline behavior checks. The existing releases and pins remain unchanged.

This collection owns Duration, TagSet and String, their public identities, exact pins and the type contract. The [host](https://github.com/thecist/pims) consumes verified installations. [pims-cli](https://github.com/thecist/pims-cli) handles signing, verification, installation and registry access. [Renderers](https://github.com/thecist/pims-renderers) choose which exact releases they can edit.

## Install 3.0.0

[GitHub Releases](https://github.com/thecist/pims-types/releases/tag/v3.0.0) provides the three signed packages without an AWS account. Each implements type API 2.0.0 with [resolution lists](contracts/v2/resolutions/README.md). Use a host with [resolution support](https://github.com/thecist/pims/commit/218fb4e16ffd675a5da7b50ca58ffe1d1bbb537f). A renderer without a suitable editor should keep these pins read-only.

| Type and trusted pin | Behavior |
| --- | --- |
| [Duration](pins/duration/3.0.0.json) | [Integer milliseconds](experiments/resolutions/duration.md), signed adjustments and version-aware reconciliation of the original target |
| [TagSet](pins/tag-set/3.0.0.json) | [Ordered tag operations](experiments/resolutions/tag-set.ts), optional whole-proposal atomicity and partial outcomes at capacity |
| [String](pins/string/3.0.0.json) | [Character editing](experiments/resolutions/string.md), optional grapheme boundaries and configurable conflict handling |

Use Node.js 24 or newer. Start in a trusted checkout of `v3.0.0` with sibling checkouts of the host and CLI. Review the pins independently. Omit any packages you do not need.

```sh
npm --prefix ../PIMS ci --ignore-scripts
npm --prefix ../pims-cli ci --ignore-scripts
npm --prefix ../pims-cli run build
node ../pims-cli/dist/cli.js install ../PIMS duration@3.0.0 tag-set@3.0.0 string@3.0.0
node ../pims-cli/dist/cli.js types:verify ../PIMS ../PIMS/.pims/types
```

The fingerprint with just these three pins and the linked host is `sha256:83f85c725e3726af8ec135b383387dd11ec36150e11b4bfa68e75940fbe209f5`. Keep existing installations and pins for older fields. An install leaves bindings and data unchanged.

For offline use, extract [PIMS-types-3.0.0.zip](https://github.com/thecist/pims-types/releases/download/v3.0.0/PIMS-types-3.0.0.zip) under `offline` and use the trusted checkout's pins.

```sh
node ../pims-cli/dist/cli.js types:install ../PIMS ../PIMS/.pims/types pins/duration/3.0.0.json offline/downloads/duration/3.0.0 pins/tag-set/3.0.0.json offline/downloads/tag-set/3.0.0 pins/string/3.0.0.json offline/downloads/string/3.0.0
```

## Test the merge contract locally

`npm test` stages the historical and current implementations separately and runs their contract, type and packaging tests. It does not sign or publish a release. Duration 2.0.0 continues to use seconds.

To exercise signed test packages, use compatible sibling checkouts of PIMS, built pims-cli and pims-renderers, with their dependencies installed. Optionally set `PIMS_TEST_HOST`, `PIMS_TEST_CLI` and `PIMS_TEST_RENDERERS` to those directories. Point `PIMS_TEST_DATABASE_URL` at a disposable PostgreSQL database, then run `npm run test:resolutions:integration`. The suite generates fresh signing identities for its temporary fixtures. It checks actual pins, denied actions, private receipts, approved changes, replay and restore. Never use these identities in an interactive installation.

## Get Duration and TagSet 2.0.0

The [public release](https://github.com/thecist/pims-types/releases/tag/v2.0.0) contains both signed packages. You can install them without an AWS account or a GitHub login. The package names are `duration` and `tag-set`. Review the independent [Duration pin](pins/duration/2.0.0.json) and [TagSet pin](pins/tag-set/2.0.0.json) in a trusted checkout.

With the GitHub-enabled CLI, run the following from this collection. Use Node.js 24 or newer and trusted sibling checkouts of PIMS and pims-cli.

```sh
npm --prefix ../PIMS ci --ignore-scripts
npm --prefix ../pims-cli ci --ignore-scripts
npm --prefix ../pims-cli run build
node ../pims-cli/dist/cli.js install ../PIMS duration@2.0.0 tag-set@2.0.0
node ../pims-cli/dist/cli.js types:verify ../PIMS ../PIMS/.pims/types
```

For offline installation or an earlier API 2 CLI, extract [PIMS-types-2.0.0.zip](https://github.com/thecist/pims-types/releases/download/v2.0.0/PIMS-types-2.0.0.zip) into a separate directory named `offline`. Use the pins from this checkout, independently of the copy included with the download.

```sh
node ../pims-cli/dist/cli.js types:install ../PIMS ../PIMS/.pims/types pins/duration/2.0.0.json offline/downloads/duration/2.0.0 pins/tag-set/2.0.0.json offline/downloads/tag-set/2.0.0
```

Save the verified fingerprint and follow the [host activation guide](https://github.com/thecist/PIMS/blob/main/host/README.md). Installation leaves existing fields bound to their exact releases.

## Build and test

Use Node.js 24 or newer. No host, signing key or AWS account is needed for these checks.

```sh
npm ci --ignore-scripts
npm test
```

[Collection configuration](pims-types.json) lists released package names, npm scope and registry settings for the CLI. The historical build stages [Duration](experiments/v2/duration.ts), [TagSet](experiments/v2/tag-set.ts) and [String](experiments/v2/string.ts) under `dist/api2/<name>`. The `types` directory supplies validation, interpretation, application and diff helpers. Generated releases, private keys and downloads stay outside Git.

## Data type API 2.0.0

The [contract](contracts/v2/README.md) and [examples](contracts/v2/examples.json) define six required operations. Descriptions depend on settings. Merge takes ordered histories and returns effective edits, a partial result or a request for review. Run `npm run test:contract` for the contract subset. The full suite includes all three implementations.

The only supported interface is 2.0.0. Package versions remain independent. Duration and TagSet 2.0.0 implement this interface. Historical 1.0.0 bundles and pins must stay intact. No automatic publication or migration occurs.

## Verify a staged API 2 release

Use a trusted CLI and independent pins. The example assumes locally prepared releases in `releases`. Exercise executes the selected code and [collection checks](test/checks.ts) in Node and requires `tar`.

```sh
node ../pims-cli/dist/cli.js verify 3.0.0 releases
node ../pims-cli/dist/cli.js exercise 3.0.0 releases
```

For 2.0.0, specify the package name after the directory. Only Duration and TagSet shipped then. The [release build](scripts/stage-release.mjs) stages flat 3.0.0 inputs at `dist/packages/<name>`. Run `npm pack ./dist/packages/string --offline --ignore-scripts` from this directory to reproduce the String archive. Use the same procedure for Duration and TagSet. Keep the package metadata with the code. The original CLI release command rebuilds from `dist/api2` and omits the signed opt-ins, so it cannot produce this release. See the [CLI guide](https://github.com/thecist/pims-cli#release-workflow) for the separate signing and publication steps.

## Identity and trust

Keep `pins/<name>/<version>.json` in a trusted place independent of the distribution service. Each pin contains the package ID, exact version, archive SHA-256 and manifest SHA-256. Anyone who can replace both the pins and the verifier could substitute another package.

The ID is the SHA-256 of the signed creation record. The record contains the type kind, initial and recovery Ed25519 public keys and a random 32-byte nonce. Keys use base64 SPKI and record signatures use base64. Signed records use compact UTF-8 JSON with recursively sorted object keys and preserved array order. The detached release signature covers the exact manifest bytes. Release locations and human-readable publisher names can change independently of identity.

A rotation signs the hash of the preceding signed record, the authority used and the successor public key. The manifest carries the complete chain. Offline checks establish the history in the pin. Discovery of newer revocations and resolution of competing histories remain open. Existing fields keep their exact pins until someone explicitly authorizes migration.
