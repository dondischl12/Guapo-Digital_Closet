# Guapo

A personal closet and stylist for iPhone. Photograph a piece of clothing, and
Guapo lifts it off the background on-device, tags it with AI (category, colors,
formality, season, vibe…), and files it in your wardrobe. Each morning it lays
out a look from what you own, leaning on pieces you haven't worn in a while.

One person, one closet, **$0 to run**: SwiftUI on the phone, Supabase free tier
behind it, and Gemini's free tier for tagging.

| Today | Wardrobe | Add a piece | Fit |
| --- | --- | --- | --- |
| <img src="docs/screenshots/today.jpg" width="200" alt="Today: an outfit laid flat on linen, with a label naming a piece that hasn't been worn in a while"> | <img src="docs/screenshots/wardrobe.jpg" width="200" alt="Wardrobe: wear stats above a two-column grid of pieces, each with its wear history"> | <img src="docs/screenshots/add.jpg" width="200" alt="Add a piece: photo tips, then Take a photo or Choose from library"> | <img src="docs/screenshots/fit.jpg" width="200" alt="Fit: height in centimetres and a list of plain-language body notes"> |
| A flat-lay look, built from your closet and biased toward what's waiting its turn. Shuffle it, swap any piece, add a layer, log it as worn. | Every piece with its wear count. A terracotta dot marks pieces idle for 30+ days. Filter, search, edit, mark in the wash. | Camera or library → background removed on-device (Vision) → AI tags you can correct → saved. | Height and plain-language fit notes ("long torso") that later versions use when styling. |

<sub>Screenshots are from demo mode, which draws fabric swatches where your photographed pieces would be.</sub>

## Run it in two minutes (no accounts)

Needs a Mac with Xcode 27 and [Homebrew](https://brew.sh).

```bash
make bootstrap   # installs xcodegen, swiftformat, swiftlint, deno, supabase CLI
make open        # generates Guapo.xcodeproj and opens it
```

Press Run. With no backend configured the app starts in **demo mode**: a
signed-in sample closet held in memory, so every screen works with no Supabase
project and no API key.

## How it fits together

```
iPhone (SwiftUI)                         Supabase (free tier)
┌──────────────────────────┐            ┌─────────────────────────────────────┐
│ Vision: lift the garment │  photos    │ Storage: private "closet" bucket    │
│ off the background       ├──────────► │   <user id>/items/<item id>/…       │
│                          │            │                                     │
│ SwiftData: offline cache │  rows      │ Postgres + Row Level Security       │
│ of your closet           ├──────────► │   items, wear_log, fit_profile, …   │
│                          │            │                                     │
│ publishable key only     │  768px JPG │ Edge Function tag-item (Deno)       │
│                          ├──────────► │   Gemini → JSON → zod-validated     │──► Gemini API
└──────────────────────────┘            │   GEMINI_API_KEY lives only here    │
                                        └─────────────────────────────────────┘
```

- **ios/Guapo**: the app. `@Observable` stores, Swift 6 strict concurrency
  (main actor by default, heavy work opted out with `@concurrent`).
- **ios/Packages/GuapoCore**: the pure-Swift domain: models, wire formats,
  freshness, look building, flat-lay geometry. Foundation only, fully unit-tested.
- **supabase/migrations**: schema, RLS policies, the private bucket, `log_wear`.
- **supabase/functions/tag-item**: the only code that calls an AI model.

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). New to Swift? See
[docs/SWIFT_PRIMER.md](docs/SWIFT_PRIMER.md), which maps the codebase's Swift to Python.

## Use it for real: hosted Supabase (free)

