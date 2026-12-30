# One forecast, different plans

## Logging a garment

Start with the prefilled garment summary. Tap **Garment · Change** to correct a family, then pick the precise type or write your own. Confirm warmth independently. A thin windbreaker and an insulated bomber can have similar shapes. Fit, material, brand, seasons, vibe and notes live under **Fit, fabric & other details**. No new fields are required to save a piece. These choices use progressive disclosure so a good first guess costs no extra steps.

The category is a broad storage bucket. The specific type carries more information. The outfit slot tells us how this particular look uses it. The three concepts serve different purposes.

| Group | Examples | Usual use | Important exception |
| --- | --- | --- | --- |
| Underlayers | Thermal, long-sleeve undershirt | Hidden base | Needs a shirt or mid-layer above it |
| Tees & polos | Crewneck tee, jersey, henley | Main top or light base | A long sleeve alone doesn't make a garment underwear |
| Shirts | Oxford, button-down, blouse | Main top or under a knit | Can cover a dedicated undershirt |
| Knits | Fine sweater, quarter-zip | Main top or mid-layer | A turtleneck defaults to the base slot |
| Hoodies & sweats | Pullover hoodie, sweatshirt | Main top or over a lighter top | A rain jacket with a hood remains outerwear |
| Overshirts | Overshirt, shacket | Main top or open over a top | Check the actual weight |
| Jackets | Suede jacket, shell, blazer | Outerwear | Rain protection and insulation are independent |
| Coats | Trench, parka, overcoat | Outerwear | A moderately warm coat can be useful without a sweater |

Older records keep their photos and IDs. Guapo derives the family when reading the item, using the name as a fallback for an absent or generic type. A specific type generally wins over a conflicting name. Correct a bad guess once in Edit details. Studio reshoots have no bearing on warmth. The app does not reanalyze every old photo.

## A practical comparison at 8°C

Assume a dry, calm walk, with the temperature rising to 12°C. Try these with the same dark trousers. Each is an alternative.

| Plan | First combination to compare | Reason to switch |
| --- | --- | --- |
| Class | Tee and hoodie | Use an overshirt if you prefer a collar or an easier layer to remove |
| Dinner | Fine long-sleeve knit and light suede jacket | If rain arrives, compare an appropriate shell |
| Groceries | Shirt and moderately warm coat | One outdoor layer comes off quickly in the store |
| Cooler indoor space | Long-sleeve undershirt under a shirt or knit | Check the warmer part of the day before adding a jacket |

A coat is one way to supply warmth. Automatically adding a coat to the hoodie can double-count warmth. A warm outer layer over a light shirt can be more appropriate than three garments individually tagged as moderate.

## How to debug a surprise

1. Check the displayed feels-like range. The engine uses the remaining waking hours, so the low can differ from the temperature at this moment.
2. Inspect the type, warmth and fabric tags. Use **Heavy winter** for actual winter insulation. **Warm** leaves a coat available in more conditions.
3. Check whether the item is pinned. A pin expresses a deliberate choice and bypasses normal filters. Manual swaps can also reach clean pieces outside the day's automatic weather choices.
4. Check occasion and free text. The online stylist sees one primary slot for each garment. Local generation can also try a flexible mid-layer as the main top. If a detailed written brief gets valid model answers, the app prioritizes those answers to avoid losing the request.
5. Shuffle to generate fresh suggestions. Previously saved outfits keep their original pieces. A tiny closet may have fewer than three suitable combinations.

## Engineering notes

The local weather score compares an approximate combined warmth with a target for the forecast. It counts the base, a modest long-sleeve allowance, and incremental warmth from each additional garment. It penalizes both excess and insufficient warmth. It accounts for a warm afternoon, exposed wind, wet conditions and suede. At a low of 7°C or more the extra penalty for three upper garments has an exception for a dedicated underlayer. The normal automatic pool keeps level 5 outerwear below 3°C and level 4 below 11°C. If the closet cannot supply a base, existing filter relaxation can widen the available pool.

These numbers are initial product choices. They are not measurements of insulation or individual comfort. The app does not know a jacket's lining, actual exposure time, or whether someone runs hot unless the available tags or request describe it. Review near-boundary cases before changing thresholds. Preserve examples where the same temperature leads to different combinations.

Cross-check the [Swift tests](../../ios/Packages/GuapoCore/Tests/GuapoCoreTests/LayeringTests.swift) and the [web tests](../../web/src/core/looks/layering.test.ts). Keep the role table, local scoring, tagger and stylist instructions consistent. A user correction to a single item should never silently become a preference about all clothing.
