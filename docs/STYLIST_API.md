# Stylist API (v1)

The contract between the app and the two v1 Edge Functions, `style` and
`fit-check`, plus the v1 database changes. Both sides implement this file:
GuapoCore's wire types on the phone, zod schemas in `supabase/functions`.
Change it here first.

Everything follows `tag-item`'s conventions: JSON in and out, snake_case keys,
taxonomy values from `supabase/functions/_shared/taxonomy.json`, a signed-in
user within today's allowance (see Errors), one 40 s budget per request, and
the same error envelope:

```json
{ "error": { "code": "invalid_request", "message": "…" }, "request_id": "…" }
```

## Who does what

The phone owns the closet. It applies the hard filters (clean pieces only,
warm enough for the forecast, inside the occasion's formality range), then
sends the remaining **candidates** with short refs (`c1`, `c2`, …) instead of
UUIDs. Refs keep prompts small and make an invented item impossible: the
server only accepts refs it was sent, and the app maps refs back to its own
items. The phone also scores and reranks what comes back with the rubric in
GuapoCore, and ranks swap alternatives itself, with no model call.

The server's job is the model call: prompt, schema, validation, retries.
Neither function writes to the database. The app saves what you wear through
`log_wear` and a finished fit check through a plain insert, and never stores
the mirror photo.

## Shared shapes

**Slot**: `outerwear | layer | top | bottom | full_body | shoes | accessory`. A
candidate's slot is its category (`full_body` stays `full_body`), except a mid
layer: a top whose subcategory makes it something worn over another top
(sweater, quarter-zip, cardigan, hoodie, sweatshirt, overshirt) is sent as
`layer` when the closet has a base top to wear under it, and as `top` when it
doesn't (GuapoCore's `Layering`). `layer` is optional in every outfit, like
`outerwear` and `accessory`; apps older than it never send it.

**Occasion**: the `occasions` list in taxonomy.json:
`everyday | class | work | date | interview | going_out | gym | family_dinner`.

**Candidate**

```json
{
  "ref": "c1",
  "slot": "top",
  "name": "Oatmeal crewneck",
  "subcategory": "crewneck",
  "colors": ["oatmeal"],
  "pattern": "solid",
  "formality": 2,
  "warmth": 3,
  "fit": "regular",
  "vibe": ["minimal", "classic"],
  "fabric": "Wool blend",
  "fit_notes": "Crops short on me",
  "idle_days": 90
}
```

| Field | Rule |
| --- | --- |
| `ref` | `^c[0-9]{1,3}$`, unique in the request |
| `slot` | a Slot |
| `name` | 1–60 chars |
| `subcategory`, `fabric` | ≤ 40 chars or null |
| `colors` | 1–3 taxonomy colors, dominant first |
| `pattern`, `fit` | taxonomy value or null |
| `formality`, `warmth` | 1–5 or null |
| `vibe` | 0–3 taxonomy vibes |
| `fit_notes` | ≤ 300 chars or null: what you wrote about how it fits you |
| `idle_days` | integer ≥ 0: days since last worn, or since added if never worn |

A field that may be null may also be left out; it reads as null.

**Profile**: `{ "height_cm": 183 | null, "notes": ["Long torso", …] }`,
`height_cm` 100–250 (the `fit_profile` range), at most 40 notes of at most
120 chars.

**Image**: `{ "mime_type": "image/jpeg" | "image/png" | "image/webp", "data": "<base64>" }`,
plain base64, at most 4 MB of it. The app sends upright JPEGs (orientation
already applied), so coordinates mean what they look like.

## `POST /functions/v1/style`

Builds outfits from candidates (`mode: "outfits"`), or finds the closest
match to an inspiration photo (`mode: "inspo"`).

