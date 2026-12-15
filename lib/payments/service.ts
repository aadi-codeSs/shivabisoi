import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import {
  createOrder, fetchOrder, fetchOrderPayments, fetchPayment, findOrder,
  paymentEnvironment, ProviderError, verifySignature, type Environment, type ProviderPayment,
} from "./provider";
import {
  addAlert, applyPayment, bookingById, CheckoutError, currentBooking, orderBooking, ownedOrder, reserve,
  type Booking, type CheckoutInput,
} from "./store";
import { deliverConfirmations, deliverAlerts } from "./delivery";

const CHECKING = "We're checking your payment. Please don't pay again.";
const TERMINAL = ["confirmed", "review", "refunded"];

async function attachOrder(
  booking: Booking, order: { id: string; amount: number; currency: string; receipt: string },
) {
  if (order.receipt !== booking.id || order.amount !== booking.amount || order.currency !== booking.currency ||
      !order.id.startsWith("order_")) {
    await addAlert(db, booking.id, "order_mismatch");
    throw new Error("Payment provider order does not match its booking");
  }
  const { rows: [linked] } = await db.query<Booking>(
    `UPDATE bookings SET provider_order_id = $2, updated_at = NOW()
       WHERE id = $1 AND (provider_order_id IS NULL OR provider_order_id = $2)
       RETURNING *`,
    [booking.id, order.id],
  );
  if (!linked) {
    await addAlert(db, booking.id, "multiple_provider_orders");
    throw new Error("A different provider order is already linked");
  }
  return linked;
}

async function markChecking(booking: Booking) {
  await db.query(
    `UPDATE bookings SET state = 'uncertain', updated_at = NOW()
       WHERE id = $1 AND state IN ('held','failed','cancelled','expired')`,
    [booking.id],
  );
}

async function createBookingOrder(booking: Booking, environment: Environment) {
  if (booking.provider_order_id) return booking;
  if (environment === "simulator") {
    return attachOrder(booking, {
      id: `order_sim_${booking.id.replace(/-/g, "")}`,
      amount: booking.amount,
      currency: booking.currency,
      receipt: booking.id,
    });
  }
  const { rowCount } = await db.query(
    `UPDATE bookings SET provider_order_started_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND provider_order_started_at IS NULL AND provider_order_id IS NULL`,
    [booking.id],
  );
  if (!rowCount) {
    const latest = await bookingById(booking.id);
    if (latest?.provider_order_id) return latest;
    throw new CheckoutError("uncertain", CHECKING);
  }
  try {
    const order = await createOrder(booking.id, booking.amount, booking.currency);
    return await attachOrder(booking, order);
  } catch (error) {
    if (error instanceof ProviderError && [400, 401, 403, 422].includes(error.status)) {
      // A definitive request/configuration error did not create an order.
      await db.query(
        `UPDATE bookings SET provider_order_started_at = NULL, state = 'failed',
           hold_expires_at = NOW(), updated_at = NOW()
           WHERE id = $1 AND provider_order_id IS NULL`,
        [booking.id],
      );
      throw new CheckoutError("try_later", "Payment could not be opened. Please try again.", 503);
    }
    await markChecking(booking);
    throw new CheckoutError("uncertain", CHECKING, 503);
  }
}

export async function startCheckout(input: CheckoutInput, sessionDigest: string, address?: string) {
  const environment = paymentEnvironment();
  const prior = await currentBooking(sessionDigest, input.slug);
  if (prior && ["held", "failed", "cancelled", "expired", "uncertain"].includes(prior.booking.state)) {
    // A resume checks server-side before the same order, or a replacement, can be opened.
    await reconcileOne(prior.booking).catch(() => markChecking(prior.booking));
  }
  const { event, booking } = await reserve(input, sessionDigest, environment, address);
  const order = await createBookingOrder(booking, environment);
  const latest = await bookingById(order.id);
  if (latest && TERMINAL.includes(latest.state)) {
    throw new CheckoutError("existing_booking", "There is already a booking for this event in this browser.");
  }
  if (latest?.state === "uncertain") throw new CheckoutError("uncertain", CHECKING);
  return {
    orderId: order.provider_order_id,
    bookingReference: order.reference,
    amount: order.amount,
    currency: order.currency,
    keyId: environment === "simulator" ? "" : process.env.RAZORPAY_KEY_ID,
    mode: environment === "simulator" ? "simulator" : "razorpay",
    name: order.name,
    email: order.email,
    title: event.title,
  };
}

