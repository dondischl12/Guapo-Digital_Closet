# Guapo

[Explore the fashion coach library](docs/fashion/README.md) for design references, outfit examples, swap guidance and the recommendation review plan.

A closet and stylist for you and your friends, on iPhone and on the web.
Photograph a piece of clothing, and Guapo lifts it off the background,
straightens it and touches it up like a catalog shot (all on your device),
tags it with AI (category, colors, formality, season, vibe…) and files it in
your wardrobe. Each morning it
styles three looks from what you own for where you're going and today's
weather, lays them out flat, and says why each one works. It can match a look
from an inspo photo, and give an honest read on a mirror pic.

Everyone gets their own private closet, and it stays **$0 to run**: a SwiftUI
app and a mobile-first website (GitHub Pages, add it to your home screen),
Supabase's free tier behind both, Gemini's free tier for tagging and styling,
and Open-Meteo (free, no key) for the forecast. Daily AI limits per person, and
one for everyone, keep the free tier from running out.

| Today | Wardrobe | Add a piece | Fit |
| --- | --- | --- | --- |
| <img src="docs/screenshots/today.jpg" width="200" alt="Today: the day's weather, occasion chips, and a named look laid flat on linen with a label for a piece that hasn't been worn yet"> | <img src="docs/screenshots/wardrobe.jpg" width="200" alt="Wardrobe: wear stats above a two-column grid of pieces, each with its wear history"> | <img src="docs/screenshots/add.jpg" width="200" alt="Add a piece: photo tips, then Take a photo or Choose from library"> | <img src="docs/screenshots/fit.jpg" width="200" alt="Fit: the mirror check card above height and plain-language body notes"> |
| Three flat-lay looks for the occasion and forecast, each with a reason. Swap any piece from ranked alternatives, log it as worn. | Every piece with its wear count. A terracotta dot marks pieces idle for 30+ days. Filter, search, edit, mark in the wash, or build a look around one. | Camera or library → background removed on-device (Vision) → AI tags you can correct → saved. | Height and plain-language fit notes ("long torso") the stylist dresses around, and the mirror check. |

| Swap | Mirror check |
| --- | --- |
| <img src="docs/screenshots/swap.jpg" width="200" alt="Swap sheet: the best replacements for the top, each with why it ranks there"> | <img src="docs/screenshots/mirror.jpg" width="200" alt="Mirror check: a verdict, then the photo with numbered pins"> |
| Tap a piece for ranked replacements and why each one fits. | A verdict and numbered notes pinned to your photo, with fixes. |

<sub>Screenshots are from demo mode, which draws fabric swatches where your photographed pieces would be and answers with sample stylist output.</sub>

### What the stylist does

| | |
| --- | --- |
| **Occasion and weather** | Pick everyday, class, work, date, interview, going out, gym or family dinner. The forecast for where you are (or a city you choose) decides layers, fabrics and shoes that can take rain. |
| **Outfits from your closet only** | The phone sends your clean, weather-fit pieces as short refs (`c1`, `c2`…), and the model can only answer with those refs, so it can't invent a piece. Each look comes back with a name and a reason. |
| **Dress code or vibe** | Type "old money but not try-hard" or "smart casual" and the looks follow it; the stylist shows how it read your words. |
| **Swap** | Tap any piece for up to three best replacements, ranked on the phone with no model call, then everything else that fits the spot. |
| **Build around a piece** | From any item, "Build a look around this" pins it into every look. |
| **Rediscover** | Every look includes something you haven't worn in a month or more. |
| **Long day on my feet** | Leaves out dress shoes and stiff fabrics. |
| **Weather nudge** | If the forecast turns colder or wetter after the looks were built, Today offers the layer to add. |
| **Inspo match** | Show it a look from Pinterest or the street; it builds the closest outfit you own and names what's missing. |
| **Mirror check** | Snap a fit pic and get numbered notes pinned to the photo: what works, what to fix, and notes worth saving to a piece or your fit profile. |

