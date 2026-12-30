# Guapo fashion coach

**Start with a real decision.** You have a blue football jersey, dark trousers and loafers. Can they go together? Try them with the lettering visible and a clean trouser hem. Then preview a plain sneaker if you have one. The first version connects the shoe to the trouser. The second shifts attention toward the sport. Pick according to the day and what you want to express.

That is the standard for this guide. Give the wearer a plausible look, explain the relationship that makes it work, then offer a comparison they can actually make.

## Reading routes

| Question | Chapter | What to take away |
| --- | --- | --- |
| Why does this outfit feel off? | [01 · How to read a fit](01-design.md) | Proportion, line, lightness, texture, print, footwear and cultural context |
| What can I do with the clothes here? | [02 · Outfit lab](02-outfits.md) | Fourteen builds, a jersey comparison and a reusable packing rehearsal |
| How should the coach talk? | [03 · The coaching conversation](03-coaching.md) | Resolve constraints, translate references, preview swaps, edit weak explanations |
| How does the app choose? | [04 · Engine and review deck](04-engine.md) | Live code paths, weights, limits, twenty evaluation cases |
| How might it learn my taste later? | [05 · Future personal review](05-personal-review.md) | A paired review session, weak signals, privacy and evaluation before training |

For the updated garment picker and weather behavior, read [06 · One forecast, different plans](06-layers.md).

For a quick styling session, open the outfit lab and try one swap. For a release review, follow one difficult choice from the design chapter into the manual test deck. For a future taste session, keep a copy of the general coach as a baseline.

## What the sources can tell us

This library brings together design education, collection records, editorial opinion, practical clothing advice and recommendation research. Each answers a different question. The examples and ranking thresholds are Guapo's interpretations. Sources are linked beside the claims they support in the chapters.

| Evidence | Use it for | Limit |
| --- | --- | --- |
| [Utah State design principles](https://extension.usu.edu/research/principles-of-design) and [Adobe color relationships](https://www.adobe.com/express/learn/blog/color-wheel-explained) | Vocabulary for what the eye follows | No universal formula for what a person wants to wear |
| [The Met's McCardell ensemble](https://www.metmuseum.org/art/collection/search/157109) and [Museum at FIT's hip hop exhibition](https://www.fitnyc.edu/museum/exhibitions/hip-hop-style.php) | How construction, movement, identity and cultural setting shape a look | An object or exhibition cannot represent an entire community |
| [Put This On's tailoring discussion](https://www.putthison.com/a-bespoke-tailor-explains-how-trousers-should-fit/) and [pattern example](https://putthison.com/real-people-mixing-patterns-once-again-our/) | Close reading and comparisons that can be tried in a mirror | Editorial examples reflect a particular style tradition |
| [GQ's jersey guide](https://www.gq.com/story/soccer-jersey-style-how-to-wear) and [soccer edit](https://www.gq.com/story/best-soccer-style-jerseys-outerwear-shoes) | A concrete starting point, plus something worth disagreeing with | A publication's preferred shoe is a taste judgment |
| [Emily Post](https://emilypost.com/advice/attire-guide-dress-codes-from-casual-to-white-tie) and [REI](https://www.rei.com/learn/expert-advice/layering-basics.html) | US dress-code conventions and outdoor layer functions | Venue, local practice and actual garment performance take priority |
| [Type-aware embeddings](https://arxiv.org/abs/1803.09196) and [OutfitTransformer](https://arxiv.org/abs/2204.04812) | Separate substitution from compatibility, evaluate an outfit as a whole | Curated outfits cannot establish an individual wearer's taste |

The editorial references lean toward English-language menswear. The examples include other silhouettes, but the source mix still has gaps. Future review should include local designers, street style and more dress traditions chosen with the wearer. Keep a note of who produced each reference and what specific decision it informs.

## Maintaining this library

When a recommendation fails, record the smallest comparison that exposes the failure using fictional garments. Identify whether the error came from a tag, eligibility, ranking, explanation, or the preview. Update the relevant example and add a regression test where the behavior is deterministic. If a design principle should change production behavior, update the prompt or both local implementations explicitly. These pages are documentation, and are not automatically sent with wardrobe requests.