export async function getCurrent(sessionDigest: string, slug: string, probe = true) {
  let record = await currentBooking(sessionDigest, slug);
  if (!record) return { state: "none" as const };

  const { booking: current } = record;
  if (probe && !TERMINAL.includes(current.state)) {
    const { rowCount } = await db.query(
      `UPDATE bookings SET next_check_at = NOW() + INTERVAL '8 seconds'
         WHERE id = $1 AND next_check_at <= NOW()`,
      [current.id],
    );
    if (rowCount) {
      await reconcileOne(current).catch(() => markChecking(current));
      record = await currentBooking(sessionDigest, slug) ?? record;
    }
  }
  const { booking, event, email_status } = record;
  const base = { state: booking.state, reference: booking.reference };
  if (booking.state === "confirmed") {
    return {
      ...base,
      confirmation: {
        name: booking.name,
        title: event.title,
        venue: event.private_address ? `${event.public_location} · ${event.private_address}` : event.public_location,
        date: new Date(event.start_at).toISOString(),
        endDate: new Date(event.end_at).toISOString(),
        timeZone: event.time_zone,
        amount: booking.amount,
        currency: booking.currency,
        code: booking.code,
        emailStatus: email_status,
      },
    };
  }
  if (["held", "failed", "cancelled", "expired"].includes(booking.state)) {
    return { ...base, guest: { name: booking.name, email: booking.email } };
  }
  return base;
}

async function recordPayments(booking: Booking, environment: Environment, payments: ProviderPayment[]) {
  const ordered = payments.sort((left, right) => (left.created_at ?? 0) - (right.created_at ?? 0));
  for (const payment of ordered) {
    await applyPayment(booking, environment, payment);
  }
}

async function reconcileOne(booking: Booking) {
  const environment = paymentEnvironment();
  if (booking.provider_environment !== environment) return;
  if (environment === "simulator") {
    const { rows: [pending] } = await db.query<{ provider_payment_id: string }>(
      `SELECT provider_payment_id FROM payment_attempts WHERE booking_id = $1 AND status = 'authorized'
         AND provider_payment_id LIKE 'sim_browser_%' AND verified_at <= NOW() - INTERVAL '25 seconds'
         LIMIT 1`,
      [booking.id],
    );
    if (pending) {
      await applyPayment(booking, environment, simulatedPayment(booking, "captured", pending.provider_payment_id));
      await deliverConfirmations(booking.id);
      return;
    }
  } else if (booking.provider_order_id) {
    await recordPayments(booking, environment, await fetchOrderPayments(booking.provider_order_id));
  } else if (booking.provider_order_started_at) {
    // No second create can follow an ambiguous response. Link by receipt, or alert for manual recovery.
    const matched = await findOrder(booking.id);
    if (matched) {
      const linked = await attachOrder(booking, matched);
      await recordPayments(linked, environment, await fetchOrderPayments(matched.id));
    } else {
      if (Date.now() - new Date(booking.provider_order_started_at).getTime() > 10 * 60_000) {
        await addAlert(db, booking.id, "unresolved_order_creation");
      }
      return;
    }
  }

  // A failed or dismissed checkout can reuse its reserved place until the hold deadline.
  // An old provider order is still reconciled after that deadline for any late capture.
  await db.query(
    `UPDATE bookings b SET state =
          CASE WHEN b.hold_expires_at <= NOW() THEN 'expired'
               WHEN b.state = 'uncertain' THEN 'held' ELSE b.state END, updated_at = NOW()
       WHERE b.id = $1 AND b.state IN ('held','failed','cancelled','uncertain')
         AND NOT EXISTS (SELECT 1 FROM payment_attempts p WHERE p.booking_id = b.id
                           AND p.status IN ('created','authorized','captured'))
         AND NOT EXISTS (SELECT 1 FROM operator_alerts a WHERE a.booking_id = b.id AND a.kind = 'payment_mismatch')`,
    [booking.id],
  );
}

