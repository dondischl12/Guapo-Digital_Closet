# Architecture

Guapo is small on purpose: one iOS app, one Postgres database, three Edge
Functions that each make one kind of model call. This page explains how the pieces connect and why they're shaped the
way they are.

## The layers

```
Features (SwiftUI views + per-screen models)
   │  read stores from the environment, call intents
   ▼
Stores (@Observable, main actor)          AppModel: composition root
   ClosetStore · FitProfileStore · ImageStore · WeatherService · TodayModel · ToastCenter
   │  talk only to protocols
   ▼
AuthService / ClosetBackend protocols
   ├── SupabaseService   (real backend; translates SDK errors to BackendError)
   └── DemoBackend       (in-memory sample closet: demo mode, previews, tests)
   │
GuapoCore (Swift package, Foundation only)
   Item, ItemDraft, ItemTags, WearStats, Look, LookBuilder, Freshness,
   ClosetQuery, FlatLayLayout, CalendarDay, SampleCloset
   Images/: TouchUp (the catalog touch-up and straightening)
   Styling/: Occasion, Weather, OpenMeteo, StyleContext, CandidatePool,
   OutfitRubric, LocalStylist, StyleWire, FitCheck, LookCopy
```

**GuapoCore** holds every decision that isn't UI or I/O: how a look is
assembled, when a piece counts as stale, where each garment sits on the flat
lay, how rows encode to JSON, how a cutout is touched up. It has no SwiftUI,
SwiftData or networking, so its tests run on the Mac in about a second
(`make test-core`), and its types are `Sendable` values that cross threads
freely. It's compiled optimized even in Debug builds (`Package.swift`): the
touch-up's pixel loops would take ~25 s a photo unoptimized.

**Stores** own state and make it observable. Views never call the backend
directly; they call a store intent (`closet.setStatus(.laundry, for:)`) and
render whatever the store holds.

**Backends** sit behind two protocols. `AppModel` picks one at launch:
Supabase if `Secrets.xcconfig` configures it, otherwise `DemoBackend`. Because
the protocols are the only seam, previews, unit tests and demo mode all run the
real stores and screens with no network.

## Data flow

### Reading: cache first, then the server

`ClosetStore.activate(for:)` shows the SwiftData cache immediately, then
refreshes from Supabase. Concurrent refreshes share one request. A failed
refresh keeps the cached closet on screen and shows a banner instead of an
empty state. The cache stores whole JSON documents per user (`CacheEntry`), so
a model change in GuapoCore never needs a SwiftData migration: an unreadable
entry is dropped and refetched.

### Writing: optimistic, with rollback

Edits update the store first, then the server. On failure the store restores
the previous value and rethrows, and the screen shows a toast that says why
("You're offline. Couldn't save your changes."). Adding a piece is the
exception: photos upload *before* the row is inserted, so a saved item can never
point at missing files, and a failed insert deletes its uploads. Deleting goes
the other way: the row first, then its photos. Photos that can't be deleted yet
(offline) are remembered per user and retried after the next good refresh, so
the bucket doesn't collect orphans.

### Overlapping work

A refresh and an edit can be in flight at once, and a sign-out can land while
either is waiting on the network. The stores handle both with two counters:

- **Epoch**, bumped by `reset()` on sign-out. Anything that started under an
  older epoch drops its result instead of writing a signed-out account's data
  back into memory, the SwiftData cache or the photo cache.
- **Changes**, bumped when an edit starts and when it finishes. A refresh whose
  request went out before an edit finished may hold an answer from before it,
  so it asks again rather than roll the edit back on screen.

`ImageStore` uses the same epoch, and runs its disk writes and deletes on one
serial queue, so a sign-out's wipe can't be overtaken by a write queued before it.

### Adding a piece

```
PhotosPicker / camera
  → SubjectLifter (Vision foreground mask, on-device, @concurrent)
      read at ≤2048 px · cutout ≤1400 px PNG · tagging ≤768 px JPEG on white
  → TouchUp (GuapoCore): turned upright, white balance and exposure read off
      the photo's background, light and colour evened out, wrinkles softened,
      a catalog tone; the cutout as shot is kept for "Original look"
  → tag-item Edge Function → Gemini structured output → zod validation (1 retry);
      top_edge says which edge of the photo the piece's top faces, so a piece
      shot lying sideways is turned upright (Rotate in review overrides it)
  → TagEditor (every field editable; validation in ItemDraft)
  → stored small: cutout ≤1024 px palette PNG (IndexedColors), original ≤1600 px JPEG
  → ClosetStore.add: upload photos, insert row
```

