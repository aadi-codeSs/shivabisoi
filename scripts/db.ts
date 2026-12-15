import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadEnvConfig } from "@next/env";
import { closeDatabase, query } from "../lib/db";
import { eventSlugPattern, parseSiteContent } from "../lib/content";
import { importEvents, parseEvents } from "./events";
import { migrateDatabase } from "./migrate";

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

async function loadEvents(file: string) {
  const source = await readFile(path.resolve(file), "utf8");
  let input: unknown;
  try {
    input = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Event file is not valid JSON.");
  }
  const siteFile = path.resolve(file) === path.resolve("site-content.json");
  return parseEvents(siteFile ? parseSiteContent(input).events : input);
}

function csv(fields: (string | number | null)[]) {
  return fields.map((value) => {
    const text = String(value ?? "");
    const safe = /^[\t\r\n]|^\s*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(",");
}

async function exportDoorList(slug: string, output?: string) {
  const { rows: [event] } = await query<{ id: string }>("SELECT id FROM events WHERE slug = $1", [slug]);
  if (!event) throw new Error("No event has that slug.");

  const { rows } = await query<{
    name: string;
    email: string;
    code: string;
    paid_at: Date | string;
    amount: number;
    currency: string;
  }>(`
    SELECT name, email, code, paid_at, amount, currency
    FROM bookings
    WHERE event_id = $1 AND state = 'confirmed' AND code IS NOT NULL AND paid_at IS NOT NULL
    ORDER BY paid_at, id
  `, [event.id]);

  const lines = [csv(["name", "email", "code", "paid_at", "amount_minor", "currency", "check_in"])];
  for (const guest of rows) {
    lines.push(csv([
      guest.name, guest.email, guest.code, new Date(guest.paid_at).toISOString(), guest.amount, guest.currency, "",
    ]));
  }

  const result = lines.join("\r\n") + "\r\n";
  if (!output) {
    process.stdout.write(result);
    return;
  }

  await writeFile(path.resolve(output), result, { encoding: "utf8", flag: "wx", mode: 0o600 });
  console.log(`Exported ${rows.length} confirmed booking(s).`);
}

async function showStats(slug?: string) {
  const { rows } = await query<{
    slug: string;
    checkout_started: number;
    confirmed_once: number;
    refunded: number;
    active_confirmed: number;
  }>(`
    SELECT events.slug,
           count(bookings.id)::integer AS checkout_started,
           count(confirmation_jobs.booking_id)::integer AS confirmed_once,
           (count(*) FILTER (WHERE bookings.state = 'refunded' AND confirmation_jobs.booking_id IS NOT NULL))::integer AS refunded,
           (count(*) FILTER (WHERE bookings.state = 'confirmed'))::integer AS active_confirmed
    FROM events LEFT JOIN bookings ON bookings.event_id = events.id
    LEFT JOIN confirmation_jobs ON confirmation_jobs.booking_id = bookings.id
    WHERE ($1::text IS NULL OR events.slug = $1)
    GROUP BY events.slug
    ORDER BY events.slug
  `, [slug ?? null]);

  if (slug && rows.length === 0) throw new Error("No event has that slug.");
  const summary = rows.map((row) => ({
    ...row,
    checkout_completion: row.checkout_started ? row.confirmed_once / row.checkout_started : null,
  }));
  console.log(JSON.stringify(summary, null, 2));
}

async function showAlerts(slug?: string) {
  const { rows } = await query(`
    SELECT events.slug, bookings.reference, operator_alerts.kind, operator_alerts.provider_payment_id,
           operator_alerts.created_at, operator_alerts.notified_at
    FROM operator_alerts
    JOIN bookings ON bookings.id = operator_alerts.booking_id
    JOIN events ON events.id = bookings.event_id
    WHERE ($1::text IS NULL OR events.slug = $1)
    ORDER BY operator_alerts.created_at, operator_alerts.id
  `, [slug ?? null]);
  console.log(JSON.stringify(rows, null, 2));
}

async function main() {
  const [command, value, output, ...extra] = process.argv.slice(2);
  if (extra.length || (output && command !== "export")) throw new Error("Unexpected arguments.");
  const externalDatabase = Boolean(process.env.DATABASE_URL?.trim());
  const production = process.env.NODE_ENV === "production";
  const allowDemo = !production && (!externalDatabase || process.env.ALLOW_DEMO_DB === "1");

  if (command === "migrate" && !value) {
    await migrateDatabase();
    console.log("Database migrations are up to date.");
    return;
  }

  if (command === "seed" && !value) {
    if (!allowDemo) {
      throw new Error("Demo events require a local database or an explicitly allowed non-production test database.");
    }
    const events = await loadEvents("fixtures/demo-events.json");
    await importEvents(events);
    console.log(`Seeded ${events.length} fictional events.`);
    return;
  }

  if ((command === "import" || command === "validate") && value) {
    const events = await loadEvents(value);
    if (!allowDemo && events.some(({ id }) => id.toLowerCase().startsWith("demo-"))) {
      throw new Error("Use approved event IDs on this database. Demo data is restricted to local or explicitly enabled test databases.");
    }
    // A fresh checkout can validate content before its first migration. Never
    // skip database checks for an actual import or a configured Postgres server.
    const localStore = process.env.PGLITE_DATA_DIR || ".local/postgres";
    if (command === "validate" && !externalDatabase && !production && !existsSync(path.join(localStore, "PG_VERSION"))) {
      console.log(`Validated ${events.length} event(s) offline. Run npm run db:migrate to check against the database.`);
      return;
    }
    await importEvents(events, command === "validate");
    console.log(command === "validate" ? `Validated ${events.length} event(s); no changes saved.` : `Imported ${events.length} event(s).`);
    return;
  }

  if (command === "export" || command === "stats" || command === "alerts") {
    if (value && !eventSlugPattern.test(value)) throw new Error("Invalid event slug.");
    if (command === "export" && value) return exportDoorList(value, output);
    if (command === "stats") return showStats(value);
    if (command === "alerts") return showAlerts(value);
  }

  throw new Error("Usage: db.ts migrate | seed | validate <file> | import <file> | export <slug> [output.csv] | stats [slug] | alerts [slug]");
}

main()
  .finally(closeDatabase)
  .catch((error: unknown) => {
    const sqlState = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "";
    if (/^[\dA-Z]{5}$/.test(sqlState)) {
      console.error(`Database rejected the operation (${sqlState}). Verify the database configuration and run the migrations.`);
    } else {
      console.error(error instanceof Error ? error.message : "The operation failed.");
    }
    process.exitCode = 1;
  });
