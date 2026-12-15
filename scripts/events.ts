import { lockImports, transaction } from "../lib/db";
import { eventSlugPattern } from "../lib/content";

interface EventInput {
  id: string;
  slug: string;
  title: string;
  description: string;
  image: string | null;
  imageAlt: string | null;
  startAt: string;
  endAt: string;
  timeZone: string;
  publicLocation: string;
  privateAddress: string | null;
  priceMinor: number;
  currency: string;
  capacity: number;
  salesCutoff: string;
  published: boolean;
  cancelled: boolean;
  details: string | null;
}

const reservedSlugs = new Set([
  "about", "admin", "api", "assets", "book", "booking", "bookings", "checkout",
  "contact", "events", "favicon", "health", "images", "login", "not-found",
  "payments", "privacy", "robots", "sitemap", "static", "terms", "webhooks", "www",
]);

const currencies = new Set(Intl.supportedValuesOf("currency"));
const maxPgInteger = 2_147_483_647;

function isValidTimeZone(value: string) {
  if (value.startsWith("+") || value.startsWith("-")) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function parseEvent(value: unknown, index: number): EventInput {
  function invalid(field: string, reason: string): never {
    throw new Error(`Event ${index + 1}: ${field} ${reason}.`);
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid("record", "must be an object");
  }
  const event = value as Record<string, unknown>;

  function optionalText(field: string, maxLength: number): string | null {
    const entry = event[field];
    if (entry == null || entry === "") return null;
    if (typeof entry !== "string" || entry.includes("\0") || entry.trim().length > maxLength) {
      return invalid(field, `must be text of up to ${maxLength} characters`);
    }
    return entry.trim() || null;
  }

  function requiredText(field: string, maxLength: number): string {
    return optionalText(field, maxLength) ?? invalid(field, "is required");
  }

  function timestamp(field: string) {
    const text = requiredText(field, 45);
    const iso = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(text);
    if (!iso) return invalid(field, "must be an ISO 8601 timestamp with an explicit UTC offset");

    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    const time = Date.parse(text);
    if (year < 1 || month !== date.getUTCMonth() + 1 || day !== date.getUTCDate() || !Number.isFinite(time)) {
      return invalid(field, "must be a real date and time");
    }
    return new Date(time).toISOString();
  }

  function positiveInteger(field: string): number {
    const entry = event[field];
    if (typeof entry !== "number" || !Number.isInteger(entry) || entry < 1 || entry > maxPgInteger) {
      return invalid(field, "must be a positive 32-bit integer");
    }
    return entry;
  }

  function flag(field: string): boolean {
    const entry = event[field];
    return typeof entry === "boolean" ? entry : invalid(field, "must be true or false");
  }

  const id = requiredText("id", 100);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) {
    invalid("id", "must contain only letters, digits, underscores and hyphens and start with a letter or digit");
  }

  const slug = requiredText("slug", 90);
  if (!eventSlugPattern.test(slug) || reservedSlugs.has(slug)) {
    invalid("slug", "must be a non-reserved lowercase URL segment");
  }

  const image = optionalText("image", 300);
  const imageAlt = optionalText("imageAlt", 180);
  if (image && !/^\/images\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:avif|jpg|jpeg|png|webp)$/.test(image)) {
    invalid("image", "must be a local raster image path under /images/");
  }
  if (image && !imageAlt) invalid("imageAlt", "is required with an image");

  const startAt = timestamp("startAt");
  const endAt = timestamp("endAt");
  const salesCutoff = timestamp("salesCutoff");
  if (Date.parse(endAt) <= Date.parse(startAt)) invalid("endAt", "must be after startAt");
  if (Date.parse(salesCutoff) > Date.parse(startAt)) invalid("salesCutoff", "must be no later than startAt");

  const timeZone = requiredText("timeZone", 80);
  if (!isValidTimeZone(timeZone)) invalid("timeZone", "must be a valid IANA time zone");

  const currency = requiredText("currency", 3);
  if (!currencies.has(currency)) invalid("currency", "must be an uppercase ISO 4217 currency code");

  return {
    id, slug, image, imageAlt: image ? imageAlt : null, startAt, endAt, salesCutoff, timeZone, currency,
    title: requiredText("title", 130),
    description: requiredText("description", 500),
    publicLocation: requiredText("publicLocation", 220),
    privateAddress: optionalText("privateAddress", 500),
    priceMinor: positiveInteger("priceMinor"),
    capacity: positiveInteger("capacity"),
    published: flag("published"),
    cancelled: flag("cancelled"),
    details: optionalText("details", 260),
  };
}

