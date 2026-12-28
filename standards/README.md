# Input standards under review

These are unsigned authoring sources. The signed 3.0.0 releases predate this format. Passing compatibility checks does not modify their claims.

| Source | Claim | Behavior |
| --- | --- | --- |
| [Text](text.json) | `pims.text.edit@1` | Insert, delete, replace, append and prepend |
| [Duration](duration.json) | `pims.duration.edit@1` | Set and adjust by integer milliseconds |
| [Tags](tags.json) | `pims.tags.change@1` | Ordered removals and additions |

Choose a whole group or individual versioned operations. For example, a Markdown source editor can use `{"standards":["pims.text.replace@1"]}` without claiming the other four text operations. A group may import signed operations from another author. Use the original ID and signed envelope when behavior is identical. A different position unit or different rejection rule needs its own definition.

Each operation provides a self-contained JSON Schema 2020-12 input, behavior, settings and examples. Object property order is immaterial. The `kind` and public parameter names are exact. A type routes inputs through its normal `interpret` method. Cases state the expected candidate value and, where relevant, the edits that preserve intent. A rejection must leave the base intact. [Sequence checks](text-sequences.json) also exercise intermediate states and atomic failure.

## Check without publication

Run `npm test` to test all cases against the staged implementations. For host verification, prepare sibling `pims` and `pims-cli` checkouts with dependencies installed and the CLI built. Set `PIMS_TEST_HOST` and `PIMS_TEST_CLI` to override the locations. Then run `npm run test:standards`. The integration test uses temporary keys and a disposable installation. It removes the source, moves the installed packages, extracts a standard, checks one operation and confirms that substitution or incompatible behavior cannot change the active lock. No project key is read.

With a disposable PostgreSQL URL in `PIMS_TEST_DATABASE_URL`, run `npm run test:resolutions:integration` for read-only discovery, rejection of unauthorized writes, failed batches, history and restart checks. Use the CLI's standards workflow to prepare a new package for a separately approved release. Do not repack existing pins.
