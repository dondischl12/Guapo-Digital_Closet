# Architecture

Guapo is small on purpose: one iOS app, one Postgres database, one Edge
Function. This page explains how the pieces connect and why they're shaped the
way they are.

## The layers

```
Features (SwiftUI views + per-screen models)
   │  read stores from the environment, call intents
   ▼
Stores (@Observable, main actor)          AppModel: composition root
   ClosetStore · FitProfileStore · ImageStore · TodayModel · ToastCenter
   │  talk only to protocols
   ▼
AuthService / ClosetBackend protocols
   ├── SupabaseService   (real backend; translates SDK errors to BackendError)
   └── DemoBackend       (in-memory sample closet: demo mode, previews, tests)
   │
GuapoCore (Swift package, Foundation only)
   Item, ItemDraft, ItemTags, WearStats, Look, LookBuilder, Freshness,
   ClosetQuery, FlatLayLayout, CalendarDay, SampleCloset
```

**GuapoCore** holds every decision that isn't UI or I/O: how a look is
assembled, when a piece counts as stale, where each garment sits on the flat
lay, how rows encode to JSON. It has no SwiftUI, SwiftData or networking, so
its tests run on the Mac in about a second (`make test-core`), and its types
are `Sendable` values that cross threads freely.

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
      original ≤2048 px JPEG · cutout ≤1400 px PNG · tagging ≤768 px JPEG on white
  → tag-item Edge Function → Gemini structured output → zod validation (1 retry)
  → TagEditor (every field editable; validation in ItemDraft)
  → ClosetStore.add: upload photos, insert row
```

Images are re-encoded from pixels at each step, which strips EXIF (including GPS).

### Wearing a look

`log_wear` is a Postgres function: it records the look and its items in one
transaction and ignores a repeat of the same look on the same day, even when
two arrive at once. Wear counts
come from the `item_wear_stats` view, so they're derived, never stored twice.

## Security model

| Concern | Where it's enforced |
| --- | --- |
| A user sees only their own rows | RLS policies on every table (`owner_id = auth.uid()`) |
| The API reaches only what a policy covers | Explicit GRANTs to `authenticated` that mirror the policies; `anon` gets none |
| A user sees only their own photos | Storage policies: first path segment must equal `auth.uid()` |
| A row can't reference someone else's files | Check constraints on every storage path (`items`, `fit_profile`, `outfits`, `fit_checks`) |
| A look can't include someone else's items | `assert_items_owned()` trigger on `outfits` and `wear_log` |
| Only the owner spends the Gemini quota | `tag-item` requires a user JWT, then checks `ALLOWED_EMAILS` (empty refuses everyone) |
| The Gemini key never reaches a device | It exists only in Edge Function secrets |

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

## The Edge Function

`tag-item` is a thin shell over a tested core:

- `handler.ts`: request validation (size, MIME type), the allowlist, retries
  inside one 40 s deadline (the app waits 45 s), structured logs, and error
  bodies (`{"error": {"code", "message"}}`).
- `_shared/llm/`: a `VisionModel` interface with one implementation (Gemini).
  Switching providers is one new class and the `LLM_PROVIDER` secret.
- `_shared/item-tags.ts`: the zod schema for a model answer. Gemini's response
  schema is derived from the same taxonomy (`taxonomy.json`), which the Swift
  side also tests against (`TaxonomyContractTests`), so the app, the function
  and the database agree on every category, color and vibe.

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