Images are re-encoded from pixels at each step, which strips EXIF (including GPS).

### Stored photos

The free project has 1 GB of storage for everyone, so photos are stored
small. A cutout is a palette PNG: GuapoCore's `IndexedColors` picks at most
256 colours (median cut, then k-means) and dithers between them, and
`IndexedPNG` writes them with entry 0 transparent. On real cutouts that's
about a seventh of the full-colour PNG with no visible difference, and it's
still a `.png` at the same path, so storage rules and every client are
unchanged. The website's port makes the same palette and pixels
(`swift-parity.test.ts`). Pieces saved before this are shrunk once, quietly,
after the server's closet loads (`PhotoCompactor` in the app, its twin
`web/src/data/photoCompactor.ts` on the website, where the colours are
chosen in a worker). One piece at a time: the cutout is checked first and
written last, so a small cutout means the piece is done. Each device
remembers which pieces are done; a piece deleted meanwhile is never written
back, and offline, signed out or storage full stops the run until next time.

**The catalog touch-up** (`TouchUp`, and its port `web/src/core/images/touch-up.ts`)
is plain arithmetic on pixels, so it's free and runs on the device: no model,
no network. The background tells it the light: the brighter half of the
pixels outside the mask is the wall or sheet, so its tint is the white
balance and its brightness the exposure (a coloured floor says nothing, and
changes nothing). On the piece it evens out light from one side, a colour
cast drifting across a one-colour piece, and wrinkle shading (an
edge-keeping guided filter on log brightness, with the weave put back), then
applies a bright tone curve, vibrance and a little sharpening, each weighted
by the mask. Straightening looks for the turn (up to about 12°) at which the
mask best matches its own mirror image; a lopsided piece, or one cut off by
the photo's edge, stays as shot. Both apps make the same bytes from the same
pixels, which `swift-parity.test.ts` checks.

### Styling a day

```
TodayModel: occasion · dress code or vibe · Rediscover · comfort · a pinned piece
  + WeatherService: today's forecast (Open-Meteo; approximate location or a city you pick)
  → CandidatePool (GuapoCore): the hard filters. Clean pieces only, nothing your
      fit notes rule out, warm enough for the forecast, inside the occasion's
      formality range. Each survivor gets a short ref: c1, c2…
  → style Edge Function → Gemini, answering in a JSON Schema built from this
      request's refs → each outfit checked against the rules and dropped on its own
  → StyleRequest.looks(from:): refs back to items, rechecked, scored with
      OutfitRubric and reranked (the model's own order breaks near-ties)
  → nothing usable, or the call failed: LocalStylist builds the looks itself
```

The split is deliberate. The phone owns the closet and every rule that can be
checked mechanically (is it clean, is it warm enough, does it fit the
occasion); the model does the creative part, combining pieces and saying why.
Because the model only sees refs, an invented or misspelled piece can't reach
the screen: the function drops refs it didn't send, and the phone maps refs to
its own items. The rubric runs on both kinds of looks, so Today ranks the
model's looks and its own the same way.

Looks dress in layers. A sweater, quarter-zip, cardigan, hoodie, sweatshirt
or overshirt goes in the `layer` slot over a base top (a tee, shirt, polo), as
people wear them; `Layering` decides from the subcategory, and a closet with
no base top lets its mid layers stand in as the top. The pool keeps mid layers
off warm days, the on-device stylist adds one on cool and cold days, and the
rubric reads the layer as the top you see and as a step of warmth.

**The flat lay** (`FlatLayLayout`) is an outfit collage in the style of a
Pinterest board: every piece upright and in real proportion (`GarmentScale`'s
sizes by subcategory; shoes and accessories drawn a little larger so they
read), outerwear standing at the left, the top and its layer cascading in
front of it, bottoms tucked under the hem, shoes over the bottoms' lower
right, a bag at the right and small accessories at the left, each with a thin
white sticker outline. Closet tiles use `TileFit`, which gives every piece the
same area whatever its shape.

Swaps never call the model. `LocalStylist.swapOptions` holds the rest of the
look in place, scores every piece that fits the slot, and the sheet shows the
top three with the reason each ranks where it does. The weather nudge works the
same way: when the forecast turns colder or wetter after the looks were built,
`LocalStylist.layer(for:)` names the layer to add.

An inspo match is the same `style` call in `inspo` mode, with the photo
attached: one outfit, the closest you own, plus what's missing.

### The mirror check

