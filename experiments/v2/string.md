# String · Original API 2 compatibility experiment

These examples describe the original unmarked result format. See the [current resolution-list String](../resolutions/string.md) for the revised selection behavior, grapheme setting and full Return.

String stores an exact JSON string. Spaces, accents, line endings, HTML entities and Markdown syntax survive unchanged. The empty string is present. Only the host manages absence. Lone UTF-16 surrogates are invalid.

This is an unreleased [API 2](../../contracts/v2/README.md) implementation. The [entry point](string.ts) owns reconciliation and the [value helpers](../../types/string.ts) implement the editing operations. Building it leaves the published collection, existing fields and release pins alone.

## Settings in this implementation

| Key | Default | Meaning |
| --- | --- | --- |
| `minLength` | `0` | Minimum number of Unicode code points |
| `maxLength` | `65536` | Maximum number of Unicode code points |
| `allowNewlines` | `true` | Disable to reject CR, LF, NEL, line separator and paragraph separator |
| `autoResolveConflicts` | `false` | Enable to choose the incoming edit where operations conflict |

Both lengths must be integers from 0 through 65,536 inclusive. The minimum cannot exceed the maximum. Unknown settings and extra input properties fail validation.

## Send the operation the author used

Positions start at zero and count Unicode code points in the text immediately before each edit. A range includes its start and excludes its end. Delete and replace require a nonempty selection.

| Input and interpreted edit | Intent |
| --- | --- |
| `{"kind":"insert","at":5,"text":"!"}` | Insert at a particular gap |
| `{"kind":"delete","start":1,"end":4}` | Remove the selection |
| `{"kind":"replace","start":1,"end":2,"text":"i"}` | Replace the selection as one operation |
| `{"kind":"prepend","text":"Dear "}` | Add to the live beginning |
| `{"kind":"append","text":"!"}` | Add to the live end |

An editor can map a Backspace gesture to `[1,4)` in `A👩‍💻B` to remove the whole emoji. Removing only `[2,3)` gives `A👩💻B`. The renderer must convert UTF-16 selections to code points. An HTML length limit alone counts the wrong units for supplementary characters. A concurrent joiner insertion and deletion of the adjacent emoji can leave an isolated U+200D. String preserves those code points even with automatic resolution off. It has no grapheme repair, word selection, markup semantics or cursor signals.

## What happens to a delayed edit

The host retains the original edits. String maps proposed ranges to the shared base and transforms them through the ordered committed operations. It emits effective edits relative to the current text. `diff` creates a replayable snapshot edit and cannot recover intent. The approach draws on [Google's description of operational transformation](https://googledrive.blogspot.com/2010/09/whats-different-about-new-google-docs_22.html). These tie rules belong to this implementation.

| Shared text | Already committed | Incoming | Result with automatic resolution |
| --- | --- | --- | --- |
| `Hello` | Append ` world` | Insert `!` at 5 | `Hello! world` |
| `Hello` | Append ` world` | Append `!` | `Hello world!` |
| `ab` | Insert `X` at 1 | Insert `Y` at 1 | `aXYb` |
| `Sam` | Replace all three with `Alex` | Replace [1,2) with `i` | `Aiex` |
| `Sam` | Replace [1,2) with `i` | Replace all three with `Alex` | `Alex` |
| `Sam` | Delete all three, then insert `Alex` at 0 | Replace [1,2) with `i` | `Alexi` |
| `Pay $100` | Change the amount to 200 and append ` by Friday` | Change the amount to 300 | `Pay $300 by Friday` |

A full selection spans an earlier replacement. A smaller edit keeps its offset inside that replacement, capped at its new end so it cannot overwrite a following character. A deletion can collapse that range to a gap. A later insertion at the gap then follows the same ordering as other positional inserts, which explains the `Alexi` result. Send a single `replace` for an actual replacement.

Independent edits combine in either mode. Overlapping deletions remove the union. For conflicting edits, the default is `NeedsReview` with valid choices. With automatic resolution on, the incoming edit wins inside the conflict even if it was written earlier. The type returns `Apply`. A manual field still waits for an authorized decision. An automatic field may commit the result.

When two valid branches combine outside a length bound, both modes return `NeedsReview`. For example, adding a prefix and a suffix to `ab` can exceed a three-character limit. An authorized reviewer can return the proposal. The author can fetch the latest version and revise it. An empty `Apply` would close the submission and create a version, so it cannot implement a return.

## Run the checks

Run `npm test` for [package and replay checks](../../test/string.test.ts). The optional [integration suite](../../test/string.integration.mjs) needs the API 2 host and CLI with their dependencies installed, a built CLI, and a disposable PostgreSQL database. Set `PIMS_TEST_DATABASE_URL` to that database. The default checkouts are `../PIMS` and `../pims-cli`. Override them with `PIMS_TEST_HOST` and `PIMS_TEST_CLI`.

```sh
npm run test:string:integration
```

The suite signs a temporary fixture, installs it through the CLI, executes the package in the host runtime and tests approvals, denied requests, explicit return, history and restore. It uses isolated test sessions and creates no official signing identity.
