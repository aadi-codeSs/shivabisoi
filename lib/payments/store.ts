import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import type { Environment, ProviderPayment } from "./provider";

type DatabaseSession = Pick<typeof db, "query">;
export type BookingState = "held" | "failed" | "cancelled" | "uncertain" | "confirmed" | "review" | "refunded" | "expired";

export interface EventRecord {
  id: string;
  slug: string;
  title: string;
  start_at: Date;
  end_at: Date;
  time_zone: string;
  public_location: string;
  private_address: string | null;
  price_minor: number;
  currency: string;
  capacity: number;
  sales_cutoff: Date;
  published: boolean;
  cancelled: boolean;
  price_version: number;
}

export interface Booking {
  id: string;
  event_id: string;
  name: string;
  email: string;
  amount: number;
  currency: string;
  state: BookingState;
  hold_expires_at: Date;
  request_key: string;
  session_digest: string;
  provider_environment: Environment;
  provider_order_id: string | null;
  provider_order_started_at: Date | null;
  winning_payment_id: string | null;
  reference: string;
  code: string | null;
  paid_at: Date | null;
}

export interface CheckoutInput {
  slug: string;
  name: string;
  email: string;
  priceVersion: string;
  requestKey: string;
}

export class CheckoutError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 409,
    public readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function checkoutInput(value: Record<string, unknown>): CheckoutInput {
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const email = typeof value.email === "string" ? value.email.trim() : "";
  if (!name || [...name].length > 100 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new CheckoutError("invalid_name", "Enter a name (up to 100 characters).", 422);
  }
  if (email.length > 254 || /[\u0000-\u001f\u007f]/.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new CheckoutError("invalid_email", "Enter an email address for your confirmation.", 422);
  }
  const { slug, priceVersion, requestKey } = value;
  if (!isSlug(slug) || typeof priceVersion !== "string" || !/^\d{1,15}$/.test(priceVersion) ||
      typeof requestKey !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(requestKey)) {
    throw new CheckoutError("invalid_request", "Refresh this page and try again.", 400);
  }
  return { slug, name, email, priceVersion, requestKey };
}

export function isSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= 90 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function eventSaleError(event: EventRecord, now: number) {
  if (event.cancelled) return new CheckoutError("cancelled", "Event cancelled");
  if (new Date(event.end_at).getTime() <= now) return new CheckoutError("past", "This event has ended");
  if (new Date(event.start_at).getTime() <= now || new Date(event.sales_cutoff).getTime() <= now) {
    return new CheckoutError("closed", "Registration closed");
  }
}

export const ACTIVE_STATES = "('held', 'uncertain', 'failed', 'cancelled')";

async function inventory(session: DatabaseSession, eventId: string, exclude?: string) {
  const { rows: [counts] } = await session.query<{ confirmed: number; held: number }>(
    `SELECT COUNT(*) FILTER (WHERE state = 'confirmed')::int AS confirmed,
            COUNT(*) FILTER (WHERE state IN ${ACTIVE_STATES} AND hold_expires_at > NOW())::int AS held
       FROM bookings WHERE event_id = $1 AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [eventId, exclude ?? null],
  );
  return counts;
}

async function rateLimit(session: DatabaseSession, sessionDigest: string, address?: string) {
  const buckets = [
    { key: `session:${sessionDigest}`, limit: 8 },
    ...(address ? [{ key: `network:${digest(address)}`, limit: 30 }] : []),
    { key: "site", limit: 180 },
  ];
  for (const bucket of buckets) {
    const { rows: [window] } = await session.query<{ attempts: number }>(
      `INSERT INTO checkout_limits (bucket, minute) VALUES ($1, date_trunc('minute', NOW()))
       ON CONFLICT (bucket, minute) DO UPDATE SET attempts = checkout_limits.attempts + 1
       RETURNING attempts`,
      [bucket.key],
    );
    if (window.attempts > bucket.limit) {
      throw new CheckoutError("rate_limited", "Too many attempts. Try again in a minute.", 429);
    }
  }
}

export async function currentBooking(sessionDigest: string, slug: string) {
  const { rows: [record] } = await db.query<{ booking: Booking; event: EventRecord; email_status: string | null }>(
    `SELECT row_to_json(b) AS booking, row_to_json(e) AS event, c.status AS email_status
       FROM events e JOIN bookings b ON b.event_id = e.id
       LEFT JOIN confirmation_jobs c ON c.booking_id = b.id
       WHERE e.slug = $1 AND b.session_digest = $2
       ORDER BY CASE WHEN b.state IN ('confirmed', 'review', 'refunded') THEN 0 ELSE 1 END,
                b.created_at DESC, b.id DESC LIMIT 1`,
    [slug, sessionDigest],
  );
  return record;
}

export async function ownedOrder(sessionDigest: string, slug: string, orderId: string) {
  const { rows: [booking] } = await db.query<Booking>(
    `SELECT b.* FROM bookings b JOIN events e ON e.id = b.event_id
       WHERE b.session_digest = $1 AND e.slug = $2 AND b.provider_order_id = $3`,
    [sessionDigest, slug, orderId],
  );
  if (!booking) throw new CheckoutError("not_found", "Booking not found.", 404);
  return booking;
}

export async function orderBooking(orderId: string) {
  const { rows: [booking] } = await db.query<Booking>(
    "SELECT * FROM bookings WHERE provider_order_id = $1",
    [orderId],
  );
  return booking;
}

export async function bookingById(id: string) {
  const { rows: [booking] } = await db.query<Booking>("SELECT * FROM bookings WHERE id = $1", [id]);
  return booking;
}

export async function addAlert(
  session: DatabaseSession, bookingId: string, kind: string, paymentId = "",
) {
  await session.query(
    `INSERT INTO operator_alerts (booking_id, kind, provider_payment_id)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [bookingId, kind, paymentId],
  );
}

