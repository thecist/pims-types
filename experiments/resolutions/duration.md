# Duration · Millisecond draft

The [implementation](duration.ts) stores a nonnegative, safe integer as `{"milliseconds":1800000}`. This value represents 30 minutes. The [earlier API 2 package](../v2/duration.ts) keeps its seconds and operations on its original pin. The new local package uses a separate pin and [version-aware merge format](../../contracts/v2/resolutions/README.md#version-freshness). Existing fields and history keep their original units.

## Inputs and history

The author can enter a time or supply a structured operation. `interpret` returns exactly one operation for each input. The host retains the submitted inputs in order with their interpreted operations. A minus sign means an adjustment toward a shorter duration.

| Input | Interpreted edit |
| --- | --- |
| `1h 28m 5s 3ms` | `{"kind":"set","milliseconds":5285003}` |
| `1.001s` | `{"kind":"set","milliseconds":1001}` |
| `+15m` | `{"kind":"adjust","milliseconds":900000}` |
| `-5s` | `{"kind":"adjust","milliseconds":-5000}` |
| `-1hr` or `-1h` | `{"kind":"adjust","milliseconds":-3600000}` |
| `add(5m)` | `{"kind":"adjust","milliseconds":300000}` |
| `subtract(0.5s)` or `adjust(-500)` | `{"kind":"adjust","milliseconds":-500}` |

Use descending units once each. Hours accept `h` or `hr`, minutes `m` or `min`, seconds `s` or `sec`, and milliseconds `ms`. Each term must represent a whole number of milliseconds exactly. Plain inputs need units. Explicit `set(1500)` and `adjust(-500)` take bare integer milliseconds. The two structured objects use those same units. Multiplication, division, percentages, fractional milliseconds, unknown properties and unsafe numbers are invalid. Every step must fit the configured range, even if a later edit could bring the duration back within it.

## Reconciliation

The author starts at 30 minutes, enters `+15m` followed by `-5m` and reaches 40 minutes. If the shared duration has moved to 60 minutes, the incoming target is still 40. The effective operation for accepting this proposal sets 2,400,000 milliseconds on the current head. The original two adjustments remain in the submission. A proposal has one target and stays whole.

| Setting | Draft default | Effect |
| --- | --- | --- |
| `maxMilliseconds` | `9007199254740991` | Inclusive upper bound. Zero is the lower bound. |
| `strategy` | `requireLatestVersion` | A stale, different target offers only Return. The author can explicitly revise against the latest version. |
| `strategy` alternative | `latestSubmission` | A stale, different target offers Apply of the original target and Return. The type prefers Apply. |
| `autoResolveConflicts` | `true` | When disabled, the type leaves a stale, different target unselected with a reason. |

A current edit selects Apply. A target equal to the head is already satisfied under both strategies, including when automatic conflict selection is off. The type selects Apply with no effective edits. Once approved, this still creates a version. A subsequent submission against the earlier version is stale even if the duration never changed. The owner’s field policy determines whether the selected offer can run automatically. Return preserves all work for revision without advancing the cell version or resubmitting anything.

An adjustment of zero is still a target. If someone leaves 30 minutes unchanged and sends that older proposal after the head moves to 45, `latestSubmission` selects 30. To require an explicit revision instead, use `requireLatestVersion` and leave conflict selection on. Automatic field approval is separate. When a type makes no selection, the host's existing review actions for unresolved edits still allow a qualified reviewer to keep the head or accept the exact proposal.

Run `npm test` for the [staged package checks](../../test/duration-targets.test.mjs). The [signed integration suite](../../test/resolutions.integration.mjs) exercises both strategies, zero-edit versions, approval checks, exact history and explicit revision.