```
camera / library → ModelPhoto: upright, ≤1600 px, re-encoded from pixels (no EXIF, no GPS)
  + what you're wearing (refs, defaulting to today's look) · occasion · fit profile
  → fit-check Edge Function → Gemini → verdict, headline, points at [y, x] in 0–1000,
      notes worth keeping
  → FitCheckRequest.result(from:): points to 0–1 and numbered, refs to items
  → numbered pins on the photo; "Save" adds a note to the piece's fit notes or
      your fit profile
  → saved to fit_checks without the photo
```

The photo exists in memory for the length of the check. Neither the app nor
the function writes it anywhere, and `fit_checks.photo_path` stays null.

### Wearing a look

`log_wear` is a Postgres function: it records the look and its items in one
transaction and ignores a repeat of the same look on the same day, even when
two arrive at once. It also keeps the look's occasion, name, reason, whether
it was generated or put together by hand, and the weather it was built for, so
a worn look can be read back later. Wear counts come from the `item_wear_stats` view, so they're
derived, never stored twice.

## The website

`web/` is the same product for people without the iPhone app: a static site
(Vite, React, TypeScript) on GitHub Pages that friends add to their home
screen. It talks to the same Supabase project with the same publishable key
and the same three functions, so a closet edited on the phone shows up on the
web and the other way round.

- **`web/src/core`** is GuapoCore in TypeScript: models, wire formats, the
  candidate pool, rubric, on-device stylist, look copy and flat-lay geometry.
  Its tests are the Swift tests ported one for one, and `swift-parity.test.ts`
  replays outputs recorded from the Swift package (random draws, placements,
  scores, looks, copy, touched-up pixels), so both clients style the same
  looks from the same closet and touch up a photo the same way. The wire
  goldens are shared too.
- **`web/src/data`** mirrors the app's Data layer: `ClosetStore` and
  `FitProfileStore` (cache first, optimistic writes with rollback, the same
  epoch and change counters), `SupabaseBackend` and an in-memory `DemoBackend`
  behind one `ClosetBackend` interface, `WeatherService`, and `errors.ts`,
  which maps SDK failures by stable codes as `SupabaseService.translate` does.
  The cache is `localStorage`, keyed per person, and cleared on sign-out.
- **`web/src/features`** holds the screens. `TodayStore` is a port of
  `TodayModel`: the same styling, repair, swap, nudge and wear logic.
- **Cutouts** (`web/src/data/cutout`) run in the browser, on the device's GPU:
  ISNet (DIS, "general use" weights, Apache-2.0) as a 16-bit ONNX model on
  ONNX Runtime Web's WebGPU backend, in a Web Worker. The model (86 MB) and the
  runtime's WebAssembly (27 MB) are served by the site, downloaded once after
  the person says yes, checked by SHA-256 and kept in Cache Storage. A mask
  that is unsure about too much of what it touches is set aside; the piece
  then keeps its photo, as it does where there's no WebGPU (or no 16-bit
  shader support) and when the person keeps the background. A cutout is
  saved as the app saves its own: a palette PNG cropped to the piece
  (≤1024 px, see "Stored photos") at `cutout.png`, tagged from a copy
  flattened on white; a photo,
  as a ≤1024 px JPEG at `cutout.jpg`, drawn as a print on the linen. One
  solid shape is taken for one shoe, as the app counts Vision's instances.
  The worker then straightens and touches up the cutout with the same code
  as the app (see "The catalog touch-up" above), keeping the cutout as shot
  for "Original look".
  The model is built from rembg's export by `web/scripts/cutout-model/build.py`
  (pinned tools, byte-for-byte check), in the Pages workflow, not kept in git.
