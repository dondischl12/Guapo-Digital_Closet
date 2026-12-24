# From fashion judgment to a recommendation

## Four questions with different answers

**Similarity** asks which other shirts could play the same role. **Compatibility** asks which shoes and trousers work with this shirt. **Suitability** asks whether that combination fits today's actual constraints. **Preference** asks whether the wearer would choose it. A good answer to the first question can be a bad answer to all the others.

[Vasileva and colleagues](https://arxiv.org/abs/1803.09196) distinguish within-type similarity from cross-type compatibility and study them on Polyvore outfits. [OutfitTransformer](https://arxiv.org/abs/2204.04812) treats compatibility prediction and finding a missing piece as tasks involving the outfit as a whole. Both are useful design references for swapping. A second blue shirt might be a close neighbor of the first. A cream shirt might do more for the combination with an olive coat and dark trousers. Judge the replacement in the full outfit.

These studies concern curated outfit data. A user's available laundry, weather, dress rules, comfort and taste add different constraints. Guapo does not run either research model, import their datasets or claim their benchmark results. The current implementation uses a prompted stylist and local rules. The weights are engineering choices subject to review.

## What ships in this revision

| Responsibility | iPhone | Website or server |
| --- | --- | --- |
| Candidate eligibility | [CandidatePool](../../ios/Packages/GuapoCore/Sources/GuapoCore/Styling/CandidatePool.swift) | [candidate-pool](../../web/src/core/styling/candidate-pool.ts) |
| Proposal instructions | Shared service | [style prompt](../../supabase/functions/style/prompt.ts) and [shared rubric](../../supabase/functions/_shared/stylist-prompt.ts) |
| Score a combination | [OutfitRubric](../../ios/Packages/GuapoCore/Sources/GuapoCore/Styling/OutfitRubric.swift) | [outfit-rubric](../../web/src/core/styling/outfit-rubric.ts) |
| Select a set | [LocalStylist](../../ios/Packages/GuapoCore/Sources/GuapoCore/Styling/LocalStylist.swift) | [local-stylist](../../web/src/core/styling/local-stylist.ts) |
| Preview a change | [SwapSheet](../../ios/Guapo/Features/Today/SwapSheet.swift) | [SwapSheet](../../web/src/features/today/SwapSheet.tsx) |

1. **Prepare the closet.** Start from available candidates, slot assignments, profile constraints and the day's context. Structural checks enforce a separates base or a full-body item, valid slots, required shoes where available, a pin and applicable Rediscover constraints. Some stylist instructions are stronger than the local score. Do not assume every bad pairing is impossible.
2. **Request proposals.** The online stylist sees candidate references and a compact set of design examples. It has separate instructions for inspiration-photo matching. The Markdown library is a human-maintained reference. Changing this page alone changes no prediction.
3. **Compare local alternatives.** Today can compare validated proposals with local options. When free text has valid model results, keep that proposal set so an opaque request is less likely to get lost. If the model fails, local candidates can still produce looks. Local interpretation of prose is limited to recognized cues.
4. **Enumerate when small.** Enumerate the chosen slot combinations up to a 512-combination budget. That search space already reflects choices about weather, optional layers, pins and accessories. It is smaller than every imaginable outfit. Larger searches switch to sampling and improvement. A small closet with just one viable combination can return one.
5. **Select up to three.** Compare each option with the best and the selections already on screen. Keep the original online explanation when its outfit wins. Generate local copy for a local combination. A manual swap recalculates the reason. A title can survive a swap, so reviewers should check for stale color references.
6. **Remember the previous batch on shuffle.** Exact repeats lose priority. A request with only one valid look can repeat. There is no promise of indefinite novelty.

### Score sheet

The local base score is a weighted mean. Each dimension is on a zero-to-one scale. Weights sum to 21.8.

| Dimension | Weight | Diagnostic question |
| --- | ---: | --- |
| Context | 5 | Does it fit the weather, comfort request, occasion and recognized brief? |
| Silhouette | 3 | Do known cuts and lengths cooperate? |
| Personal fit | 3 | Is there a known conflict with the wearer's fit notes? |
| Color | 3 | Is there a plausible palette and room for a focal print? |
| Formality | 3 | Is the range appropriate and the contrast defensible? |
| Cohesion | 3 | Is there a stylistic relationship between the pieces? |
| Texture | 1 | Do surface tags add interest without obvious weather conflict? |
| Freshness | 0.8 | Could a less recently worn piece break a close tie? |

An entire one-point freshness improvement is worth about 0.037 in the final weighted mean. A 0.20 context improvement contributes about 0.046. This is the intended direction. A recently worn rain-appropriate shoe can beat a long-idle alternative. Other dimensions still matter. Never interpret a score of 0.87 as an 87 percent probability that someone likes the fit.

The selector gives a validated proposal a 0.035 advantage, in addition to the small ordering adjustment in the wire adapter. It drops options more than 0.115 below the best adjusted candidate. Reusing the same visible upper piece and bottom costs 0.085 during selection. Repeating the upper alone costs 0.026. Other near duplicates can lose 0.014. An exact member of the prior shuffle batch loses 0.12. These are selection adjustments, separate from the underlying garment score.

**Worked comparison.** Suppose the first selection has already used a particular top and bottom. A shoe-only variation at 0.89 competes with a distinct base at 0.85. Assume adjusted scores already include proposal bonuses and neither occurred in the last batch. The shoe variation now competes at 0.805, so the distinct base wins. If the distinct base had fallen outside the quality window it would never reach this comparison. This is why an apparent lack of variety can be a quality-floor issue.

### Known blind spots

- A dominant color is a rough proxy for visible area. Multicolor trim, print density and gloss need richer evidence. A reshoot can alter a logo or color. Use the original as the identity reference.
- The visible upper proxy uses a mid-layer before the top. It cannot tell if an outer coat is zipped. Two distinct looks in the data can look identical outdoors.
- Pattern tags can discourage competing prints without understanding an intentional mix. Weather keywords cannot certify a shell. Free-text color exclusions are score penalties locally. Complex negatives and multilingual requests deserve dedicated coverage.
- A score for cohesion can favor highly tagged items. Compare a sparse closet with the same closet fully tagged before blaming the wearer for limited variety.
- The general score is an ordering device. Venue compliance, actual comfort and fit must be checked independently. The full dialogue in the coaching manual is a product target. The app currently provides short reasons and comparisons.

## Review deck

Run each pair on a frozen closet with the same date, context and random seed. Change the indicated variable alone. The desired behavior below is a manual evaluation plan. The entire table is not automated.

| ID | Controlled change | Preferred behavior or failure to catch |
| --- | --- | --- |
| 01 | Plain versus checked trousers under a graphic | Prefer the plain pair for a quiet brief |
| 02 | Same pair, explicit pattern-mixing request | Allow intentional mixing, record over-penalties |
| 03 | Navy on navy versus adding a bright accent | A tonal request should survive |
| 04 | Light shoe echoes trim only visible in original | No claim about unseen trim in a text-only response |
| 05 | Rain versus dry with suede and a known rain shoe | Wet day should move toward the rain shoe |
| 06 | Hot day versus cold morning with the same parka | No coat just for visual difference in heat |
| 07 | Exercise versus watching football | Reject rigid denim as a training solution |
| 08 | Recently worn plain shirt versus idle graphic at an interview | Suitability beats idle time |
| 09 | “No red” versus “red” | Reverse the color preference, inspect secondary colors too |
| 10 | “Minimal” versus “prep” with matched formality | Recognized vibe should change the ordering |
| 11 | One top and one bottom, no shoe in inventory | One honest base, no invented item |
| 12 | Six interchangeable tops with one bottom, then shuffle | Six distinct bases across two batches |
| 13 | One full-body item and one valid separates base | Never combine incompatible base slots |
| 14 | Pinned item, then mark it unavailable | Never silently claim a different item is the pin |
| 15 | Rediscover on with only one eligible idle piece | Keep it in each valid suggestion |
| 16 | Select swap, compare, dismiss, reopen | Original survives and wear history is unchanged |
| 17 | Select swap, apply, relaunch | Only chosen slot changes, reason fits the result |
| 18 | Model offline versus valid model response | Fallback preserves structural constraints |
| 19 | Model chooses only shoe variations | Check whether better local bases survive the quality cutoff |
| 20 | Empty fit notes versus “binds when seated” | Respect the note, avoid inferring unrelated preferences |

The [selection tests](../../ios/Packages/GuapoCore/Tests/GuapoCoreTests/CoachSelectionTests.swift) cover the graphic comparison, the six-top shuffle, and preservation of a single valid proposal. The [Today store tests](../../web/src/features/today/todayStore.test.ts) exercise mixed results, persistence and fallback. Swift parity fixtures check shared calculations. Passing code tests alone gives no grade for style.

[Continue to a future personal review protocol](05-personal-review.md)
