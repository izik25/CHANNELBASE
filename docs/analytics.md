# Analytics and ads measurement

The marketing site can report to **Google Analytics 4** and to **Meta** (browser Pixel plus the
server-side Conversions API). Both are off until two things are true:

1. the ID is set in the environment, and
2. the visitor accepted that cookie category in the banner (`Analytics` for GA4,
   `Advertising` for Meta).

"Reject non-essential", "Do Not Sell or Share My Personal Information" (footer and Privacy
Policy) and a browser Global Privacy Control signal all keep Meta off. Choices live in the
first-party `cb_consent` cookie (`1.a<0|1>.m<0|1>`, 180 days).

Code: `apps/web/lib/consent.ts` (cookie), `apps/web/components/consent.tsx` (banner, preferences,
footer links), `apps/web/lib/analytics.ts` (loading + events), `apps/api/src/routes/marketing.ts`
and `apps/api/src/lib/meta-capi.ts` (Conversions API, waitlist).

## Environment

| Variable | Where | What |
|---|---|---|
| `NEXT_PUBLIC_GA4_MEASUREMENT_ID` | web | GA4 → Admin → Data streams → Web → Measurement ID (`G-…`) |
| `NEXT_PUBLIC_META_PIXEL_ID` | web **and** API | Meta Events Manager → Data sources → your dataset/Pixel → ID |
| `META_CAPI_ACCESS_TOKEN` | API only | Events Manager → dataset → Settings → Conversions API → Generate access token |
| `META_CAPI_TEST_EVENT_CODE` | API only | Events Manager → Test events → code (`TEST…`). Remove after testing |
| `META_GRAPH_API_VERSION` | API only | Optional, default `v23.0` |

On the VPS all of them go in `/opt/channelbase/.env.production`. The API reads the whole file;
the web container only gets the public ones listed under `web.environment` in
`deploy/docker-compose.yml`. The web values are read at request time (not baked into the
build), so after editing the file, `docker compose ... up -d web api` is enough.

## Events

Each Meta event gets one UUID (`event_id`) in the browser. The Pixel sends it as `eventID`, and
the browser posts the same id to `POST /api/events/meta`, which forwards it to the Conversions
API, so Meta counts the pair once. Money values on the server come from the database, not from
the browser.

| Meta | GA4 | Fires when |
|---|---|---|
| `PageView` | `page_view` | Each navigation. Meta only on public pages (`/`, `/faq`, `/terms`, `/privacy`, `/login`, `/register`) |
| `Lead` | `generate_lead` | A new address joins an email list via `POST /api/waitlist` (not on a duplicate or invalid email). CAPI is sent by that endpoint itself, with the hashed email. No form on the site uses it right now (the Founding 100 form was replaced by the Black Friday sale) |
| `CompleteRegistration` | `sign_up` | An account is created: email/password, or a first Google sign-in (the API adds `new=1` to the callback). Never on login |
| `InitiateCheckout` | `begin_checkout` | `POST /billing/checkout` succeeded for a plan. Value = plan price |
| `Purchase` | `purchase` | The plans dialog sees the subscription `ACTIVE`, once per checkout. Server value = the latest `Payment` amount for that subscription; nothing is sent unless one exists |

Never sent: prompts, scripts, video content, raw emails, query strings or URL fragments
(URLs are cut to origin + path). The email (and user id) go to Meta only as SHA-256 hashes, from
the server. Meta's automatic event detection is disabled (`autoConfig: false`).

## Verifying

1. Set `META_CAPI_TEST_EVENT_CODE`, restart the API, open the site in a clean browser profile.
2. Before clicking anything in the banner, DevTools → Network must show **no** requests to
   `googletagmanager.com`, `google-analytics.com`, `connect.facebook.net` or `facebook.com`.
3. Accept all. Meta Events Manager → Test events shows `PageView` from both *Browser* and
   *Server*, marked as deduplicated. GA4 → Admin → DebugView shows `page_view`
   (install the GA Debugger extension, or add `debug_mode` temporarily).
4. Join the founding list, register, open checkout: `Lead`, `CompleteRegistration`,
   `InitiateCheckout` appear. `Purchase` needs a real (or admin mock) checkout.
5. Footer → "Do Not Sell or Share…": later navigations send nothing to Meta.
6. Remove `META_CAPI_TEST_EVENT_CODE` when done.