async function bindRequest(session: DatabaseSession, requestKey: string, bookingId: string) {
  const { rowCount } = await session.query(
    `INSERT INTO checkout_requests (request_key, booking_id) VALUES ($1,$2)
     ON CONFLICT (request_key) DO UPDATE SET booking_id = EXCLUDED.booking_id
     WHERE checkout_requests.booking_id = EXCLUDED.booking_id RETURNING booking_id`,
    [requestKey, bookingId],
  );
  if (!rowCount) throw new CheckoutError("invalid_request", "Refresh this page and try again.", 400);
}

export async function reserve(
  input: CheckoutInput, sessionDigest: string, environment: Environment, address?: string,
) {
  return db.transaction(async (session) => {
    const { rows: [event] } = await session.query<EventRecord>(
      "SELECT * FROM events WHERE slug = $1 AND published FOR UPDATE",
      [input.slug],
    );
    if (!event) throw new CheckoutError("not_found", "Event not found", 404);

    const { rows: [replay] } = await session.query<Booking>(
      "SELECT b.* FROM checkout_requests r JOIN bookings b ON b.id = r.booking_id WHERE r.request_key = $1",
      [input.requestKey],
    );
    if (replay && (replay.session_digest !== sessionDigest || replay.event_id !== event.id)) {
      throw new CheckoutError("invalid_request", "Refresh this page and try again.", 400);
    }
    const { rows: [latest] } = await session.query<Booking>(
      `SELECT * FROM bookings WHERE event_id = $1 AND session_digest = $2
         ORDER BY CASE WHEN state IN ('confirmed', 'review', 'refunded') THEN 0 ELSE 1 END,
                  created_at DESC, id DESC LIMIT 1`,
      [event.id, sessionDigest],
    );
    if (latest && ["confirmed", "review", "refunded"].includes(latest.state)) {
      throw new CheckoutError("existing_booking", "There is already a booking for this event in this browser.");
    }
    if (latest?.state === "uncertain") {
      throw new CheckoutError("uncertain", "We're checking your payment. Please don't pay again.");
    }
    if (String(event.price_version) !== input.priceVersion) {
      throw new CheckoutError("price_changed", "The price has changed. Check the new total before paying.", 409, {
        priceVersion: String(event.price_version), amount: event.price_minor, currency: event.currency,
      });
    }
    const now = Date.now();
    const unavailable = eventSaleError(event, now);
    if (unavailable) throw unavailable;

    const previous = replay ?? latest;
    const matches = previous && previous.amount === event.price_minor &&
      previous.currency === event.currency && previous.email === input.email && previous.name === input.name;
    if (previous && previous.provider_environment !== environment) {
      throw new CheckoutError("existing_booking", "This booking must be checked by the host.");
    }
    if (previous && !matches && (replay || previous.state === "held")) {
      if (previous.amount !== event.price_minor || previous.currency !== event.currency) {
        throw new CheckoutError("booking_in_progress", "A checkout at the previous price is still open. Let its hold expire before starting a new payment.");
      }
      throw new CheckoutError("booking_in_progress", "Resume the existing booking with the original details.");
    }
    if (previous && matches && new Date(previous.hold_expires_at).getTime() > now) {
      await bindRequest(session, input.requestKey, previous.id);
      return { booking: previous, event };
    }

    const count = await inventory(session, event.id, previous?.id);
    if (count.confirmed >= event.capacity) throw new CheckoutError("sold_out", "Sold out");
    if (count.confirmed + count.held >= event.capacity) {
      throw new CheckoutError("temporarily_held", "All places are being booked. Check again shortly.");
    }
    if (previous && matches) {
      // Do not revive a superseded checkout after another tab has opened a more recent one.
      if (latest && latest.id !== previous.id) {
        throw new CheckoutError("booking_in_progress", "Resume the most recent checkout in this browser.");
      }
      // Reacquire the place, but never create a second provider order for this booking.
      const { rows: [booking] } = await session.query<Booking>(
        `UPDATE bookings SET state = 'held', hold_expires_at = NOW() + INTERVAL '10 minutes',
           updated_at = NOW() WHERE id = $1 RETURNING *`,
        [previous.id],
      );
      await bindRequest(session, input.requestKey, booking.id);
      return { booking, event };
    }

    await rateLimit(session, sessionDigest, address);
    if (previous) {
      await session.query(
        "UPDATE bookings SET state = 'expired', hold_expires_at = NOW(), updated_at = NOW() WHERE id = $1",
        [previous.id],
      );
    }
    const { rows: [booking] } = await session.query<Booking>(
      `INSERT INTO bookings (
          id, event_id, name, email, amount, currency, state, hold_expires_at,
          request_key, session_digest, provider_environment, reference
        ) VALUES ($1,$2,$3,$4,$5,$6,'held',NOW()+INTERVAL '10 minutes',$7,$8,$9,$10)
        ON CONFLICT (request_key) DO NOTHING RETURNING *`,
      [
        randomUUID(), event.id, input.name, input.email, event.price_minor, event.currency,
        input.requestKey, sessionDigest, environment, `B-${randomBytes(8).toString("hex").toUpperCase()}`,
      ],
    );
    if (!booking) throw new CheckoutError("invalid_request", "Refresh this page and try again.", 400);
    await bindRequest(session, input.requestKey, booking.id);
    return { booking, event };
  });
}

