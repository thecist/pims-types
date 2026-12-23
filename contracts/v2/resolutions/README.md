# Resolution lists · API 2 draft

A signed package opts into the new `merge` result with `"pimsMerge":"pims.resolutions.v1"` in its archived package.json. The six operations, configured schemas, isolated runtime and [ordered merge request](../README.md) stay the same. An optional second declaration supports more than one interpreted edit per input. The [original format](../merge-result.schema.json) remains authoritative for unmarked releases and their historical decisions. Never infer either declaration from a package name, version number or response shape. Use a compatible host with these draft packages.

[TypeScript](contract.ts) · [Draft 2020-12 schema](result.schema.json) · [Replay checks](check.ts)

## Version freshness

The signed marker `"pimsMerge":"pims.resolutions.v2"` opts into the same resolution list and adds one required argument to the four-argument merge call.

```ts
merge(base, committedEdits, proposedEdits, settings, {baseIsCurrent})
```

The fifth argument contains exactly one boolean. The host derives it from the actual intervening cell versions in the reviewed history. An intervening version can have zero effective operations, so a false value with an empty log is valid. A true value requires an empty committed log. The first four arguments retain the [ordered request](../README.md) and contain no identity, grants or approval metadata. The caller cannot submit its own freshness flag. The older resolution marker and unmarked signed packages continue to receive four arguments. The type API version remains 2.0.0. Hosts without support for the new marker must reject it.

## What a Partial records

A Partial resolves at least one original operation and leaves at least one for the author. The amount of work settled and the number of effective edits are separate. An approved Partial always records a version, even with `effectiveEdits: []`. The type supplies a reason. The original operations and indices stay in the proposal. A fresh revision requires an explicit submission.

For example, two authors start from Sam. One replaces it with Alex. The other changes the old a to i and adds a question mark. Alex fills a four-character field. String can resolve the displaced letter and return only the last edit.

```json
{
  "selectedId": "independent",
  "resolutions": [
    {
      "kind": "Partial",
      "id": "independent",
      "label": "Keep Alex and revise the punctuation",
      "effectiveEdits": [],
      "unresolvedIndices": [1],
      "reason": "The old letter was replaced. The question mark exceeds the length limit."
    }
  ]
}
```

This offer requires Partial approval. Returning every index is invalid. Use Return when nothing is resolved and Apply when everything is resolved. Both draft markers allow an empty effective list in a Partial. The unmarked API 2 contract still requires a nonempty list for a Partial.

## One result per exact submitted revision

```json
{
  "resolutions": [
    {"id":"in-order","kind":"Partial","label":"Apply what fits in submission order","effectiveEdits":[{"kind":"TagsChanged","add":["bug"],"remove":[]}],"unresolvedIndices":[1],"reason":"Tag limit of 2 reached. Remove 1 tag or request fewer additions."}
  ],
  "selectedId": "in-order"
}
```

Here the author adds bug then urgent. The current value already contains work and the configured limit is two. The ordered TagSet selects one Partial. Other types may offer multiple alternatives of the same kind. Reversing an offer list changes presentation only.

Every offer has an opaque unique ID and a nonblank label. This draft requires 1–32 offers, each ID at most 160 code points. Even a type with no acceptable change can offer a full Return for review. Require a selected ID present in the list, or an explicit null with a reason. Null derives NeedsReview even with just one offer. Never nest offers, infer a selection, or execute a different ID when the preferred one cannot proceed.

| Kind | Meaning | Required payload |
| --- | --- | --- |
| Apply | Satisfy the complete intent and record a cell version when approved. An empty edit sequence can express already satisfied intent. | Effective edits against the head |
| Partial | Commit a safe independent portion. Preserve unresolved original intent for revision. | Effective edits (possibly empty), reason and strictly increasing zero-based unresolved indices forming a nonempty proper subset |
| Return | Send the entire proposal back, retaining its identity, original context and operations. Leave the cell and version unchanged. | Reason only, with no effective edits or indices |

Keep interpreted operations whole. The type must establish independence even when later edits depend on earlier ones. Preserve the original base, input order and interpreted edits. A snapshot diff cannot recover the author's intent. Never automatically resubmit.

## Ordered interpretation

