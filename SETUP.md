# Shiva. — Site content and Razorpay setup

## Run the site locally

Use Node.js 22 or later and npm. On a fresh checkout run `npm ci`. Leave `DATABASE_URL` and payment keys unset to use local PGlite and the simulator. If you have configured a different database, check the target before applying changes.

```sh
npm run db:migrate
npm run content:validate
npm run content:apply
npm run dev
```

Open [the homepage](http://127.0.0.1:3000/) or [The Listening Room](http://127.0.0.1:3000/the-listening-room). The development simulator never charges a card or sends email. For a local Razorpay test instead, set up the separate test environment below **before** running these commands.

## Edit the site in one file

Edit [site-content.json](site-content.json) at the project root, not in `public`. Use UTF-8, double quotes, no comments and no trailing commas.

- **host**: name, wordmark, portrait, bio, contact address, links and policies. Use a single string for the headline, e.g. `"headline": "FILMCLUB"`. Keep two statement lines, five opening photos, and four characteristics. Leave `extendedBio` empty to hide Read more. Use HTTPS links, e.g. `{"label":"Instagram","url":"https://www.instagram.com/yourname/"}`.
- **Photos**: place replacement files under [public/images](public/images). Use paths like `/images/portrait.webp`. Set meaningful alt text for the portrait and covers; decorative photos can use empty alt text. Set both event image fields to `null` for no cover.
- **labels**: navigation, headings, registration, status messages, confirmation, and metadata. The site description substitutes `{name}`. **confirmationEmail**: keep the placeholders for the guest, event, amount, code and support email in the corresponding fields. The app supplies the time and verified venue.
- **events**: edit the title, description, details, venue, dates, time zone, capacity and flags. Supply ISO timestamps with a numeric offset or Z, e.g. `2027-02-20T19:00:00+05:30`, and an IANA zone such as `Asia/Kolkata`. The end must follow the start and the registration cutoff cannot follow the start.
- **Price**: use integer minor units. For INR, **₹1,500 equals 150000 paise**. Set `"priceMinor": 150000, "currency": "INR"`. This is the all-in price for one place. The server reads the price from the database, not the browser.
- **Identity**: never change an existing ID. Keep published slugs stable. Use unique lowercase hyphenated slugs. To withdraw an event, apply `published: false`; use `cancelled: true` to keep a readable cancellation page. Removing an entry from the file does not delete its database record.
- **Privacy**: only `publicLocation` is public. A nonempty `privateAddress` is included only on verified confirmation and in its email. The bundled example is fictional. Never put credentials in this file or publish real private addresses in a shared Git repository. Use a private working copy for a sensitive import; do not commit those values.

### Apply edits

Stop the local server with Ctrl+C **before using the same embedded database from the CLI**. Run:

```sh
npm run content:validate
npm run content:apply
npm run dev
```

Validation checks the file and runs the database import inside a transaction that rolls back. If there is no local database yet, only structural checks run: migrate first, then validate again. Apply validates again and upserts by ID in one transaction. Duplicate IDs/slugs, published URL changes and capacity below commitments are rejected. Previous payments, booking codes and price snapshots stay intact. A changed price requires fresh consent at checkout.

Profile and label changes load from the file on restart or rebuild. **Event changes need the database sync**, including when the site is hosted. The isolated test fixtures and `db:seed` are not a second place to edit the site. On a hosted database use an authorized operator connection, not the restricted web runtime role. Demo IDs are rejected in production; only a dedicated non-production test database may opt into them with `ALLOW_DEMO_DB=1`.

## Configure Razorpay Test Mode

1. [Sign in or create a Razorpay account](https://dashboard.razorpay.com/). Choose **Test Mode**. Under **Account & Settings → Website and app settings → API Keys**, choose **Generate Key**. Save the Test Key ID and secret privately. See [Razorpay API keys](https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/).
2. Copy [.env.razorpay.example](.env.razorpay.example) to `.env.local` at the project root, or merge those settings if the file exists. Keep `PAYMENT_MODE=razorpay`, set `RAZORPAY_KEY_ID` to the `rzp_test_` ID and `RAZORPAY_KEY_SECRET` to its secret. Keep `ALLOW_LIVE_PAYMENTS=false`. Never add a `NEXT_PUBLIC_` prefix to credentials, share secrets in chat, or commit the private file.
3. Enable automatic capture in Test Mode. Checkout displays the methods supported by your merchant configuration, currency, and device, including UPI, cards, net banking and wallets where available. The site collects name and email only; Razorpay or the bank may require more information.
4. Run `npm run payments:check` for local checks. Optionally run `npm run payments:check -- --remote` for a read-only Test Mode API authentication check. Neither command creates an order. A successful key check does not prove payment capture or webhook delivery.
5. The template uses a separate local database directory for Test Mode. Run the migration, validation, apply and start commands above, then use a fresh browser session. Do not mix simulator, Test Mode and Live Mode records.

### Webhooks and reconciliation

Use an HTTPS staging domain with its own database and Test Mode keys; localhost cannot receive provider webhooks. Set `SITE_URL` to the origin. In the Test Mode dashboard, go to **Account & Settings → Webhooks** and add `https://YOUR-STAGING-DOMAIN/api/payments/webhook`. Use a separate random secret and set the identical value as `RAZORPAY_WEBHOOK_SECRET` on the server. If set, `RAZORPAY_ACCOUNT_ID` must match the merchant account ID.

Subscribe to `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, and refund events `refund.created`, `refund.processed` and `refund.failed`. Restart or redeploy after configuration. Verify HTTP 200 delivery for valid [signed webhooks](https://razorpay.com/docs/webhooks/validate-test/). The app checks the raw body signature, deduplicates events and fetches provider status. An authorization alone cannot issue a code.

Set a strong `CRON_SECRET` and configure an independent scheduler to **POST** to `/api/maintenance` every minute with `Authorization: Bearer <CRON_SECRET>`. This handles delayed payments and email retries even when the browser is closed. Use a scheduler that supports POST and authorization headers. Monitor failures and check `npm run payments:alerts`.

### Verify success and failure

- **Success**: open a bookable event, fill in a test name and email, and press Pay. In Razorpay Test Mode choose a supported net banking bank and select **Success** on its mock bank page. If the UPI ID option is available, use `success@razorpay`. Verify capture, one confirmation code, and the same code after refresh.
- **Failure**: use a fresh session and choose **Failure** on the mock bank page or use `failure@razorpay` where supported. Expect no code. Check that the details remain and Try again reopens checkout. Close the widget to test cancellation. If status is uncertain, do not pay again; wait for automatic status checks.
- Verify a delayed capture after closing the tab, webhook retries, email and a dashboard test refund before accepting real bookings. Refer to [Standard Checkout and test methods](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/). Run `npm test` for isolated simulator and mocked Razorpay tests; these do not verify your merchant account.

## Email, hosting and live switch

- Verify a sender domain in Resend. Set `RESEND_API_KEY`, `BOOKING_EMAIL_FROM`, a real `BOOKING_SUPPORT_EMAIL` and `OPERATOR_EMAIL` as shown in [.env.example](.env.example). Test with a controlled recipient. Without email delivery the confirmed guest keeps their on-screen code; failed deliveries are retried by maintenance.
- Production requires PostgreSQL. For Supabase use a pooled server connection in `DATABASE_URL` with `DATABASE_SSL_CA` for the trusted CA when required. Use a separate owner connection for migrations and imports. Run `npm run db:migrate` before the first import. `SHOW_EVENT_PREVIEWS=true` only provides read-only samples before the first publication, never a real checkout.
- After staging passes, replace demo records, support details and policies with approved content. Activate your merchant account, confirm capture settings, generate separate live keys and configure a live webhook with a new secret. Set these only in production. Enable `ALLOW_LIVE_PAYMENTS=true` explicitly there only when ready, with `PAYMENT_MODE=razorpay` and the `rzp_live_` key pair. Leave development and preview environments in Test Mode. Never test a live charge as part of setup.