```json
{
  "mode": "outfits",
  "count": 3,
  "context": {
    "occasion": "date",
    "request": "old money but not try-hard",
    "formality": { "min": 3, "max": 4 },
    "comfort": false,
    "rediscover": true,
    "pinned": "c4",
    "weather": {
      "summary": "6–11°C, rain likely from 3 pm",
      "low_c": 6,
      "high_c": 11,
      "wet": true,
      "windy": false
    }
  },
  "profile": { "height_cm": 183, "notes": ["Long torso"] },
  "candidates": [ /* Candidate, 1–200 */ ],
  "image": null
}
```

| Field | Rule |
| --- | --- |
| `mode` | `outfits` or `inspo` |
| `count` | 1–5. Inspo always answers with exactly 1 outfit, whatever `count` says |
| `context.occasion` | an Occasion or null |
| `context.request` | ≤ 200 chars or null: your own words, a dress code ("cocktail") or a vibe ("old money but not try-hard") |
| `context.formality` | `{min, max}` with 1 ≤ min ≤ max ≤ 5, or null. Bounds the app already filtered to; the model should stay inside them |
| `context.comfort` | "long day on my feet": avoid stiff fabrics and dress shoes |
| `context.rediscover` | every outfit must include a piece with `idle_days` ≥ 30, when any candidate has one |
| `context.pinned` | a candidate ref every outfit must include, or null |
| `context.weather` | as above (exactly those keys; `summary` 1–120 chars; `low_c` ≤ `high_c`, both −80…70), or null (unknown) |
| `image` | required for `inspo`, must be null or absent for `outfits` |

A request the candidates can't satisfy is a 400 `invalid_request` before any
model call: `pinned` isn't one of the candidates, or no base (rule 3 below)
can include `pinned`.

**200**

```json
{
  "outfits": [
    {
      "pieces": { "top": "c1", "bottom": "c7", "shoes": "c12", "outerwear": "c3" },
      "name": "The quiet layer",
      "reason": "Camel over oatmeal keeps it soft; the trench has waited 45 days and the rain wants it."
    }
  ],
  "read_as": { "formality": { "min": 3, "max": 4 }, "vibe": ["old_money", "classic"] },
  "missing": [],
  "model": "gemini-3.5-flash-lite",
  "attempts": 1,
  "latency_ms": 2140
}
```

- `outfits`: 1 to `count`, the model's best first. `pieces` maps Slot → ref.
  `name` is 1–40 chars ("The quiet layer": two to four words, no emoji).
  `reason` is 1–160 chars, one sentence, plain and a little warm.
- `read_as`: how `context.request` was understood, so the app can show it
  ("Reading that as smart casual, old money"). Null when `request` was null
  or blank.
  `formality` null means the request said nothing about formality.
- `missing`: inspo only, 0–4 entries `{ "slot": Slot, "description": "Cream cable-knit sweater" }`
  (≤ 80 chars): pieces in the photo the closet has no stand-in for. Always
  `[]` in outfits mode.

**Validation** (server side, per outfit). An outfit is dropped, not the whole
answer, when any of these fail:

