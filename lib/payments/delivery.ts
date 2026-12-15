import { db } from "@/lib/db";
import { formatMoney } from "@/lib/event-format";
import { confirmationEmail, host, labels } from "@/lib/host";
import { paymentEnvironment } from "./provider";
import { addAlert } from "./store";

interface ConfirmationMail {
  booking_id: string;
  attempts: number;
  name: string;
  email: string;
  code: string;
  amount: number;
  currency: string;
  title: string;
  start_at: Date;
  end_at: Date;
  time_zone: string;
  public_location: string;
  private_address: string | null;
}

interface AlertMail {
  id: string | number;
  reference: string;
  kind: string;
  provider_payment_id: string;
  slug: string;
}

async function sendEmail(to: string, subject: string, text: string, deliveryKey: string) {
  if (paymentEnvironment() === "simulator") {
    return process.env.SIMULATOR_EMAIL_MODE !== "fail";
  }
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.BOOKING_EMAIL_FROM;
  if (!apiKey || !from || !to) return false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": deliveryKey,
      },
      body: JSON.stringify({ from, to: [to], subject, text }),
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function confirmationText(mail: ConfirmationMail) {
  const dates = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "full", timeStyle: "short", timeZone: mail.time_zone,
  });
  const amount = formatMoney(mail.amount, mail.currency);
  const venue = [mail.public_location, mail.private_address].filter(Boolean).join(" · ");
  return [
    confirmationEmail.greeting.replaceAll("{guest}", () => mail.name),
    confirmationEmail.message.replaceAll("{event}", () => mail.title),
    dates.formatRange(new Date(mail.start_at), new Date(mail.end_at)) + ` (${mail.time_zone})`,
    venue,
    confirmationEmail.paid.replaceAll("{amount}", () => amount),
    confirmationEmail.code.replaceAll("{code}", () => mail.code),
    labels.doorInstruction,
    confirmationEmail.support.replaceAll("{email}", () => process.env.BOOKING_SUPPORT_EMAIL || host.supportEmail),
  ].join("\n\n");
}

export async function deliverConfirmations(bookingId?: string) {
  const environment = paymentEnvironment();
  const { rows: exhausted } = await db.query<{ booking_id: string }>(
    `UPDATE confirmation_jobs j SET status = 'exhausted' FROM bookings b
       WHERE j.booking_id = b.id AND b.provider_environment = $1 AND j.status IN ('pending','retry')
         AND j.first_attempt_at < NOW() - INTERVAL '20 hours' RETURNING j.booking_id`,
    [environment],
  );
  for (const { booking_id } of exhausted) await addAlert(db, booking_id, "confirmation_delivery_failed");

  const { rows: jobs } = await db.query<ConfirmationMail>(
    `WITH claimed AS (
       UPDATE confirmation_jobs SET attempts = attempts + 1,
         first_attempt_at = COALESCE(first_attempt_at, NOW()), next_attempt_at = NOW() + INTERVAL '1 minute'
       WHERE booking_id IN (
         SELECT j.booking_id FROM confirmation_jobs j JOIN bookings b ON b.id = j.booking_id
         WHERE j.status IN ('pending','retry') AND j.next_attempt_at <= NOW() AND b.state = 'confirmed'
           AND b.provider_environment = $1 AND ($2::uuid IS NULL OR j.booking_id = $2::uuid)
         ORDER BY j.next_attempt_at, j.booking_id LIMIT 8 FOR UPDATE OF j SKIP LOCKED
       ) RETURNING booking_id, attempts
     )
     SELECT j.*, b.name, b.email, b.code, b.amount, b.currency,
       e.title, e.start_at, e.end_at, e.time_zone, e.public_location, e.private_address
     FROM claimed j JOIN bookings b ON b.id = j.booking_id JOIN events e ON e.id = b.event_id`,
    [environment, bookingId ?? null],
  );

  const results = await Promise.all(jobs.map(async (job) => {
    const supportAddress = process.env.BOOKING_SUPPORT_EMAIL || host.supportEmail;
    const supportConfigured = environment === "simulator" || !supportAddress.endsWith(".example");
    const sent = supportConfigured && await sendEmail(
      job.email, confirmationEmail.subject.replaceAll("{event}", () => job.title),
      confirmationText(job), `confirmation/${job.booking_id}`,
    );
    if (sent) {
      await db.query(
        "UPDATE confirmation_jobs SET status = 'sent', delivered_at = NOW() WHERE booking_id = $1 AND status <> 'cancelled'",
        [job.booking_id],
      );
    } else {
      await db.query(
        `UPDATE confirmation_jobs SET status = 'retry', next_attempt_at = NOW() + $2 * INTERVAL '1 minute'
           WHERE booking_id = $1 AND status IN ('pending','retry')`,
        [job.booking_id, Math.min(60, 2 ** job.attempts)],
      );
    }
    return sent;
  }));
  return results.filter(Boolean).length;
}

export async function deliverAlerts() {
  const environment = paymentEnvironment();
  const { rows: alerts } = await db.query<AlertMail>(
    `WITH claimed AS (
       UPDATE operator_alerts SET next_attempt_at = NOW() + INTERVAL '5 minutes',
         first_attempt_at = COALESCE(first_attempt_at, NOW())
       WHERE id IN (
         SELECT a.id FROM operator_alerts a JOIN bookings b ON b.id = a.booking_id
         WHERE a.notified_at IS NULL AND a.next_attempt_at <= NOW() AND b.provider_environment = $1
           AND (a.first_attempt_at IS NULL OR a.first_attempt_at > NOW() - INTERVAL '20 hours')
         ORDER BY a.next_attempt_at, a.id LIMIT 8 FOR UPDATE OF a SKIP LOCKED
       ) RETURNING *
     )
     SELECT a.id, a.kind, a.provider_payment_id, b.reference, e.slug
       FROM claimed a JOIN bookings b ON b.id = a.booking_id JOIN events e ON e.id = b.event_id`,
    [environment],
  );
  const results = await Promise.all(alerts.map(async (alert) => {
    const sent = await sendEmail(
      process.env.OPERATOR_EMAIL ?? "",
      `Booking review: ${alert.reference}`,
      [
        `Event: ${alert.slug}`,
        `Booking reference: ${alert.reference}`,
        `Reason: ${alert.kind}`,
        `Provider payment: ${alert.provider_payment_id || "not assigned"}`,
        "Review the private payment records and payment provider dashboard.",
      ].join("\n"),
      `operator-alert/${alert.id}`,
    );
    if (sent) {
      await db.query("UPDATE operator_alerts SET notified_at = NOW() WHERE id = $1", [alert.id]);
    }
    return sent;
  }));
  return results.filter(Boolean).length;
}