You need: a [Supabase](https://supabase.com) account, a
[Gemini API key](https://aistudio.google.com/apikey) (free), and the CLI from
`make bootstrap`.

1. **Create a project** in the Supabase dashboard (free plan). Note its
   project ref (the `xxxx` in `xxxx.supabase.co`).

2. **Apply the schema** (tables, RLS, the private bucket, and the table
   privileges the app needs: new Supabase projects don't expose new tables to
   the API on their own, so the migration grants exactly what RLS allows):

   ```bash
   supabase login
   supabase link --project-ref YOUR-PROJECT-REF
   supabase db push
   ```

3. **Configure sign-in** in the dashboard, under Authentication:
   - *URL Configuration*: set Site URL to `guapo://auth-callback` and add the
     same value under Redirect URLs.
   - *Sign In / Providers → Email*: keep Email enabled, set the OTP length to 6.
   - *Emails → Templates*: the app signs in with a 6-digit code, and two
     templates can carry it. Your very first sign-in creates your account, so
     (with *Confirm email* on, the default) it sends **Confirm sign up**; every
     later one sends **Magic link or OTP**.
     Set both: subject `Your Guapo sign-in code: {{ .Token }}`, body the
     contents of [supabase/templates/magic_link.html](supabase/templates/magic_link.html).
     Each email then carries both the code and a link that opens the app. (The
     defaults have no code, so skipping **Confirm sign up** leaves your first
     email without one.)
   - *Who can get the email*: until you set up your own SMTP server, Supabase's
     built-in mailer [only delivers to members of your project's team](https://supabase.com/docs/guides/auth/auth-smtp)
     and sends just a couple of emails an hour. Sign in to Guapo with the email
     of your Supabase account, or add your own SMTP server under *Emails →
     SMTP Settings*.

4. **Deploy the tagger** with its secrets:

   ```bash
   cp supabase/functions/.env.example supabase/functions/.env
   # put your Gemini key in GEMINI_API_KEY, and the email you sign in with in
   # ALLOWED_EMAILS (required: while it's empty, tagging refuses everyone)
   supabase secrets set --env-file supabase/functions/.env
   supabase functions deploy tag-item
   ```

5. **Point the app at it**:

   ```bash
   make secrets   # creates ios/Config/Secrets.xcconfig (git-ignored)
   ```

   Fill in `GUAPO_SUPABASE_URL` and `GUAPO_SUPABASE_PUBLISHABLE_KEY` (Dashboard →
   Project Settings → API Keys). Build and run, then sign in with the email
   from steps 3 and 4.

6. **Close the door behind you.** After your first sign-in, turn off
   *Authentication → Sign In / Providers → Allow new users to sign up*. Guapo
   has one owner, and `ALLOWED_EMAILS` already keeps anyone else from spending
   your Gemini quota.

### On your own iPhone

A free Apple ID is enough. In `Secrets.xcconfig` set `DEVELOPMENT_TEAM` (Xcode →
Settings → Accounts shows it) and a `GUAPO_BUNDLE_ID` unique to you, such as
`com.yourname.guapo`. Plug in the phone, pick it as the run destination, and run.
Free provisioning expires after 7 days; running from Xcode again renews it.
Background removal needs a real device (the Simulator keeps the whole photo).

## Develop locally against a full stack

Needs Docker running.

```bash
make db-start          # Postgres, Auth, Storage, Functions in Docker
supabase status        # prints the local URL and publishable key
```

In `Secrets.xcconfig`, use the commented local lines (`http://127.0.0.1:54321`
and that key). Sign-in emails land in Mailpit at http://127.0.0.1:54324. To tag
with Gemini locally, fill `supabase/functions/.env` (your Gemini key, and the
email you sign in with as `ALLOWED_EMAILS`) and run `make functions-serve`.
`make db-stop` frees the memory when you're done.

## Tests and checks

| Command | What it runs |
| --- | --- |
| `make test` | GuapoCore tests on the Mac, app tests in the Simulator, and the Edge Function checks |
| `make test-core` | GuapoCore alone on the Mac: fastest loop for domain logic |
| `make test-functions` | `deno fmt`, `deno lint`, type check, and the function's tests |
| `make test-db` | pgTAP tests proving one user can never read or write another's rows or photos (needs `make db-start`) |
| `make lint` / `make format` | SwiftFormat, SwiftLint, deno fmt and lint |
| `make smoke IMAGE=/path/to/photo.jpg` | One real Gemini call with the production prompt and schema |

[CI](.github/workflows/ci.yml) runs all of it except the smoke test on every
push. It needs no secrets.

## Security and privacy

- **No secrets in the app.** It holds only the Supabase *publishable* key, which
  is designed to ship in clients. The Gemini key exists only as an Edge Function
  secret. `Secrets.xcconfig` and `functions/.env` are git-ignored.
- **Row Level Security on every table** and on the photo bucket: rows and files
  are readable and writable only by their owner, enforced by Postgres, not app
  code. Signed-in users get only the table privileges a policy covers, anonymous
  callers none, and a row can only point at photos in its owner's folder. The
  pgTAP suite tests this directly.
- **The tagger only answers you.** It requires a signed-in user's token, and
  only emails listed in `ALLOWED_EMAILS` get an answer; an empty list refuses
  everyone. Sign-ups are off after setup.
- **Photos are re-encoded before upload**, so camera EXIF (including location)
  never leaves the phone.
- **What Gemini sees:** a 768 px copy of the cutout, flattened on white. Note
  that on Gemini's free tier, Google may use submitted content to improve its
  products; use a paid key if that matters to you.
- **Signing out wipes the device:** cached closet, photos and today's look.

## Project layout

```
ios/
  project.yml              XcodeGen spec (the .xcodeproj is generated)
  Config/                  xcconfig files; Secrets.example.xcconfig to copy
  Guapo/                   the app: App, Data, DesignSystem, Features, FlatLay, Support
  GuapoTests/              app tests (Swift Testing)
  Packages/GuapoCore/      domain package and its tests
supabase/
  migrations/              schema, RLS, storage bucket
  functions/tag-item/      the tagging Edge Function
  functions/_shared/       taxonomy, schema, Gemini client, logging
  tests/database/          pgTAP RLS tests
  templates/               the sign-in email
scripts/                   app icon renderer, simulator picker
docs/                      architecture and Swift primer
```

## Roadmap

- **v1: outfit suggestions.** Gemini proposes looks from your closet, using
  weather, occasion and your fit notes, reusing the flat-lay renderer.
- **v2: try-on.** See a look on a photo of yourself (the Try-on tab is its placeholder).

## Credits

Instrument Serif by The Instrument Serif Project Authors, under the
[SIL Open Font License](ios/Guapo/Resources/Fonts/OFL.txt).

## License

The code is under the [MIT License](LICENSE). The bundled Instrument Serif
font keeps its own license, the OFL linked above.
