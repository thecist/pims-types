# PIMS data types

This collection owns the Duration and TagSet implementations, the public signing identities, the exact version pins, and the draft data type contract. The [host](https://github.com/thecist/PIMS) consumes verified installations. [pims-cli](https://github.com/thecist/pims-cli) owns package signing, verification, installation and registry access. The [renderers](https://github.com/thecist/pims-renderers) choose their own presentation and presets.

## Build and test

Use Node.js 24 or newer. No host, signing key or AWS account is needed for these checks.

```sh
npm ci --ignore-scripts
npm test
```

[Collection configuration](pims-types.json) lists package names, npm scope and registry settings for the CLI. The release builder reads the compiled `dist/types` output. The signed API 1.0.0 packages stay independent and ship their own contract implementation. Generated releases, downloads and private keys stay outside Git.

## Verify an existing release

With the CLI built in a sibling checkout and the original 1.0.0 downloads present here, run these commands from this directory. The first checks the signed files. The second runs the trusted package examples in [test/checks.ts](test/checks.ts) using the local Node process and requires `tar`.

```sh
node ../pims-cli/dist/cli.js verify 1.0.0 downloads
node ../pims-cli/dist/cli.js exercise 1.0.0 downloads
```

See the [CLI guide](https://github.com/thecist/pims-cli#release-workflow) for fetching, preparing and publishing versions. Preserve existing identities and pins. A release requires a new version whenever signed contents change.

## Next type contract

The [API 2.0.0 integration draft](contracts/v2/README.md) proposes a configured value schema, ordered histories and partial reconciliation. It includes [JSON examples](contracts/v2/examples.json), two merge schemas and optional TypeScript declarations. Run `npm run test:contract` after installing the development dependencies to check the draft. The regular `npm test` command includes these checks.

Run `npm test` for the complete suite, including the experimental [Duration](experiments/v2/duration.ts) and [TagSet](experiments/v2/tag-set.ts) implementations. Both use the original value operations and implement `describe(settings)` and ordered reconciliation. The build stages self-contained files in `dist/api2/<name>` for the CLI's explicit `--api 2.0.0` option and compiles [the matching exercise](test/checks-v2.ts). The target package version is independently 2.0.0. Building never signs or publishes an artifact. Preserve the API 1 entries, identity records, pins and downloads.

The offline collaboration simulator can consume the compiled development files under `dist/experiments/v2` and `dist/contracts/v2`. It embeds them separately from its verified release catalog. No field binding, migration or publication is part of this experiment.

## Type API 1.0.0

A type exports `settingsSchema` and five operations. The field supplies settings as an object, using `{}` for defaults. Values, edits and merge results travel as JSON. Inputs outside the declared domain throw during interpretation or application.

| Operation | Behavior |
| --- | --- |
| `validate(value, settings)` | Check the stored representation and field limits. Invalid settings fail validation. |
| `interpret(current, input, settings)` | Convert a user instruction or structured edit into an edit and check the result against the field limits. |
| `apply(current, edit)` | Replay an operation using the pinned implementation. Validate the candidate against the active field settings before committing a new change. |
| `diff(previous, next)` | Produce an edit that reproduces the target snapshot. Preserve the interpreted edit for history. |
| `merge(base, left, right, settings)` | Both edits refer to the base. The left edit has committed. Apply an `Apply` result to the current value after the left edit. A `NeedsReview` result retains both edits and a reason. |

**Duration** stores `{ "seconds": 900 }` for 15 minutes. Durations are nonnegative safe integers in seconds. Inputs include `1h 30m`, `+15m`, `-30s` and `*2`. Starting at 15 minutes, adding 15 records `MinutesAdded`, doubling records `Multiplied`, and a snapshot diff to 30 minutes records `SecondsSet`. Concurrent increments combine when the result is valid. Mixed multiplication and addition require review. A field can set `maxSeconds`.

**TagSet** stores a sorted array of unique, trimmed, nonempty, case-sensitive strings in UTF-16 code unit order. A string adds one tag. A structured edit such as `{"kind":"TagsChanged","add":["work"],"remove":["home"]}` describes sorted, disjoint changes. Opposite changes to the same tag require review. A field can set `maxTags`.

Both types default to automatic merging of compatible edits. Set `autoResolveConflicts` to `false` to request review. Approval of a change is a separate host decision.

## Identity and trust

Keep `pins/<name>/<version>.json` in a trusted place independent of the distribution service. Each pin contains the package ID, exact version, archive SHA-256 and manifest SHA-256. Anyone who can replace both the pins and the verifier could substitute another package.

The ID is the SHA-256 of the signed creation record. The record contains the type kind, initial and recovery Ed25519 public keys and a random 32-byte nonce. Keys use base64 SPKI and record signatures use base64. Signed records use compact UTF-8 JSON with recursively sorted object keys and preserved array order. The detached release signature covers the exact manifest bytes. Release locations and human-readable publisher names can change independently of identity.

A rotation signs the hash of the preceding signed record, the authority used and the successor public key. The manifest carries the complete chain. Offline checks establish the history in the pin. Discovery of newer revocations and resolution of competing histories remain open. Existing fields keep their exact pins until someone explicitly authorizes migration.
