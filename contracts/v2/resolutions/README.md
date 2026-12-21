# Resolution lists · API 2 draft

This experiment replaces the result of one operation, `merge`. A fixture opts in with `"pimsMerge":"pims.resolutions.v1"` in its signed package.json. The six operations, configured schemas, isolated runtime and [ordered request](../README.md) stay the same. The [original result format](../merge-result.schema.json) remains authoritative for unmarked releases and their historical decisions. Never infer a format from the package name, version number or shape of a response. Old hosts require an update before using these draft packages.

[TypeScript](contract.ts) · [Draft 2020-12 schema](result.schema.json) · [Replay checks](check.ts)

## One result per exact submitted revision

```json
{
  "resolutions": [
    {"id":"back","kind":"Return","label":"Return both tags","reason":"Only one slot remains."},
    {"id":"bug","kind":"Partial","label":"Add bug","effectiveEdits":[{"kind":"TagsChanged","add":["bug"],"remove":[]}],"unresolvedIndices":[1],"reason":"Urgent still needs a slot."},
    {"id":"urgent","kind":"Partial","label":"Add urgent","effectiveEdits":[{"kind":"TagsChanged","add":["urgent"],"remove":[]}],"unresolvedIndices":[0],"reason":"Bug still needs a slot."}
  ],
  "selectedId": null,
  "reason": "Choose a tag for the remaining slot."
}
```

Here the incoming operations add bug and urgent separately. The head already contains work and the configured limit is two. Reversing the array changes presentation only. A type could instead select `"urgent"` if its rules supported that choice.

Every offer has an opaque unique ID and a nonblank label. This draft requires 1–32 offers, each ID at most 160 code points. Even a type with no acceptable change can offer a full Return for review. Require a selected ID present in the list, or an explicit null with a reason. Null derives NeedsReview even with just one offer. Never nest offers, infer a selection, or execute a different ID when the preferred one cannot proceed.

| Kind | Meaning | Required payload |
| --- | --- | --- |
| Apply | Satisfy the complete intent and record a cell version when approved. An empty edit sequence can express already satisfied intent. | Effective edits against the head |
| Partial | Commit a safe independent portion. Preserve unresolved original intent for revision. | Nonempty effective edits, reason and strictly increasing zero-based unresolved indices forming a nonempty proper subset |
| Return | Send the entire proposal back, retaining its identity, original context and operations. Leave the cell and version unchanged. | Reason only, with no effective edits or indices |

Keep operations whole in this revision. The type must establish independence even when later edits depend on earlier ones. The original base, interpreted operations, input order and indices allow the author to inspect what remains. A snapshot diff cannot recover that intent. Never automatically resubmit. A future extension for splitting operations would need explicit remainder semantics.

## Behaviors to try in the local adapters

- [Duration](../../../experiments/resolutions/duration.ts) continues to combine independent adjustments. Start at 10 minutes, double it and submit a delayed +5 minutes. The order matters. The type leaves the choice open between a Return at 20 and applying the adjustment at 25.
- [TagSet](../../../experiments/resolutions/tag-set.ts) keeps overlapping tag operations together, including compound edits. With three separate additions competing for two slots, it offers the three pairs and a Return. A shared removal can free space in each option. No ordering implies priority. If more than 31 partial choices would be needed, the draft offers only a Return with an explanation and waits for review. Atomic mode prevents splitting.
- [String](../../../experiments/resolutions/string.ts) keeps the [ordered Unicode editing model](../../../experiments/v2/string.md). Automatic conflict resolution favors the incoming text only in contested ranges. With that setting off, an overlap has no selection. A reviewer can accept a final append or prepend alone when a single preceding fixed-width replacement conflicts. For length overflow, a sequence of independent, disjoint, fixed-width replacements can apply while a final append or prepend goes back. Other overflows return the whole proposal. Automatic selection of these splits or returns requires automatic conflict resolution. Owner approval remains separate.

The adapters demonstrate choices within the draft. They do not modify the signed Duration and TagSet builds. The [redesign checks](../../../test/redesign.test.ts) exercise these cases. [Integration tests](../../../test/resolutions.integration.mjs) cover pending approvals and the persisted result.

## Execution and review

The type receives only domain arguments. The host checks the pinned format, original history, every candidate and every remaining index before offering anything. It verifies permissions, the exact pending revision and current head again at decision time. A malformed alternative invalidates the entire plan. Automatic approval executes only the selected resolution when the owner's field policy covers its kind. Otherwise the proposal waits. A manual reviewer may choose any offered ID. Reviewers cannot supply edited operations. A custom change needs its own proposal.

Preserve the host's separate review actions. Record the chosen ID, decision actor, outcome and partial indices separately from the submitted intent. Apply and Partial record effective edits on the next cell version. A Return records a private decision and advances the authorized change feed without a cell write. The author can read the current authorized history and submit another revision. Retrying the same request yields its original receipt.
