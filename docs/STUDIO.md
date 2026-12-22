# Studio photos

Choose multiple library images, one garment per image. Guapo loads them one at a time so that full-resolution photos do not accumulate in memory. Review each piece, then save or skip it. On iPhone, **Save and take another** reopens the camera.

In a connected closet, tap **AI studio reshoot** while adding a piece or from an existing piece in Wardrobe. Guapo sends a JPEG copy of the full original, including whatever is behind the garment, to Cloudflare through the authenticated Supabase function. Use photos of clothing alone. Guapo re-encodes at 504 pixels on the longest side to strip metadata and stay below the model's input limit.

Check the preview for altered text, logos, color, seams and silhouette. The model can invent details. For a new piece, switch back to the original before saving if needed. For an existing piece, **Use studio photo** replaces the display cutout. Guapo keeps the source photo, item ID, tags and wear log. The previous display cutout is removed after a successful replacement. Closing without saving leaves the item unchanged.

## Enable the optional cloud feature

1. Use a Cloudflare account on Workers Free. Create an account-scoped API token with Workers AI execution access for that account. Keep the token out of the browser, iOS project, Git and chat.
2. In the linked Supabase project's Edge Function secrets, set STUDIO_ACCOUNT_ID to the Cloudflare account ID and STUDIO_AI_TOKEN to the token.
3. From the repo root, deploy the function with the Supabase CLI.

```sh
supabase functions deploy studio
```

4. Build the updated website or app and sign in. Demo mode has no live model. Test one plain garment and one printed garment before processing the rest. On iPhone use a physical device because the simulator may lack Vision foreground segmentation.

The endpoint fails closed if either secret is missing. When Studio fails or quota runs out, keep the local version. It makes one provider request per reshoot and shares the existing tag allowance (default 60 calls per person per UTC day) and project cap. With automatic tagging and one reshoot, 30 new pieces use the daily personal allowance. Local processing and manual tags still work.

The [FLUX.2 Klein 4B endpoint](https://developers.cloudflare.com/changelog/post/2026-01-15-flux-2-klein-4b-workers-ai/) uses one reference and a 512 × 512 result. At [published Workers AI rates](https://developers.cloudflare.com/workers-ai/platform/pricing/), one input tile plus one output tile costs 31.42 neurons, or roughly $1.73 for 5,000 requests before free usage. Rates can change. Workers Free stops at the account's daily allowance. The code does not enforce a dollar cap on a paid account.

The API tests mock the provider. No live image is sent by the test suite.
