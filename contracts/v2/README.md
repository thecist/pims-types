# PIMS data type contract

**Target API 2.0.0 · December 18, 2026 · Integration draft for review**

This draft gives a renderer a description of a configured value and gives a data type enough history to reconcile a proposal. A renderer can use any language and stack. It can display values, send inputs and show review choices without running type code.

The draft leaves the signed Duration and TagSet 1.0.0 packages unchanged. The version above identifies the draft interface. It does not select or install a release.

## Why keep the operations?

Start with `["bug"]`. Alice removes `bug`, so the current shared value is `[]`. Bob works from the original value.

| Bob’s instructions | Bob’s final value | Snapshot diff | Result against Alice’s change |
| --- | --- | --- | --- |
| Add `urgent` | `["bug", "urgent"]` | Add `urgent` | Apply. The shared value becomes `["urgent"]` once approved. |
| Explicitly keep `bug`, then add `urgent` | `["bug", "urgent"]` | Add `urgent` | Partial. The same value can commit, but the request to keep `bug` must return to Bob. |

The first operation of the second proposal leaves the original value unchanged. It still expresses intent. Store it in the proposal, even if the same value can be recovered without it.

## 1. The type boundary

The following rules describe the proposed interface. Method names and argument order are language independent. The [TypeScript declarations](contract.ts) are an optional authoring aid.

- A type declares `settingsSchema`, an object schema for its settings. The host supplies the actual settings on every settings-aware call. Use `{}` for defaults if the type accepts it.
- Inputs, values, settings, edits and results must travel as JSON. Preserve array order. Object key order has no meaning. A type defines its own value, input and edit formats.
- Operations are synchronous and deterministic for the same exact release and arguments. They must leave arguments unchanged and work without ambient state, network access, credentials, a clock or randomness.
- A type sees domain data only. The host owns identities, permissions, policy, cell and proposal revisions, delivery receipts and review records. None of those enter the type as extra arguments or hidden settings.

| Operation | Required behavior |
| --- | --- |
| `describe(settings) → schema` | Derive the constraints on stored values from the supplied settings. Fail for invalid settings. |
| `validate(value, settings) → boolean` | Check the stored representation and all domain rules. Return false for invalid values or settings. |
| `interpret(current, input, settings) → edit` | Convert an instruction into a meaningful operation. Reject invalid input or a result outside the configured domain. Preserve explicit intent even when the value stays the same. |
| `apply(current, edit) → value` | Replay one operation. Reject malformed or inapplicable edits. The host validates the complete candidate under the active settings. |
| `diff(previous, next) → edit` | Produce a replayable snapshot change. For valid values, `apply(previous, diff(previous, next))` must reproduce `next`. Keep the original interpreted operations for reconciliation. |
| `merge(base, committedEdits, proposedEdits, settings) → result` | Reconcile the whole proposal against the effective shared history. Return one of the three outcomes below. |

All six operations are required for this draft. Partial reconciliation and suggested resolutions are optional capabilities. A failed operation, malformed result or incomplete history cannot authorize a write. A conflict between individually valid changes is a normal review outcome.

## 2. Describing a configured value