const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function bookingCode() {
  const characters = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]);
  return `${characters.slice(0, 4).join("")}-${characters.slice(4).join("")}`;
}

export async function applyPayment(
  booking: Booking, environment: Environment, payment: ProviderPayment, notification?: { id: string; kind: string },
) {
  if (!payment.id || !Number.isInteger(payment.amount) || payment.amount <= 0 ||
      !Number.isInteger(payment.amount_refunded) || payment.amount_refunded < 0 ||
      payment.amount_refunded > payment.amount ||
      !["created", "authorized", "captured", "failed", "refunded"].includes(payment.status)) {
    throw new CheckoutError("verification_failed", "Could not verify this payment.", 400);
  }
  return db.transaction(async (session) => {
    const { rows: [event] } = await session.query<EventRecord>(
      "SELECT * FROM events WHERE id = $1 FOR UPDATE", [booking.event_id],
    );
    const { rows: [current] } = await session.query<Booking>(
      "SELECT * FROM bookings WHERE id = $1 FOR UPDATE", [booking.id],
    );
    if (current.provider_environment !== environment || current.provider_order_id !== payment.order_id) {
      throw new CheckoutError("verification_failed", "Could not verify this payment.", 400);
    }
    if (notification) {
      const { rowCount } = await session.query(
        `INSERT INTO provider_events (id, kind, state) VALUES ($1,$2,'processed')
         ON CONFLICT DO NOTHING`,
        [notification.id, notification.kind],
      );
      if (!rowCount) return;
    }
    if (notification?.kind === "refund.failed") {
      await addAlert(session, current.id, "refund_failed", payment.id);
    }
    if (current.amount !== payment.amount || current.currency !== payment.currency ||
        (payment.status === "captured" && payment.captured !== true)) {
      await addAlert(session, current.id, "payment_mismatch", payment.id);
      if (payment.status === "captured" && !["confirmed", "review", "refunded"].includes(current.state)) {
        await session.query("UPDATE bookings SET state = 'uncertain', updated_at = NOW() WHERE id = $1", [current.id]);
      }
      return;
    }

    const refunded = payment.amount_refunded === payment.amount;
    if (payment.status === "refunded" && !refunded) {
      await addAlert(session, current.id, "refund_mismatch", payment.id);
      return;
    }
    const status = refunded ? "refunded" : payment.status;
    const { rows: [attempt] } = await session.query<{ status: ProviderPayment["status"]; refunded_amount: number }>(
      `INSERT INTO payment_attempts (
           provider_payment_id, booking_id, amount, currency, status, refunded_amount, provider_created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (provider_payment_id) DO UPDATE SET
           status = CASE
             WHEN payment_attempts.status = 'refunded' THEN 'refunded'
             WHEN EXCLUDED.status IN ('captured','refunded') THEN EXCLUDED.status
             WHEN payment_attempts.status IN ('captured','failed') THEN payment_attempts.status
             WHEN EXCLUDED.status = 'created' THEN payment_attempts.status
             ELSE EXCLUDED.status END,
           refunded_amount = GREATEST(payment_attempts.refunded_amount, EXCLUDED.refunded_amount),
           verified_at = NOW()
         WHERE payment_attempts.booking_id = EXCLUDED.booking_id
         RETURNING status, refunded_amount`,
      [
        payment.id, current.id, payment.amount, payment.currency, status, payment.amount_refunded,
        payment.created_at ? new Date(payment.created_at * 1000) : null,
      ],
    );
    if (!attempt) {
      await addAlert(session, current.id, "payment_claimed_elsewhere", payment.id);
      return;
    }

    if (attempt.status === "refunded") {
      if (!current.winning_payment_id || current.winning_payment_id === payment.id) {
        await session.query(
          "UPDATE bookings SET state = 'refunded', updated_at = NOW() WHERE id = $1",
          [current.id],
        );
        await session.query("UPDATE confirmation_jobs SET status = 'cancelled' WHERE booking_id = $1 AND status <> 'sent'", [current.id]);
      }
      return;
    }
    if (attempt.refunded_amount > 0) await addAlert(session, current.id, "partial_refund", payment.id);

    if (attempt.status === "captured" && payment.status === "captured") {
      if (current.winning_payment_id === payment.id) return;
      if (current.winning_payment_id || current.state === "refunded" || current.state === "review") {
        await addAlert(session, current.id, "additional_capture", payment.id);
        return;
      }
      const { rows: [otherPaid] } = await session.query<{ id: string }>(
        `SELECT id FROM bookings WHERE event_id = $1 AND session_digest = $2
           AND state = 'confirmed' AND id <> $3 LIMIT 1`,
        [event.id, current.session_digest, current.id],
      );
      const now = Date.now();
      const count = await inventory(session, event.id, current.id);
      const holdExpired = new Date(current.hold_expires_at).getTime() <= now;
      const cutoffPassed = new Date(event.sales_cutoff).getTime() <= now;
      if (otherPaid || !event.published || event.cancelled || new Date(event.start_at).getTime() <= now ||
          (holdExpired && cutoffPassed) ||
          count.confirmed + count.held >= event.capacity) {
        await session.query(
          "UPDATE bookings SET state = 'review', winning_payment_id = $2, paid_at = NOW(), updated_at = NOW() WHERE id = $1",
          [current.id, payment.id],
        );
        await addAlert(session, current.id, "capture_without_place", payment.id);
        return;
      }
      await session.query(
        `UPDATE bookings SET state = 'confirmed', winning_payment_id = $2, code = $3,
           paid_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [current.id, payment.id, bookingCode()],
      );
      await session.query("INSERT INTO confirmation_jobs (booking_id) VALUES ($1) ON CONFLICT DO NOTHING", [current.id]);
      return;
    }

    if (["confirmed", "refunded", "review"].includes(current.state)) return;
    const { rows: [pending] } = await session.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM payment_attempts WHERE booking_id = $1
         AND status IN ('created','authorized','captured'))`,
      [current.id],
    );
    const state = pending.exists ? "uncertain" : "failed";
    await session.query("UPDATE bookings SET state = $2, updated_at = NOW() WHERE id = $1", [current.id, state]);
  });
}
