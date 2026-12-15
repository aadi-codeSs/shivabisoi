# Acceptance test report

**Version 2 · 15 December 2026 · 11 of 11 automated tests passed.** The eight original tests and three new visual tests ran on Windows, Node.js 25, Next.js 16.5.1, isolated PostgreSQL via PGlite and desktop Chrome. Browser checkout, payment notifications and email failure used the simulator. No production import, deployment, or real payment was made.

## What passed locally

- **A01–A03:** Five homepage sections, exactly four characteristics and three links; the jump link reaches events. All three root-level event links open their own booking pages. A fresh 390 × 844 browser can see the total and Pay button without scrolling. Event metadata contains its canonical URL, title, date and public venue, not the hidden address.
- **A04:** Checked 360, 390, 768 and 1440px widths, keyboard menu dismissal and focus, reduced motion, and enlarged text. The decorative portrait overlay does not obscure the readable biography. Browser widths emulate devices; they do not test a physical phone.
- **A05–A06:** Blank and malformed input errors preserve entered values; a Unicode single name can pay. Simultaneous submissions and replay resolve to the same provider order. A client amount override is ignored and a stale price version returns the server total for fresh consent. Replay was tested locally, not a timed-out external Razorpay create request.
- **A07–A09:** Concurrent buyers cannot reserve the last place twice; an expired hold can be reallocated. Wrong amount, authorization alone and an invalid verify call do not confirm a booking. Duplicate capture and late failure leave one code, one logical delivery job and one eligible CSV row.
- **A10–A12:** Dismissal and definitive failure allow retry with the same inputs. An uncertain browser refresh does not offer a new payment. A failed email leaves the code visible, a late payment without a place enters review without a code, and a refund removes the booking from the door export. Another browser cannot read private booking details. Past, cancelled, unknown and draft event states were checked.
- **A13:** A no-cover event has no blank image frame. A fourth upcoming event is excluded by the three-event limit; date-based checks verify fewer results and then an empty list.
- **A14:** Measured the opening and listing at 360, 390, 768, 1024, 1280, 1440 and 1920 CSS pixels. All five images decoded on a fresh 390px visit. At 1280 × 720, the two 120px lines have 132px pitch, the wordmark is centered at y = 62px, and the editorial columns have 80px gutters and gaps with aligned descriptions.
- **A15:** Reversed a fast wheel scroll and measured the portrait at 0%, 50% and 100% of the reveal in both directions. Switching to reduced motion removed Lenis and sticky positioning and stacked the text, portrait and bio. A separate Chrome listener check found one wheel listener on home, zero at checkout, and one after Back and three preference changes. Emulated touch navigation reached the events anchor without Lenis.
- **A16:** Opened all three events through direct links and from the list. The 52px Pay button on The Listening Room ended at y = 796px on a 390 × 844 phone and y = 642px on a 1280 × 720 laptop. Direct entry to the events anchor and browser Back kept the list in view.

The production build and TypeScript check passed. The local database CLI was also exercised for migration replay, validation rollback, immutable published slugs, price snapshots, and formula-safe CSV output.

## Visual review

Reviewed the five-photo composition and measured the [reference](https://monarque-evenements.com/) at 1280 × 720. The revised app uses the requested monochrome palette and visible 132px line spacing rather than the reference wrapper's 180px line height. **Font substitution:** the measurements and screenshots use locally bundled Marcellus and Manrope, not Columbia and Overused. Licensed reference files were not supplied. Recheck wrapping if the fonts change.

- [Full desktop homepage, reduced motion](screenshots/home-desktop.png)
- [Desktop portrait reveal, motion enabled](screenshots/portrait-desktop.png)
- [Desktop event page](screenshots/event-desktop.png)
- [Phone event page](screenshots/event-phone.png)

## Not verified before release

The official Razorpay standard-checkout and webhook-signature guides were consulted. **No Razorpay test-mode credentials, merchant configuration or Resend sender were supplied.** Real provider order recovery, checkout on a physical phone, signed delivery from Razorpay, inbox delivery, and a provider dashboard refund must be verified on private staging. The production build does not replace a test against the intended external PostgreSQL instance.
