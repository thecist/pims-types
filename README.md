# PIMS data types

This collection owns the Duration and TagSet implementations, the public signing identities, the exact version pins, and the draft data type contract. The [host](https://github.com/thecist/PIMS) consumes verified installations. [pims-cli](https://github.com/thecist/pims-cli) owns package signing, verification, installation and registry access. The [renderers](https://github.com/thecist/pims-renderers) choose their own presentation and presets.

[String](experiments/resolutions/string.md) is available for development and testing. It supports code point and extended grapheme editing, ordered operations and optional automatic conflict resolution. It has no release identity or published pin yet.

## Test the revised merge contract locally

The [resolution list draft](contracts/v2/resolutions/README.md) adds explicit selection, partial choices and full return. The [three draft implementations](experiments/resolutions) run separately from the original API 2 builds. `npm test` stages both sets and runs the contract and type tests. This does not sign or publish a release.

The local [Duration draft](experiments/resolutions/duration.md) records integer milliseconds and reconciles the author’s original target. Its signed merge marker requires a host that supplies version freshness. The published 2.0.0 Duration build continues to use seconds.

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

[Collection configuration](pims-types.json) lists released package names, npm scope and registry settings for the CLI. The build stages [Duration](experiments/v2/duration.ts), [TagSet](experiments/v2/tag-set.ts) and [String](experiments/v2/string.ts) under `dist/api2/<name>`. The `types` directory supplies validation, interpretation, application and diff helpers. Generated releases, private keys and downloads stay outside Git.

## Data type API 2.0.0

The [contract](contracts/v2/README.md) and [examples](contracts/v2/examples.json) define six required operations. Descriptions depend on settings. Merge takes ordered histories and returns effective edits, a partial result or a request for review. Run `npm run test:contract` for the contract subset. The full suite includes all three implementations.

The only supported interface is 2.0.0. Package versions remain independent. Duration and TagSet 2.0.0 implement this interface. Historical 1.0.0 bundles and pins must stay intact. No automatic publication or migration occurs.

## Verify a staged API 2 release

Use a trusted CLI and independent pins. The example assumes locally prepared releases in `releases`. Exercise executes the selected code and [collection checks](test/checks.ts) in Node and requires `tar`.

```sh
node ../pims-cli/dist/cli.js verify 2.0.0 releases
node ../pims-cli/dist/cli.js exercise 2.0.0 releases
```

See the [CLI guide](https://github.com/thecist/pims-cli#release-workflow) for the separate signing and publication steps.

## Identity and trust

Keep `pins/<name>/<version>.json` in a trusted place independent of the distribution service. Each pin contains the package ID, exact version, archive SHA-256 and manifest SHA-256. Anyone who can replace both the pins and the verifier could substitute another package.

The ID is the SHA-256 of the signed creation record. The record contains the type kind, initial and recovery Ed25519 public keys and a random 32-byte nonce. Keys use base64 SPKI and record signatures use base64. Signed records use compact UTF-8 JSON with recursively sorted object keys and preserved array order. The detached release signature covers the exact manifest bytes. Release locations and human-readable publisher names can change independently of identity.

A rotation signs the hash of the preceding signed record, the authority used and the successor public key. The manifest carries the complete chain. Offline checks establish the history in the pin. Discovery of newer revocations and resolution of competing histories remain open. Existing fields keep their exact pins until someone explicitly authorizes migration.
