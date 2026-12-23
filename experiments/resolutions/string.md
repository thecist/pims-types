# String · Resolution list draft

The [String implementation](string.ts) owns field validation, interpretation, merge offers, reasons and selection. Run `npm test` to build the self-contained entry at `dist/resolutions/string/index.js`. The [original experiment](../v2/string.md) remains available for compatibility checks. The [resolution contract](../../contracts/v2/resolutions/README.md) governs all decisions on this draft.

## Field settings and coordinates

String preserves the exact Unicode value, including accents, whitespace, joined emoji and literal markup. Empty and absent remain distinct. The host manages absence. The normal defaults are zero to 65,536 code points, newlines allowed, automatic conflict resolution off and `useGraphemeClusters` off.

A String editor reads `useGraphemeClusters` from the field and supports both units. With the toggle on, one editing position spans one extended grapheme cluster. The package always interprets and records zero-based, half-open **code point ranges** in the edit's pre-state. Convert a gesture or a numeric position in the active unit once. Pass the exact resulting operation to `interpret`. Reject a range that bisects a cluster in cluster mode. Never reinterpret stored positions as the user changes settings.

```js
import string from './dist/resolutions/string/index.js';
import {positionEdit} from './dist/resolutions/string/graphemes.js';

const value = 'A👩‍💻B';
const settings = {useGraphemeClusters:true};
const gesture = {kind:'delete',start:1,end:2};
const input = positionEdit(value, gesture, settings);
const edit = string.interpret(value, input, settings); // [1,4) in code points
const next = string.apply(value, edit);                // AB
```

With the toggle off the same gesture addresses [1,2) in code points. Clients that already have code point ranges can submit them directly. The companion module exports `offsets` and `units` for editors. It uses the same data as the six-operation entry. A client that cannot honor the configured unit should leave the field read-only. Length bounds always use code points.

## Concurrent operations

A positional insertion stays relative to the edited draft. An append follows the live end. An explicit replacement differs from a deletion followed by a new insertion. Preserve the original operations and their order. Keep replay edits and the original proposal separate.

| Common base | Committed work | Incoming work | With automatic resolution enabled |
| --- | --- | --- | --- |
| Sam | Change the name to Alex | Replace [1,2) with i | Return the inner edit and keep Alex. A reviewer can choose Aiex. |
| Sam | Delete the name, then insert Alex | Replace [1,2) with i | Return the inner edit and keep Alex. The gap alternative yields Alexi. |
| Sam | Replace the name with Alex | Replace [1,2) with i, then append ! | Partial produces Alex! and retains the old letter edit for revision. |
| Sam | Replace [1,2) with i, then append ! | Replace [0,3) with Alex | Apply produces Alex! and keeps the separate punctuation. |
| Alex | No change | Replace [1,2) with i, then append ! | Apply produces Aiex! because the author saw Alex. |
| Sam Lee | Replace [0,7) with Alex | Replace [0,3) with Sue | Return keeps Alex. An explicit reviewer can choose Suex. |
| Sam Lee | Replace [0,7) with Alex | Replace [1,3) with ue | Return keeps Alex. The author saw the same draft, Sue Lee. |
| Sam Lee | Replace [0,7) with Alex | Replace [4,7) with Sue | Return keeps Alex at the other shared edge too. |
| Sam Lee | Replace [0,7) with Alex | Replace [0,3) with Sue, then append ! | Partial produces Alex! in this order. The reverse order produces Alex! through Apply. |
| Alex | No change | Replace [0,3) with Sue | A fresh edit of Ale produces Suex. |
| Meet Sam Lee today | Replace [5,12) with Alex | Replace [6,7) with i, insert ) at 12, then ( at 5 | Partial produces Meet (Alex) today. |
| Meet Sam Lee today | Replace [5,12) with Alex | Paste (Sim Lee) over [5,12) | An equal-range replacement produces Meet (Sim Lee) today. |
| Sam | Change the middle letter to i | Replace [0,3) with Alex | Apply the whole replacement, producing Alex. |
| Sam | Prepend Z | Replace [1,2) with i | Apply the moved edit, producing ZSim. |
| Sam | Replace [1,2) with b | Replace [1,2) with i | Apply the incoming replacement, producing Sim. |

String traces each edit through its author's earlier operations and the changes since their common base. When a replacement or removal covers the original target and extends beyond it on at least one side, the old edit loses its target. The ranges may share a start or an end. A separate insertion at either boundary still sits outside the selection. An edit to surviving text follows it. Exact ties and overlaps that cross a boundary retain the ordered range transform. No language or word boundaries enter the decision.

When a target disappears, the draft can select a Partial for independent text on either side, including positional insertions. Edits that change the same local output stay together, so deleting an inserted prefix together with the disputed text cannot accidentally preserve that prefix. The original proposal and actual merged value must satisfy the field limits. If nothing independent can be applied safely, the draft selects Return. A valid alternative using the old offset or the surviving gap remains available to an explicit reviewer. With automatic conflict resolution off, the type leaves the conflicting choice to a reviewer.

When an edit would split a cluster newly formed by another edit, the type withholds that candidate and explains the return. An append can still attach a mark to a new neighbor after an earlier deletion.

An independent trailing append or prepend may be accepted alone after a disputed fixed-width replacement. On overflow, disjoint fixed-width replacements may be accepted while a final append or prepend goes back. Other operations stay whole. A Partial points to ordered original indices. A full Return leaves the cell version unchanged. Only the field's policy and the host can authorize execution. The author decides whether to revise.

## Reproducible segmentation

The [boundary code](graphemes.ts) implements [Unicode 17.0.0 extended grapheme rules](https://www.unicode.org/reports/tr29/tr29-47.html#Grapheme_Cluster_Boundary_Rules) without a locale or platform segmenter. The tables and conformance vectors carry the Unicode license. Both are checked in, so an ordinary build needs no network access. Treat a future segmentation change as part of the type release and pin.

For regeneration, put the following files together in a directory, keeping their basenames.

- [GraphemeBreakProperty.txt](https://www.unicode.org/Public/17.0.0/ucd/auxiliary/GraphemeBreakProperty.txt)
- [GraphemeBreakTest.txt](https://www.unicode.org/Public/17.0.0/ucd/auxiliary/GraphemeBreakTest.txt)
- [DerivedCoreProperties.txt](https://www.unicode.org/Public/17.0.0/ucd/DerivedCoreProperties.txt)
- [emoji-data.txt](https://www.unicode.org/Public/17.0.0/ucd/emoji/emoji-data.txt)
- [LICENSE.txt](https://www.unicode.org/license.txt)

Run `node scripts/update-graphemes.mjs PATH_TO_DIRECTORY` from the repository root. The script checks the four Unicode data hashes. Check the generated changes and run `npm test`. The [conformance suite](../../test/graphemes.test.ts) covers all 766 vectors. The [signed fixture checks](../../test/resolutions.integration.mjs) cover replay, decision receipts, the guest budget and unchanged state after a denied edit.