A resolution-list package may also declare `"pimsInterpret":"pims.operations.v1"`. For that pin alone, every call to `interpret` returns one closed object `{"operations":[...]}` containing at least one edit. Other packages still return exactly one edit, even if that edit is an array or has an operations property. Reject unknown formats and an operations declaration without the resolution-list marker.

Process each input on the value produced by the preceding input. Replay its operations in order and validate the result before moving on. Keep the exact input sequence, the flattened edits and one zero-based source index per edit. For inputs consisting of an ordered add of z and a, then a separate addition of b, the mapping is `[0,0,1]`. A Partial with `unresolvedIndices:[1,2]` returns the interpreted additions of a and b. An oversized standalone draft is invalid before reconciliation.

A full Return retains every original operation. For this opt-in, the package's selected Apply on the author's base with no intervening edits can supply a separate retry draft. Verify that its effective edits reproduce the submitted value. No selection, an invalid result or any other outcome leaves the original receipt available without this hint. A renderer that understands the pin may use the hint to start a private revision. Reinterpret and validate that revision on submission.

## Behaviors to try in the local adapters

The three adapters below provide an `autoResolveConflicts` setting. With it enabled they select one valid offer for each valid merge. They aim to complete the work where the original intent and constraints permit it. A Partial or Return is appropriate when an Apply would change the meaning of an edit or violate a limit. A reviewer alternative can still require an explicit choice, such as transferring a vanished selection to different text.

This preference belongs to these implementations. Other types can define their own settings, strategies and reasons for leaving a choice open. A host must never infer a preference or a selection guarantee from a setting name.

- [Duration](../../../experiments/resolutions/duration.md) opts into the freshness argument. It stores integer milliseconds and interprets sets and signed adjustments. Starting at 30 minutes, +15m and +10m produce separate targets of 45 and 40 minutes. The owner can require a fresh revision or select the incoming target. Equal targets are satisfied through an empty Apply.
- [TagSet](../../../experiments/resolutions/tag-set.ts) opts into ordered interpretation. A bare input string means one tag, including any commas. An input such as `{"kind":"TagsChanged","add":["z","a"],"remove":["old"]}` becomes a removal and two ordered additions. A redundant add, a cancelled add or a remove and re-add of an original tag leaves membership unchanged. A duplicate add retains its place. Cancelling then re-adding a new tag gives it a fresh place. Preserve other committed tags, remove first, then fill free slots in submission order. Stored membership stays sorted. An overflow selects one Partial if a change fits, or a full Return if nothing fits or the whole proposal is atomic. Disabling reconciliation leaves concurrent decisions to a reviewer. A neutral Apply may have zero effective edits.
- [String](../../../experiments/resolutions/string.md) keeps ordered Unicode edits and enforces the field’s editing unit. An ordinary conflict can favor incoming text. If a replacement removes the original target, String can resolve the displaced operation and apply independent surrounding edits. A separate blocked operation can still need revision. Only the selected resolution is eligible for automatic approval.

The adapters demonstrate choices within the draft. They do not modify the signed Duration and TagSet builds. The [redesign checks](../../../test/redesign.test.ts) and [ordered membership tests](../../../test/tagset-ordered.test.ts) exercise these cases. [Integration tests](../../../test/resolutions.integration.mjs) cover pending approvals and the persisted result.

## Execution and review

The type receives only domain arguments. The host checks the pinned format, original history, every candidate and every remaining index before offering anything. It verifies permissions, the exact pending revision and current head again at decision time. A malformed alternative invalidates the entire plan. Automatic approval executes only the selected resolution when the owner's field policy covers its kind. Otherwise the proposal waits. A manual reviewer may choose any offered ID. Reviewers cannot supply edited operations. A custom change needs its own proposal.

A reviewer can resolve a pending revision only through an offered ID. Approval of a non-null selection uses that exact ID. With no selection the reviewer must explicitly choose an ID, even for a single Return. Generic keep, accept-proposal and direct return actions cannot bypass an offer list. Rejection and withdrawal can close a revision without accepting any changes or recording a resolution. They cannot carry edits or a resolution ID.

Record the chosen ID, decision actor, outcome and partial indices separately from the submitted intent. Apply and Partial record effective edits on the next cell version. A Return records a private decision and advances the authorized change feed without a cell write. The author can read the current authorized history and submit another revision. Retrying the same request yields its original receipt.