- **What's different:** photos are re-encoded through a canvas, which drops
  EXIF. Sign-in is the same email code;
  the link in the email opens the site (implicit flow, since a home-screen web
  app and Safari don't share storage). Routing is the URL hash, so Pages needs
  no server rules.
- **Demo mode:** a build without `VITE_SUPABASE_URL` runs on the sample closet
  in memory, like the app without `Secrets.xcconfig`.

## Security model

| Concern | Where it's enforced |
| --- | --- |
| A user sees only their own rows | RLS policies on every table (`owner_id = auth.uid()`) |
| The API reaches only what a policy covers | Explicit GRANTs to `authenticated` that mirror the policies; `anon` gets none |
| A user sees only their own photos | Storage policies: first path segment must equal `auth.uid()` |
| A row can't reference someone else's files | Check constraints on every storage path (`items`, `fit_profile`, `outfits`, `fit_checks`) |
| A look can't include someone else's items | `assert_items_owned()` trigger on `outfits` and `wear_log` |
| Nobody can run the free tier dry | All three functions require a user JWT, then reserve one call in `ai_usage` through `reserve_ai_call` (service role only): a per-person daily limit for each function and one daily cap for everyone, UTC days. Counted after the request is validated, refunded only when the model never answered (rate limit, outage, misconfiguration). If the counter can't be reached, 503 rather than an uncounted call |
| A closet can't grow without bound | `enforce_closet_size` trigger (500 pieces, errcode 54000) and the storage insert policy (250 MB of photos per person) |
| The Gemini key never reaches a device | It exists only in Edge Function secrets |
| The stylist can't add a piece you don't own | Refs only: the response schema lists this request's refs, the function drops any other, the phone maps refs to its own items |
| A look only records real occasions | Check constraints on `outfits.occasion` and `fit_checks.occasion`, tested against `taxonomy.json` |
| A mirror or inspo photo isn't kept | Held in memory for one call; the functions don't write to the database or storage |
| Photos don't carry location | Every photo is re-encoded from pixels before it leaves the phone (`ModelPhotoTests`) |
| A cutout doesn't send the photo anywhere | Vision on the iPhone; on the website, a model in a Web Worker on the device's GPU, under a CSP that allows network calls only to this Supabase project and Open-Meteo |
| Weather doesn't track you | Reduced-accuracy location, rounded to 0.01° (about 1 km) before it reaches Open-Meteo |

The pgTAP suite (`supabase/tests/database`) signs in as two users and proves
each row of this table from the outside.

## Errors

SDK errors stop at `SupabaseService.translate`, which maps them to
`BackendError` by stable codes (Auth `error_code`, PostgREST `PGRST116`,
storage status), never by message text. `UserFacingError.from(_:while:)` then
turns any error into one plain sentence that names what failed. Developer text
from an SDK never reaches the screen.

## Concurrency

The app target builds with `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor` and
strict concurrency. Stores and views run on the main actor without
annotations. Pure value types and helpers are marked `nonisolated`, and
expensive work (Vision, image encoding, disk I/O) is `@concurrent`, so it runs
off the main actor and the UI never stalls.

## The Edge Functions

`tag-item`, `style` and `fit-check` share one shell,
`_shared/model-handler.ts` (`createModelHandler`): request guards (size, MIME
type), the daily limits (`_shared/quota.ts`), one 40 s deadline for every model call (the app waits
45 s), at most one corrective retry for unusable output plus one for an outage,
structured logs, and error bodies (`{"error": {"code", "message"}}`). Each
function supplies only its request schema, what to ask the model, and how to
read the answer (`answer.ts`), so every branch is unit-tested without a network.

- `_shared/llm/`: a `VisionModel` interface with one implementation (Gemini).
  Switching providers is one new class and the `LLM_PROVIDER` secret.
  `GEMINI_STYLE_MODEL` lets the stylist use a different model from tagging.
- `_shared/item-tags.ts`: the zod schema for a tagging answer. Gemini's response
  schema is derived from the same taxonomy (`taxonomy.json`), which the Swift
  side also tests against (`TaxonomyContractTests`), so the app, the functions
  and the database agree on every category, color, vibe and occasion.
- `_shared/stylist-prompt.ts`: the stylist's voice and rules, which
  `style/prompt.ts` and `fit-check/prompt.ts` build on.

### The wire contract

[STYLIST_API.md](STYLIST_API.md) is the contract for `style` and `fit-check`,
and golden files keep both sides to it. GuapoCore's `WireContractTests` encode
three fixed requests into `supabase/functions/_shared/testing/contract`;
`contract_test.ts` runs each through the real handler with a scripted model and
compares the response to its golden; `WireContractTests` then decodes those
responses and checks what the app makes of them. A field renamed on one side
fails CI on the other. `make contract` re-records all six after an intended
change.

## Why these choices

- **XcodeGen:** the project file is generated from `project.yml`, so there are
  no merge conflicts in `.pbxproj` and the build settings are readable.
- **Swift Testing** over XCTest: parameterized tests and `#expect` messages
  that show the values.
- **SwiftData as a document cache, not a mirror of the schema:** the server
  is the source of truth; the cache only has to make launch instant and offline
  browsing possible.
- **Gemini free tier behind an Edge Function:** $0, and the key stays on the
  server. The provider seam keeps the choice reversible.
- **Filtering and ranking on the phone:** the closet is already there, the
  rules are deterministic and tested in GuapoCore, and the prompt stays small.
  It also means Today, swaps and the weather nudge all work offline.
- **Open-Meteo for weather:** free, no key, no account, and nothing to proxy.