1. Every value is a ref that was sent, and that candidate's slot is the key.
2. No ref appears twice.
3. It has a base: `top` and `bottom`, or `full_body` with neither (the app's
   Look can't hold a full-body piece with a top or bottom).
4. It has `shoes` when any shoes candidate was sent (inspo: optional).
5. It includes `pinned`, when given.
6. With `rediscover`, it includes a candidate with `idle_days` ≥ 30, when any
   candidate has one (inspo: ignored).
7. It is not the same set of refs as an outfit already kept.

If nothing valid is left, the function retries once with the reasons; if
still nothing, 502 `invalid_model_output`. Fewer valid outfits than `count`
is a success.

## `POST /functions/v1/fit-check`

A mirror photo in, a verdict and numbered notes out.

```json
{
  "image": { "mime_type": "image/jpeg", "data": "…" },
  "pieces": [ /* Candidate, 0–8: what you say you're wearing */ ],
  "profile": { "height_cm": 183, "notes": ["Long torso"] },
  "occasion": "date"
}
```

**200**

```json
{
  "verdict": "adjust",
  "headline": "Sharp, but the hem is fighting you",
  "points": [
    {
      "x": 0.46,
      "y": 0.58,
      "kind": "issue",
      "title": "Hem stops at the hip",
      "detail": "With a long torso the crewneck ends where the trousers start, which cuts you in half.",
      "fix": "Tuck the front, or wear it with the high-rise trousers.",
      "ref": "c1"
    },
    {
      "x": 0.5,
      "y": 0.3,
      "kind": "works",
      "title": "Shoulder seam sits right",
      "detail": "It lands on the shoulder bone, so the knit hangs clean.",
      "fix": null,
      "ref": "c1"
    }
  ],
  "fit_notes": [{ "ref": "c1", "note": "Crops short on me; tuck it or go high-rise" }],
  "model": "gemini-3.5-flash-lite",
  "attempts": 1,
  "latency_ms": 3120
}
```

- `verdict`: `works | adjust | skip`.
- `headline`: 1–80 chars.
- `points`: 1–5, numbered 1… in this order on the photo. `x`, `y` are 0–1
  from the photo's top-left corner (clamped). `kind` is `issue` or `works`;
  an `issue` has a `fix` (1–160 chars), a `works` point has `fix: null`.
  `title` 1–60 chars, `detail` 1–200 chars. `ref` is a ref from `pieces` or
  null.
- `fit_notes`: 0–3 notes worth keeping, 1–120 chars each. `ref` names the
  piece it belongs to; null means it belongs on your fit profile.

**422** `not_an_outfit` ("That photo doesn't show an outfit to check. Try a
full-length mirror photo.") when no person wearing clothes is visible.
**422** `image_rejected` when the provider refuses the image.

Server-side, an `issue` point without a usable `fix` is dropped, a `works`
point's `fix` is set to null, a point's unknown `ref` becomes null, and a fit
note about an unknown ref, or one you already have, is dropped. Only an answer
with no usable point is retried.

## Errors

Both functions answer exactly like `tag-item`: 400 `invalid_request`, 401
`unauthorized` (no signed-in user), 405, 413 `payload_too_large`, 415, 429
`rate_limited` (the model's own limit, with `retry-after`), 429 `daily_limit`
(this person used today's allowance for this function) and 429
`daily_limit_everyone` (the project's daily cap), both with `retry-after`
until midnight UTC and a message ready to show, 499 `client_closed_request`,
500 `server_misconfigured` / `internal`, 503 `quota_unavailable` (the
allowance couldn't be checked, so nothing was sent to the model), 502 `invalid_model_output`, 503
`model_unavailable`, 504 `model_timeout`, 422 as above. `style` answers 422
`image_rejected` when the provider refuses the inspo photo, and 422
`request_rejected` when it refuses an outfits-mode request (there is no photo
then). The app's 45 s timeout outlasts the 40 s budget.

## Database (migration `20261208000000_v1_stylist.sql`)

- `log_wear` gains optional outfit details and replaces the three-argument
  version (dropped, so there's one signature):
  `log_wear(p_item_ids uuid[], p_worn_on date, p_occasion text default null,
  p_name text default null, p_reason text default null,
  p_source text default 'manual', p_weather jsonb default null)`.
  They go on the `outfits` row it creates. Logging the same look on the same
  day still returns the existing row unchanged. `p_source` must be `manual` or
  `generated` (not null), `p_name` ≤ 60 and `p_reason` ≤ 400 chars (the
  `outfits` limits), `p_weather` a JSON object or null; anything else is a
  `22023`, even on a repeat. An occasion outside the list is the `outfits`
  CHECK's `23514`.
- `fit_checks` gains `headline text` (≤ 80), `points jsonb not null default '[]'`
  (must be a JSON array of at most 5) and `occasion text` (an Occasion). `photo_path` stays
  null: the photo is never stored.
- The `occasions` list joins taxonomy.json; `outfits.occasion` and
  `fit_checks.occasion` must be one of them (or null), and the taxonomy
  contract test covers both.
