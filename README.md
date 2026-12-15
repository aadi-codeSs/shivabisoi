# Shiva. · Single-host events

**[Setup and Razorpay instructions](SETUP.md)** · **[Edit the website content](site-content.json)**

A Next.js site for a single host, with three fictional Mumbai events for local development, direct event links and one-place checkout. Every event page reuses the homepage cards below its booking area for up to two other eligible events.

Vercel production uses Supabase PostgreSQL in Mumbai via the transaction pooler (port 6543). The server uses a restricted application login in `DATABASE_URL` and verifies TLS using the PEM certificate in `DATABASE_SSL_CA`. Keep both server-side. Use a separate table-owner connection for migrations and imports. Local development still uses PGlite by default.

With `SHOW_EVENT_PREVIEWS=true`, the public site shows read-only sample events until the first event is published. Database failures never fall back to samples. Configure payment and email delivery before publishing approved events. No sample bookings are copied into Supabase.

## Run the local demo

Use Node.js 22 or newer and npm. Leave database and payment environment variables unset to use the local simulator.

```sh
npm ci
npm run db:migrate
npm run content:validate
npm run content:apply
npm run dev
```

Open [the homepage](http://127.0.0.1:3000) or [The Listening Room](http://127.0.0.1:3000/the-listening-room). Submit a name and test email, then choose **Simulate payment**, **Simulate failure**, **Simulate delayed payment**, or **Cancel checkout** in the clearly labeled local checkout. In the simulator, “sent” means simulated delivery, not an email in an inbox. Set `SIMULATOR_EMAIL_MODE=fail` in a local environment file and restart to see the confirmed-but-email-delayed state.

Local commands use embedded PostgreSQL (PGlite) in `.local/postgres` unless a `DATABASE_URL` is supplied. **Stop the local dev server before running database commands against the same embedded store.** Use a real PostgreSQL database when the app and CLI must connect concurrently. Production bookings require PostgreSQL and reject the simulator. Production imports reject demo IDs. If the three dates have passed, update them in the content file and run the validation and apply commands again.

## Replace content and publish an event

- The v2 visual settings are in [app/globals.css](app/globals.css). Photos are monochrome via CSS; the original color files remain intact. To restore color, remove grayscale from the image rule and the settle animation. Adjust `--reveal-distance` to change how far the guest scrolls through the portrait. [Home motion](components/home-motion.tsx) limits Lenis 1.3.23 to fine-pointer homepage visits with motion enabled; checkout does not initialize it.
- Columbia and Overused were not supplied. The site lists them first, then uses locally bundled Marcellus and Manrope. To adopt the reference typefaces, add licensed local web fonts with `@font-face`, then rerun `npm test` to check the actual line widths and booking layouts. For updated screenshots, run the same command with `CAPTURE_SCREENSHOTS=1` in the environment.
- Replace the host's wordmark, introduction, bio, four characteristics, policies, links, and support address in [site-content.json](site-content.json). Treat the fictional statements and policies as placeholders, not as claims or approved terms.
- Replace the WebP photos in [public/images](public/images) or update the paths and meaningful alt text in content. The [host portrait](public/images/portrait.webp) is the supplied photo of Shiva. Only the five decorative crops and event covers are demo imagery generated with ImageGen, depicting candlelit tables, a courtyard, a hi-fi listening room, and a ceramics studio.
- Edit the events array in the same file. Assign approved events new immutable IDs and unique slugs before first publication. Put only public venue information in `publicLocation`; put any hidden address in `privateAddress`. Use ISO 8601 timestamps with an explicit offset, an IANA time zone, an integer price in minor units, and an all-in price. Remove both image fields for an image-free event.

```sh
npm run content:validate
npm run content:apply
```

Validation performs the same checks and rolls back. Preview on a separate staging database with `published: true` there; drafts are intentionally 404, not shareable previews. After checking the preview, import the approved published record into the intended database and copy its root-level URL. Update by the same ID; do not reuse or change a published slug. Price updates affect new checkout, never the original booking snapshot. Mark cancellations using `cancelled: true` and review affected payments separately.

## Private operations

```sh
npm run door:export -- the-listening-room door-list-listening-room.csv
npm run payments:alerts -- the-listening-room
npm run bookings:stats -- the-listening-room
```

Run these from a trusted host with database access. Export to a new, private file shortly before doors open. The CSV includes confirmed non-refunded places only, with amount in minor units and a blank check-in field. Keep it off public or shared storage. Check name and code and mark entry once. Privately verify name and email if the guest lost their code. Use alerts and Razorpay payment IDs to reconcile late or duplicate captures, cancellations, partial refunds, and failed deliveries. Issue approved refunds in the provider dashboard, then confirm reconciliation updated the private list. No external guest tracking SDK is installed; report unique confirmed bookings and booking-based checkout completion, not visit-based conversion or direct/referral attribution.

## Configure and test a private sandbox

Set the canonical `SITE_URL`, a separate `DATABASE_URL`, `PAYMENT_MODE=razorpay`, and the `rzp_test_` API keys; see [.env.example](.env.example). Keep live keys and live opt-in disabled during development. Configure payment capture in Razorpay Test Mode, including UPI and cards if the test merchant supports them. Set a separate test webhook secret and account ID, then configure the Test Mode URL `/api/payments/webhook` on an HTTPS staging origin, using `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, and refund events available in the dashboard. The handler checks the raw signature and re-fetches provider records.

Configure a scheduler, independent of browser traffic, to **POST** `/api/maintenance` about once a minute with `Authorization: Bearer <CRON_SECRET>`. Use a deployment timeout that accommodates reconciliation and delivery, and monitor the scheduler for failures. Configure a verified Resend sender, API key, approved booking support address, and operator email. Keep credentials, payloads, guest details, private addresses, and exports out of logs and version control.

Build with `npm run build`; run the production app with `npm start` after migrating its PostgreSQL database. Do not publish or opt into live payments before the host approves the final identity, assets, four characteristics, policies, retention/deletion rules, event data, pricing, support and door-list owner. Verify a real **test-mode** purchase on a phone, confirmation email, CSV export and refund update on the private staging instance before release. For developer QA, run `npm test` using installed Google Chrome (or set `PLAYWRIGHT_BROWSER_CHANNEL=msedge` on Windows). Tests use isolated embedded stores and no external payment or email credentials.

For a private, untracked JSON array of event records, use `npm run events:validate -- path/to/events.json` followed by `npm run events:import -- path/to/events.json`. The main content file must never be placed inside the public assets folder.

See the [previous acceptance test report and screenshots](docs/test-report.md) for the original design baseline.