export function parseEvents(input: unknown): EventInput[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error("Expected a nonempty JSON array of events.");
  const events = input.map(parseEvent);
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const event of events) {
    if (ids.has(event.id)) throw new Error(`Duplicate event ID: ${event.id}.`);
    if (slugs.has(event.slug)) throw new Error(`Duplicate event slug: ${event.slug}.`);
    ids.add(event.id);
    slugs.add(event.slug);
  }
  return events;
}

const dryRun = Symbol("validated only");

export async function importEvents(events: EventInput[], validateOnly = false) {
  try {
    await transaction(async (tx) => {
      await lockImports(tx);
      for (const event of events) {
        const { rows: [existing] } = await tx.query<{ slug: string; ever_published: boolean; cancelled: boolean }>(`
          SELECT slug, first_published_at IS NOT NULL AS ever_published, cancelled FROM events
          WHERE id = $1 FOR UPDATE
        `, [event.id]);

        if (existing?.ever_published && event.slug !== existing.slug) {
          throw new Error(`Event ${event.id}: keep its original published slug "${existing.slug}".`);
        }
        const slugOwner = await tx.query("SELECT id FROM events WHERE slug = $1 AND id <> $2", [event.slug, event.id]);
        if (slugOwner.rows.length) throw new Error(`Event slug "${event.slug}" already belongs to a different event.`);

        if (existing) {
          const { rows: [capacity] } = await tx.query<{ committed: number }>(`
            SELECT count(*)::integer AS committed FROM bookings
            WHERE event_id = $1 AND (
              state = 'confirmed' OR
              (state IN ('held', 'uncertain', 'failed', 'cancelled') AND hold_expires_at > clock_timestamp())
            )
          `, [event.id]);
          if (event.capacity < capacity.committed) {
            throw new Error(`Event ${event.id}: capacity cannot be below ${capacity.committed} confirmed places and active holds.`);
          }
        }

        await tx.query(`
          INSERT INTO events (
            id, slug, title, description, image, image_alt, start_at, end_at,
            time_zone, public_location, private_address, price_minor, currency,
            capacity, sales_cutoff, published, cancelled, details, first_published_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
            $15, $16, $17, $18, CASE WHEN $16 THEN now() END
          )
          ON CONFLICT (id) DO UPDATE SET
            slug = EXCLUDED.slug, title = EXCLUDED.title, description = EXCLUDED.description,
            image = EXCLUDED.image, image_alt = EXCLUDED.image_alt,
            start_at = EXCLUDED.start_at, end_at = EXCLUDED.end_at, time_zone = EXCLUDED.time_zone,
            public_location = EXCLUDED.public_location, private_address = EXCLUDED.private_address,
            price_minor = EXCLUDED.price_minor, currency = EXCLUDED.currency,
            price_version = events.price_version + CASE WHEN
              (events.price_minor, events.currency) IS DISTINCT FROM (EXCLUDED.price_minor, EXCLUDED.currency)
              THEN 1 ELSE 0 END,
            capacity = EXCLUDED.capacity, sales_cutoff = EXCLUDED.sales_cutoff,
            published = EXCLUDED.published, cancelled = EXCLUDED.cancelled, details = EXCLUDED.details,
            first_published_at = COALESCE(events.first_published_at, EXCLUDED.first_published_at),
            updated_at = now()
        `, [
          event.id, event.slug, event.title, event.description, event.image, event.imageAlt,
          event.startAt, event.endAt, event.timeZone, event.publicLocation, event.privateAddress,
          event.priceMinor, event.currency, event.capacity, event.salesCutoff, event.published,
          event.cancelled, event.details,
        ]);

        if (existing && !existing.cancelled && event.cancelled) {
          await tx.query(`
            INSERT INTO operator_alerts (booking_id, kind)
            SELECT id, 'event_cancelled'
            FROM bookings WHERE event_id = $1 AND state IN ('confirmed', 'review')
            ON CONFLICT DO NOTHING
          `, [event.id]);
        }
      }
      if (validateOnly) throw dryRun;
    });
  } catch (error) {
    if (error !== dryRun) throw error;
  }
}