The draft uses [JSON Schema Draft 2020-12](https://json-schema.org/draft/2020-12). Both schemas are self-contained JSON objects declaring the dialect with `$schema`. Any references must resolve within the document. Consumers must never fetch schema dependencies during display or validation.

For a TagSet configured with `{"maxTags":2,"allowedTags":["bug","home","urgent"]}`, a possible return from `describe` is

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "array",
  "maxItems": 2,
  "uniqueItems": true,
  "items": { "type": "string", "minLength": 1, "enum": ["bug", "home", "urgent"] }
}
```

The example uses the experimental `allowedTags` setting. In the examples, `null` permits any otherwise valid tag. An empty list permits only the empty set. A zero limit must survive default handling.

**Every valid value must satisfy its description.** Include limits that depend on settings whenever the schema can express them. A passing schema check provides preliminary feedback. For example, both orders of two unique tags can pass the array schema. TagSet accepts only the canonical sorted order. The host always uses the pinned type’s `validate` for the final decision.

The host derives the value schema once for a given configuration. A field description can carry that schema alongside the exact pin, field and configuration revisions, actual settings and approval policy. Only settings are editable inputs to the derivation. A change to the pin or settings invalidates the previous description. A cached copy can still explain the original draft. It cannot authorize a write under new rules.

An unfamiliar type can display as structured read-only data. If no usable description exists, show read-only JSON. Native editing uses inputs the renderer understands.

### Optional length measurement

The [input standards draft](../../standards/README.md) adds the optional `x-pims-length` annotation to a configured value schema. Give at least one inclusive bound and optionally a plain-text unit and a measurement identifier. Keep the counting rule independent of operation coordinates. The type still validates the complete value. An unknown measurement does not disable a compatible operation.

A package using this annotation on its root value schema may also expose a synchronous `measureLength(value, settings)` method. It returns a nonnegative safe integer. This optional display capability leaves all six API 2 methods unchanged. A host can omit a missing, faulty or malformed measurement without changing the underlying result. A cell response can supply `valueLength` for the current present value. A proposal response can supply `proposedLength` for the proposed value before review. These are derived response fields. They stay outside stored values, edits, decisions and exports.

## 3. Reconciling ordered histories

The [merge request schema](merge-request.schema.json) gives names to the four positional arguments. The [result schema](merge-result.schema.json) describes their possible outcomes. These are type-level messages. The host can expose a separate protocol to renderers.

| Argument | Meaning |
| --- | --- |
| `base` | The value at the shared version the author actually saw. |
| `committedEdits` | Every effective edit committed after that version, in commit order and then in order within each commit. This can be empty. |
| `proposedEdits` | The complete nonempty ordered sequence in one exact submitted revision from one author for one cell. Preserve duplicate operations. |
| `settings` | The compatible configuration for this reconciliation. A change to the binding or rules requires a fresh check before use. |

Define `replay(value, edits)` as successive calls to `apply`, left to right. An empty sequence leaves the value unchanged.

```text
head      = replay(base, committedEdits)
proposal  = replay(base, proposedEdits)
candidate = replay(head, result.effectiveEdits)    for Apply or Partial
```

Check the base, reconstructed head and proposed value. The reconstructed head must equal the independently known shared value. The host must also check its version. Two versions can have identical values and different histories. Never substitute a snapshot diff, skip missing edits or combine histories across a change in binding without explicit compatibility rules.

Replay every selected edit from the current head. Each operation must apply successfully. Validate the complete candidate under the active settings before commit. Validating the two input branches alone is insufficient. For example, two individually permitted additions can exceed a shared limit.

## 4. Outcomes

| Result | What it means | Default approval |
| --- | --- | --- |
| `Apply` | The complete proposal is reconciled. `effectiveEdits` contains the operations to apply to the head. An empty sequence is allowed when the intent is already satisfied. | Automatic |
| `Partial` | The type certifies that a safe subset can proceed independently. Supply nonempty `effectiveEdits`, `unresolvedIndices` and a human-readable `reason`. | Manual |
| `NeedsReview` | No automatic transition is offered. Supply a `reason` and optionally a list of resolution choices. | Explicit resolution required |

The field can require approval of every result or allow automatic Partial. The type can determine that a change requires review even if approval would otherwise be automatic. The host enforces authorization and policy separately.

### Returning unresolved work

For Bob’s second proposal the type can return

```json
{
  "kind": "Partial",
  "effectiveEdits": [{ "kind": "TagsChanged", "add": ["urgent"], "remove": [] }],
  "unresolvedIndices": [0],
  "reason": "The proposal explicitly kept a removed tag."
}
```

Indices are zero-based positions in the exact submitted `proposedEdits`. They must be strictly increasing, unique, in range and identify a nonempty proper subset. The complement identifies resolved intent. The type may transform operations to work against the head, so counting effective edits cannot establish which instructions were resolved.

Keep dependent operations together. In the diagram example, removing Jobs blocks adding Cache with its two links. A separate database rename can proceed. A structurally valid split can still lose intent. If independence is uncertain, or a single compound operation cannot be split at an edit boundary, return `NeedsReview`.

After approval retain the original submission, its base and the unresolved positions. Return that context and the new shared base to the author. The author may revise or withdraw. Never automatically replay returned work on a new base.

### Offering choices

A type may include `choices` on `NeedsReview`. Each has a unique nonblank `id` within the preview, a plain-text `label` and a complete sequence of `effectiveEdits` relative to the head. An empty sequence can explicitly keep the current value. Check every offered candidate. Choices are optional and have no implicit default.

A renderer can present a label and return the selected ID. The host resolves it against the current verified preview, rechecks permission and validates the selected candidate. A reviewer’s custom rewrite requires separate attribution. A linked reviewer proposal is one possible implementation.

## 5. What the host must preserve

Keep the full original proposal and the effective transition separately. A decision covers exactly the submitted revision reviewed. Later edits stay recoverable. Before committing, recheck the current head, exact submission, field binding, settings, policy and authority. Recompute stale previews. Commit an approved outcome atomically as one new version following the shared head. Preserve its decision, provenance and effective history, even for a satisfied no-op. Returning or withdrawing work leaves committed versions intact.

The field and proposal protocol will define the surrounding messages. A renderer remains free to choose its submission boundaries and offline queue. Returning work pauses autosubmit.

## 6. Versioning and migration

| Verified API | Draft handling |
| --- | --- |
| `2.0.0` | Development target for the breaking interface. An implementation missing a required operation fails conformance. |
| Unknown or disabled | Keep the exact pin and available evidence. Do not run the package or guess compatibility from its name, method count or version ordering. |

Require exactly 2.0.0 in the signed API metadata. An exact release pin contains `id`, `version`, `digest` and `manifestDigest`. A local alias, field name or preset has no effect on identity. Access to an archive alone grants no execution permission. This draft proposes checking permission before any package evaluation, including inspection at startup. The development host checks the signed API version before loading the type.

Every migration requires explicit action and verification of every current cell. Preserving one logical field across a new revision, conversion without executing disabled code, historical recovery, concurrent writes, pending proposals and previous offline drafts remain separate design questions.

## 7. Running the checks

From the `pims-types` root with Node.js 24 or later, install the locked development dependencies and run

```sh
npm ci --ignore-scripts
npm run test:contract
```

[Examples](examples.json) are JSON so any implementation can consume them. For each description, `valid` passes both checks, `schemaOnly` passes the description alone and `invalid` fails both. For each merge, only `request` enters the operation. Compare the reconstructed `head` and `proposed` values, the result kind, effective sequence and unresolved positions. A review contains optional choice previews and no candidate. Reasons and labels can vary in wording.

The [development checker](check.ts) checks structure, cross-field constraints and replay. A small counter implements all six methods in the test suite. The diagram uses a limited replay fixture here and a working prototype in the offline playground.

### December 17 implementation trial

Run `npm test` to exercise the [experimental implementations](../../experiments/v2) with the contract checker. [These tests](../../test/experiments.test.ts) call the actual descriptions, validation and merges for all six configured schemas and the nine Duration and TagSet histories. They check replay, decision kinds, return positions, choice values and exact outcomes. The shared examples remain independent expectations.

Duration preserves additive operations, holds mixed instructions for review, and can offer a choice to apply an adjustment after a committed multiplication. TagSet accepts `allowedTags` as a list or `null`, checks canonical storage order and keeps changes that share a tag together. With `atomic: true`, a conflict holds the whole proposal. These settings and choices are experimental type behavior. The field still controls approval.

**For review** are the schema dialect, index representation, no-op behavior and choice format. Historical releases and pins remain archived.