Today never comes up empty: when the stylist can't be reached (offline, quota
spent), the phone builds the looks itself with the same scoring rubric, and
says so.

## Studio and batch import

Choose several photos and review one piece at a time. For a fresh product shot of a new or existing piece, see [AI studio reshoots and setup](docs/STUDIO.md). The optional studio function uses Cloudflare Workers AI. Local touch-up works without it.

## Run it in two minutes (no accounts)

Needs a Mac with Xcode 27 and [Homebrew](https://brew.sh).

```bash
make bootstrap   # installs xcodegen, swiftformat, swiftlint, deno, supabase CLI
make open        # generates Guapo.xcodeproj and opens it
```

Press Run. With no backend configured the app starts in **demo mode**: a
signed-in sample closet held in memory, so every screen works with no Supabase
project and no API key.

The website needs Node 24:

```bash
cd web && npm ci && npm run dev   # http://localhost:5173, demo mode too
```

Cutouts on the website need its model in `web/public/models` (86 MB, not in
git). Build it once with the pinned tools; the Pages workflow does the same:

```bash
python3 -m venv /tmp/guapo-cutout
/tmp/guapo-cutout/bin/pip install -r web/scripts/cutout-model/requirements.txt
/tmp/guapo-cutout/bin/python -I web/scripts/cutout-model/build.py web/public/models
```

Without it the site works the same, and pieces keep their photo's background.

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
│ publishable key only     │  768px JPG │ Edge Functions (Deno)               │
│                          ├──────────► │   tag-item   a photo → tags         │
│ filters + ranks looks    │  refs only │   style      candidates → looks     │──► Gemini API
│ on the phone             ├──────────► │   fit-check  mirror pic → notes     │
│                          │            │   Gemini → JSON → zod-validated     │
│ forecast ────────────────┼──► Open-Meteo   GEMINI_API_KEY lives only here   │
└──────────────────────────┘            └─────────────────────────────────────┘
```

- **ios/Guapo**: the app. `@Observable` stores, Swift 6 strict concurrency
  (main actor by default, heavy work opted out with `@concurrent`).
- **ios/Packages/GuapoCore**: the pure-Swift domain: models, wire formats,
  freshness, the stylist's filters and scoring rubric, flat-lay geometry.
  Foundation only, fully unit-tested.
- **web**: the website (Vite, React, TypeScript). `web/src/core` is GuapoCore
  ported to TypeScript, checked against recorded Swift outputs, so both
  clients style the same looks from the same closet. It talks to the same
  Supabase project and functions with the same publishable key.
- **supabase/migrations**: schema, RLS policies, the private bucket, `log_wear`,
  the daily AI allowances and the closet caps.
- **supabase/functions**: the only code that calls an AI model: `tag-item`,
  `style` (outfits and inspo match) and `fit-check`. Their contract with the app
  is [docs/STYLIST_API.md](docs/STYLIST_API.md).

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
   - *URL Configuration*: set Site URL to your website
     (`https://YOUR-NAME.github.io/YOUR-REPO/`) and add both
     `https://YOUR-NAME.github.io/YOUR-REPO/**` and `guapo://auth-callback`
     under Redirect URLs.
   - *Sign In / Providers → Email*: keep Email enabled, set the OTP length to 6.
   - *The email itself*: on the free plan, Supabase's built-in mailer sends
     its default emails and won't let you change them. Those carry a sign-in
     **link** but no code, and that's enough: open the email on the phone, tap
     the link, and Guapo opens signed in. To get a 6-digit code as well (handy
     when the email isn't on the phone, or for the Simulator), add a free SMTP
     sender under *Emails → SMTP Settings*, which unlocks *Emails → Templates*.
     Then set two templates: your very first sign-in creates your account, so
     (with *Confirm email* on, the default) it sends **Confirm sign up**; every
     later one sends **Magic link or OTP**. Set both: subject
     `Your Guapo sign-in code: {{ .Token }}`, body the contents of
     [supabase/templates/magic_link.html](supabase/templates/magic_link.html).
   - *Who can get the email*: Supabase's built-in mailer
     [only delivers to members of your project's team](https://supabase.com/docs/guides/auth/auth-smtp)
     and sends just a couple of emails an hour, so friends need your own SMTP
     sender. A Gmail account works for free: turn on 2-Step Verification, create
     an [app password](https://myaccount.google.com/apppasswords), and under
     *Emails → SMTP Settings* enter host `smtp.gmail.com`, port `465`, your Gmail
     address as both username and sender, and the app password. Then raise
     *Rate Limits → emails per hour* to what you need (30 is plenty).

4. **Deploy the functions** with their secrets:

   ```bash
   cp supabase/functions/.env.example supabase/functions/.env
   # put your Gemini key in GEMINI_API_KEY; the daily limits are optional
   # (AI_DAILY_LIMIT_TAG_ITEM, _STYLE, _FIT_CHECK per person, _EVERYONE for the
   # whole project; the defaults are 60, 30, 10 and 600)
   supabase secrets set --env-file supabase/functions/.env
   supabase functions deploy tag-item style fit-check
   ```

   Coming from v0? Run `supabase db push` again for the v1 migration (a look's
   occasion, name and reason saved when you wear it; saved fit checks), then
   deploy `style` and `fit-check`. Install the v1 app at the same time: the
   migration replaces `log_wear`'s signature, so a v0 build can't log wears.

5. **Point the app at it**:

   ```bash
   make secrets   # creates ios/Config/Secrets.xcconfig (git-ignored)
   ```

   Fill in `GUAPO_SUPABASE_URL` and `GUAPO_SUPABASE_PUBLISHABLE_KEY` (Dashboard →
   Project Settings → API Keys). Build and run, then sign in with the email
   from steps 3 and 4.

6. **Put the website up** (GitHub Pages, free). In the repository's settings:
   *Pages → Source: GitHub Actions*, and under *Secrets and variables →
   Actions → Variables* add `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`
   (the same two values; both are public by design, so they're variables, not
   secrets). The [Pages workflow](.github/workflows/pages.yml) builds and
   publishes `web/` on every push to `main` that touches it.

7. **Share the link.** Friends open the website, enter their email and the
   6-digit code, and get their own closet. On a phone, *Share → Add to Home
   Screen* makes it open like an app. Anyone with the link can sign up; the
   daily limits are what keep that free. To pause new accounts, turn off
   *Authentication → Sign In / Providers → Allow new users to sign up*.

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
and that key); for the website, copy `web/.env.example` to `web/.env.local`
and fill in the same two. Sign-in emails land in Mailpit at
http://127.0.0.1:54324. To tag with Gemini locally, put your Gemini key in
`supabase/functions/.env` and run `make functions-serve`; it serves all three
functions.
`make db-stop` frees the memory when you're done.

## Tests and checks

| Command | What it runs |
| --- | --- |
| `make test` | GuapoCore tests on the Mac, app tests in the Simulator, and the Edge Function checks |
| `make test-core` | GuapoCore alone on the Mac: fastest loop for domain logic |
| `make test-functions` | `deno fmt`, `deno lint`, type check, and the functions' tests, including the wire contract |
| `make contract` | Re-records the app ↔ function wire goldens after an intended change, then checks both sides read them |
| `make test-db` | pgTAP tests proving one user can never read or write another's rows or photos, plus the v1 schema rules, the daily AI limits and the closet caps (needs `make db-start`) |
| `cd web && npm test` | The website's tests, including GuapoCore's ported tests and the Swift parity check |
| `cd web && npm run lint && npm run typecheck` | ESLint, Prettier and TypeScript for the website |
| `make lint` / `make format` | SwiftFormat, SwiftLint, deno fmt and lint |
| `make smoke IMAGE=/path/to/photo.jpg` | One real tagging call with the production prompt and schema |
| `make smoke-style` (optionally `INSPO=/path/to/photo.jpg`) | Real looks (or an inspo match) for the sample closet |
| `make smoke-fit-check PHOTO=/path/to/mirror.jpg` | One real mirror check |

The wire contract is a set of golden JSON files in
`supabase/functions/_shared/testing/contract`: the app's tests encode the
requests, the functions' tests run them through the real handlers, and the
app's tests decode the answers. A change on either side that the other can't
read fails CI.

[CI](.github/workflows/ci.yml) runs all of it except the smoke tests on every
push. It needs no secrets.

## Security and privacy

- **No secrets in the app or the website.** They hold only the Supabase
  *publishable* key, which is designed to ship in clients; the website refuses
  to start with a secret key. The Gemini key exists only as an Edge Function
  secret. `Secrets.xcconfig`, `web/.env.local` and `functions/.env` are git-ignored.
- **Row Level Security on every table** and on the photo bucket: rows and files
  are readable and writable only by their owner, enforced by Postgres, not app
  code. Signed-in users get only the table privileges a policy covers, anonymous
  callers none, and a row can only point at photos in its owner's folder. The
  pgTAP suite tests this directly.
- **Daily limits keep it free.** All three functions require a signed-in
  user's token. Each person gets a daily allowance per function, and the whole
  project a daily cap, counted in Postgres before any model call (a request
  that never reaches the model isn't counted). Past a limit the function
  answers 429 with when it resets, and the apps fall back to styling on the
  device. A closet holds at most 500 pieces and 250 MB of photos. If the
  counter can't be reached the functions refuse rather than run uncounted.
- **The model can't invent a piece.** The stylist answers in refs the phone
  sent; the server drops any other ref, and the phone maps refs back to its own
  items.
- **Photos are re-encoded from pixels**, so camera EXIF (including location)
  never leaves the phone. The app tests check this.
- **Inspo and mirror photos are never stored.** The app holds them in memory
  and the function passes them to Gemini for one call; neither writes them to
  disk, the database or storage. A saved fit check keeps only the notes.
- **What Gemini sees:** a 768 px copy of a new piece's cutout, flattened on
  white; your pieces' names and tags (no photos) when styling; and an inspo or
  mirror photo, at most 1600 px. Note that on Gemini's free tier, Google may use
  submitted content to improve its products; use a paid key if that matters to you.
- **Weather without tracking:** approximate location only, rounded to about a
  kilometre before it goes to Open-Meteo, or a city you pick instead.
- **Signing out wipes the device or browser:** cached closet, photos, today's
  looks and the saved weather place.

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
  functions/tag-item/      tagging a new piece
  functions/style/         outfits and inspo match
  functions/fit-check/     the mirror check
  functions/_shared/       taxonomy, schemas, stylist prompt, Gemini client,
                           logging, wire-contract goldens
  tests/database/          pgTAP RLS tests
  templates/               the sign-in email
web/                       the website: src/core (GuapoCore in TypeScript),
                           src/data, src/features, src/ui
scripts/                   app icon renderer, simulator picker
docs/                      architecture, stylist API, Swift primer
```

## Roadmap

- **v0: the closet.** Photograph, lift, tag, file, wear. Done.
- **v1: the stylist.** Occasion- and weather-aware looks, swaps, inspo match,
  mirror check. Done.
- **v1.5: friends and the web.** Open sign-ups with daily AI limits, and the
  website with every v1 feature, cutouts included (on the device's GPU, where
  the browser has WebGPU). Done.
- **v2: try-on.** See a look on a photo of yourself (the Try-on tab is its placeholder).

## Credits

Instrument Serif by The Instrument Serif Project Authors, under the
[SIL Open Font License](ios/Guapo/Resources/Fonts/OFL.txt).

The website's cutouts use ISNet from [DIS](https://github.com/xuebinqin/DIS)
by Xuebin Qin et al., under the [Apache License 2.0](web/scripts/cutout-model/LICENSE-Apache-2.0.txt)
([notice](web/scripts/cutout-model/NOTICE.txt)), exported to ONNX by
[rembg](https://github.com/danielgatis/rembg) (MIT), and run by
[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT).

## License

The code is under the [MIT License](LICENSE). The bundled Instrument Serif
font keeps its own license, the OFL linked above.
