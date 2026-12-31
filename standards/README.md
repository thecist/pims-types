# Input standards under review

These are unsigned authoring sources. The signed 3.0.0 releases predate this format. Passing compatibility checks does not modify their claims.

| Source | Claim | Behavior |
| --- | --- | --- |
| [Text](text.json) | `pims.text.edit@1` | Insert, delete, replace, append and prepend |
| [Duration](duration.json) | `pims.duration.edit@1` | Set and adjust by integer milliseconds |
| [Tags](tags.json) | `pims.tags.change@1` | Ordered removals and additions |

Choose a whole group or individual versioned operations. For example, a Markdown source editor can use `{"standards":["pims.text.replace@1"]}` without claiming the other four text operations. A group may import signed operations from another author. Use the original ID and signed envelope when behavior is identical. A different position unit or different rejection rule needs its own definition.

Each operation provides a self-contained JSON Schema 2020-12 input, behavior and examples. Object property order is immaterial. The `kind` and public parameter names are exact. Each type defines its defaults, constraints and internal representation. [Configured examples](../test/configured-inputs.json) exercise the separate value schemas. [Sequences](text-sequences.json) cover intermediate states and atomic failure.

## Next local builds

`npm run build` stages [String](../experiments/next/string.ts), [TagSet](../experiments/next/tag-set.ts), [Duration](../experiments/next/duration.ts) and a [Markdown source fixture](../experiments/next/markdown.ts) separately under `dist/next`. The version `0.0.0` identifies unsigned fixtures. A publication version has not been selected. The proposed operation IDs are still drafts. No signed 3.0.0 pin, archived source or replay path has changed.

String counts Unicode 17.0 extended grapheme clusters from zero before every input. In `A👩‍💻B`, the woman, zero-width joiner and laptop form one cluster. Deleting `[1,2)` or pressing Backspace immediately after that cluster leaves `AB`. The type converts once to its internal code point edits and protects boundaries during reconciliation. Its public settings have no unit switch. The same clusters count toward `minLength` and `maxLength`. String counts the result after each input, including characters joined across the edit. Appending 👩‍💻 to an empty field with a maximum of one works. Inserting U+200D at gap 1 of 👩💻 leaves only one character. A minimum of two rejects that change and keeps 👩💻.

The root value schema can include a reusable `x-pims-length` annotation. Supply `minimum`, `maximum` or both as inclusive nonnegative safe integers. The optional `unit` is a plain label. The optional `measurement` identifies a counting rule. Unknown rules leave the bounds useful. String and Markdown source declare `unicode-grapheme-17.0.0` and count the whole result, including joins. Markdown counts the asterisks in `**tea**` for a total of seven. TagSet keeps its native array schema and also exposes a configured limit in tags. Ordinary JSON Schema string length keywords count code points. String enforces its visible limits in the type and its range engine.

```json
{"x-pims-length":{"maximum":100,"unit":"source characters","measurement":"unicode-grapheme-17.0.0"}}
```

```json
{"x-pims-length":{"maximum":4,"unit":"tags"}}
```

Types can implement synchronous `measureLength(value, settings)` for their own values. Return a nonnegative safe integer. The host includes `valueLength` for a present value on cell reads and `proposedLength` for the submitted result on a proposal response when available. Neither count is stored. The six required API 2 methods stay unchanged. Counting never changes an operation’s positions. A late count for a previously submitted value belongs to that value alone.

All four candidates opt into `pims.rejection.v1` and supply plain-text explanations. A blank structured tag produces “Tag names cannot be blank.” A field capped at 60000 ms rejects 60001 ms with “This field allows at most 60000 milliseconds.” The host conveys a deliberate rejection as `type_rejected`, keeping runtime failures separate. For example, the failed join above reports “This edit would leave 1 character. This field requires at least 2.”

Tags can occur on both sides. Remove each item, then add each item. A neutral removal and addition are recorded independently and cannot resurrect a concurrent removal. To add first and remove second, submit two inputs. The schema admits any string. The next TagSet retains its existing policy of rejecting empty or padded names in structured inputs and trimming the single-string shortcut.

## Troubleshooting

| What went wrong | Responsible party |
| --- | --- |
| Incorrect operation sent | Renderer author |
| Correct operation interpreted incorrectly | Data type author |
| Ambiguous expected behavior | Operation spec author |
| Incorrectly preserved history or permissions | PIMS host |

Build the self-contained reference with `npm run reference` and open `dist/PIMS-input-standards.html`. It includes named examples, computed schema results and downloads of the input sources. Run `npm run test:renderers` from this repository after building the CLI and installing dependencies in all four sibling repositories. This cross-check uses the three editors with simulated input events, a real host interpreter and temporarily signed packages.

## Check without publication

Choose one configuration per complete conformance run. An author may set `pimsStandardSettings` in the type package or supply a settings file to `standards:check`. The default is `{}`. Both successful and rejected inputs use those settings across every operation. The [configured regressions](../test/configured-inputs.json) run separately and do not participate in the portable claims.

Run `npm test` to test all cases against the staged implementations. For host verification, prepare sibling `pims` and `pims-cli` checkouts with dependencies installed and the CLI built. Set `PIMS_TEST_HOST` and `PIMS_TEST_CLI` to override the locations. Then run `npm run test:standards`. The integration test uses temporary keys and a disposable installation. It removes the source, moves the installed packages, extracts a standard, checks one operation and confirms that substitution or incompatible behavior cannot change the active lock. No project key is read.

With a disposable PostgreSQL URL in `PIMS_TEST_DATABASE_URL`, run `npm run test:resolutions:integration` for read-only discovery, rejection of unauthorized writes, failed batches, history and restart checks. Use the CLI's standards workflow to prepare a new package for a separately approved release. Do not repack existing pins.

## Reproduce the Markdown source edit

Install dependencies in the four sibling repositories and build the CLI and renderers. From the types repository, set `PIMS_TEST_DATABASE_URL` to a disposable PostgreSQL database with permission to create test schemas. Run `npm run demo:markdown`. The [automated demonstration](../test/interoperability.integration.mjs) uses temporary test signers and isolated sessions. Only the test uses synthetic identities.

The renderer starts first with reviewed operation digests and no new type adapters. Introduce Markdown with its own identity and `characterLimit` setting. The actual Console form sends `{"kind":"replace","start":2,"end":5,"text":"coffee"}` on both String and Markdown. Both store `**coffee**` from `**tea**` through the host. The Markdown edit still succeeds when the optional length annotation is hidden. The host rejects an oversized result, even without the hint. The test verifies the saved input, grapheme translation, access denial, retained drafts, unchanged exports and history after restart. It drives the form with simulated document events and does not require a browser or an interactive sign-in.