export async function verifyCheckout(
  sessionDigest: string, slug: string, orderId: string, paymentId: string, signature: string,
) {
  const booking = await ownedOrder(sessionDigest, slug, orderId);
  const environment = paymentEnvironment();
  if (environment === "simulator" || booking.provider_environment !== environment ||
      !verifySignature(`${booking.provider_order_id}|${paymentId}`, signature, process.env.RAZORPAY_KEY_SECRET)) {
    throw new CheckoutError("verification_failed", "Could not verify this payment.", 400);
  }
  // The signature proves the attempt exists, not that it was captured. Keep
  // its ID pending across refreshes if the payment API times out or lags.
  await applyPayment(booking, environment, {
    id: paymentId, order_id: orderId, amount: booking.amount, currency: booking.currency,
    status: "created", captured: false, amount_refunded: 0,
  });
  let payment: ProviderPayment;
  try {
    payment = await fetchPayment(paymentId);
    if (payment.id !== paymentId || payment.order_id !== booking.provider_order_id) {
      await addAlert(db, booking.id, "payment_mismatch", paymentId);
      await markChecking(booking);
      return getCurrent(sessionDigest, slug, false);
    }
  } catch {
    await markChecking(booking);
    return getCurrent(sessionDigest, slug, false);
  }
  await applyPayment(booking, environment, payment);
  await deliverConfirmations(booking.id);
  return getCurrent(sessionDigest, slug, false);
}

export async function recordDismissal(
  sessionDigest: string, slug: string, orderId: string, action: "dismiss" | "fail",
) {
  const booking = await ownedOrder(sessionDigest, slug, orderId);
  try {
    await reconcileOne(booking);
    await db.query(
      `UPDATE bookings SET state = $2, updated_at = NOW()
         WHERE id = $1 AND state IN ('held','failed','cancelled')`,
      [booking.id, action === "dismiss" ? "cancelled" : "failed"],
    );
  } catch {
    await markChecking(booking);
  }
  await deliverConfirmations(booking.id);
  return getCurrent(sessionDigest, slug, false);
}

function simulatedPayment(
  booking: Booking, status: ProviderPayment["status"], id = `sim_browser_${booking.id}`,
): ProviderPayment {
  if (!booking.provider_order_id) throw new Error("Missing simulation order");
  return {
    id, status, order_id: booking.provider_order_id, amount: booking.amount,
    currency: booking.currency, amount_refunded: status === "refunded" ? booking.amount : 0,
    captured: status === "captured", created_at: Math.floor(Date.now() / 1000),
  };
}

export function requireSimulator() {
  if (process.env.NODE_ENV === "production" || paymentEnvironment() !== "simulator") {
    throw new CheckoutError("not_found", "Not found.", 404);
  }
}

export async function simulateBrowser(
  sessionDigest: string, slug: string, orderId: string, outcome: "capture" | "fail" | "delay" | "dismiss",
) {
  requireSimulator();
  if (outcome === "dismiss") return recordDismissal(sessionDigest, slug, orderId, "dismiss");
  const booking = await ownedOrder(sessionDigest, slug, orderId);
  if (!TERMINAL.includes(booking.state)) {
    const status = outcome === "delay" ? "authorized" : outcome === "fail" ? "failed" : "captured";
    const payment = simulatedPayment(booking, status, status === "failed" ? `sim_fail_${randomUUID()}` : undefined);
    await applyPayment(booking, "simulator", payment);
  }
  await deliverConfirmations(booking.id);
  return getCurrent(sessionDigest, slug, false);
}

export async function simulateEvent(payment: ProviderPayment, eventId: string) {
  requireSimulator();
  const booking = await orderBooking(payment.order_id);
  if (!booking) throw new CheckoutError("not_found", "Order not found.", 404);
  await applyPayment(booking, "simulator", payment, { id: `sim:${eventId}`, kind: payment.status });
  await deliverConfirmations(booking.id);
}

const WEBHOOK_TYPES = new Set([
  "payment.authorized", "payment.captured", "payment.failed", "order.paid", "payment.refunded",
  "refund.created", "refund.processed", "refund.failed",
]);

function nestedRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function processWebhook(eventId: string, payload: Record<string, unknown>) {
  const environment = paymentEnvironment();
  if (environment === "simulator") throw new CheckoutError("not_found", "Not found.", 404);
  if (process.env.RAZORPAY_ACCOUNT_ID && payload.account_id !== process.env.RAZORPAY_ACCOUNT_ID) {
    throw new CheckoutError("verification_failed", "Webhook account does not match.", 400);
  }
  const kind = typeof payload.event === "string" ? payload.event : "";
  const { rowCount } = await db.query("SELECT id FROM provider_events WHERE id = $1", [eventId]);
  if (rowCount) return;

  if (WEBHOOK_TYPES.has(kind)) {
    const data = nestedRecord(payload.payload);
    const refund = nestedRecord(nestedRecord(data.refund).entity);
    const paymentData = nestedRecord(nestedRecord(data.payment).entity);
    const orderData = nestedRecord(nestedRecord(data.order).entity);
    const paymentId = paymentData.id ?? refund.payment_id;
    let payments: ProviderPayment[];
    if (typeof paymentId === "string") {
      const fetched = await fetchPayment(paymentId);
      if (fetched.id !== paymentId ||
          (paymentData.order_id && fetched.order_id !== paymentData.order_id) ||
          (orderData.id && fetched.order_id !== orderData.id)) {
        throw new CheckoutError("verification_failed", "Webhook payment does not match.", 400);
      }
      payments = [fetched];
    } else if (typeof orderData.id === "string") {
      payments = await fetchOrderPayments(orderData.id);
      if (payments.some(payment => payment.order_id !== orderData.id)) {
        throw new CheckoutError("verification_failed", "Webhook order does not match.", 400);
      }
    } else {
      throw new CheckoutError("invalid_request", "Webhook payment is missing.", 400);
    }
    if (payments.length > 0) {
      const orderId = payments[0].order_id;
      let booking = await orderBooking(orderId);
      if (!booking && typeof orderId === "string") {
        const order = await fetchOrder(orderId);
        if (order.id === orderId && /^[a-f\d-]{36}$/i.test(order.receipt)) {
          const pending = await bookingById(order.receipt);
          if (pending?.provider_environment === environment && pending.provider_order_started_at) {
            booking = await attachOrder(pending, order);
          }
        }
      }
      if (booking) {
        // Each payment has an independent transaction; the event is complete only after all succeed.
        if (payments.length === 1) {
          await applyPayment(booking, environment, payments[0], { id: eventId, kind });
        } else {
          await recordPayments(booking, environment, payments);
          await db.query(
            "INSERT INTO provider_events (id, kind, state) VALUES ($1,$2,'processed') ON CONFLICT DO NOTHING",
            [eventId, kind],
          );
        }
        await deliverConfirmations(booking.id);
        return;
      }
    }
  }
  await db.query(
    "INSERT INTO provider_events (id, kind, state) VALUES ($1,$2,'ignored') ON CONFLICT DO NOTHING",
    [eventId, kind.slice(0, 100)],
  );
}

export async function maintenance() {
  const environment = paymentEnvironment();
  await db.query("DELETE FROM checkout_limits WHERE minute < NOW() - INTERVAL '1 day'");
  await db.query(
    `INSERT INTO operator_alerts (booking_id, kind)
       SELECT b.id, 'event_cancelled' FROM bookings b JOIN events e ON e.id = b.event_id
       WHERE e.cancelled AND b.state IN ('confirmed','review') ON CONFLICT DO NOTHING`,
  );
  const { rows } = await db.query<Booking>(
    `UPDATE bookings SET next_check_at = NOW() + INTERVAL '1 minute' WHERE id IN (
       SELECT b.id FROM bookings b JOIN events e ON e.id = b.event_id
       WHERE b.provider_environment = $1 AND b.next_check_at <= NOW()
         AND (e.end_at > NOW() - INTERVAL '180 days' OR b.state IN ('held','uncertain'))
       ORDER BY b.next_check_at, b.id LIMIT 15 FOR UPDATE OF b SKIP LOCKED
     ) RETURNING *`,
    [environment],
  );
  await Promise.all(rows.map(async (booking) => {
    try {
      await reconcileOne(booking);
      await db.query(
        `UPDATE bookings SET next_check_at =
           CASE
             WHEN state IN ('confirmed','refunded','review') THEN NOW() + INTERVAL '8 hours'
             WHEN hold_expires_at < NOW() - INTERVAL '1 day' THEN NOW() + INTERVAL '4 hours'
             WHEN hold_expires_at <= NOW() THEN NOW() + INTERVAL '10 minutes'
             ELSE NOW() + INTERVAL '1 minute'
           END
           WHERE id = $1`,
        [booking.id],
      );
    } catch {
      await markChecking(booking);
    }
  }));
  const [confirmations, alerts] = await Promise.all([deliverConfirmations(), deliverAlerts()]);
  return { bookingsChecked: rows.length, confirmations, alerts };
}
