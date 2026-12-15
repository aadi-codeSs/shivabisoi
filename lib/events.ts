import { eventSlugPattern } from "./content";
import { query } from "./db";
import { catalog } from "./host";
import { ACTIVE_STATES } from "./payments/store";

export type EventStatus = "open" | "sold-out" | "closed" | "cancelled" | "past";

export interface PublicEvent {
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
  hasPrivateAddress: boolean;
  priceMinor: number;
  currency: string;
  capacity: number;
  salesCutoff: string;
  cancelled: boolean;
  status: EventStatus;
  priceVersion: string;
  details: string | null;
}

// A newly deployed site can serve its introduction before PostgreSQL is connected.
// Never treat a failure on a configured database as an empty calendar.
export function hasEventDatabase() {
  return process.env.NODE_ENV !== "production" || Boolean(process.env.DATABASE_URL?.trim());
}

async function usePreviewCatalog() {
  if (process.env.SHOW_EVENT_PREVIEWS !== "true") return false;
  if (!hasEventDatabase()) return true;
  // Retire previews permanently once the first event has been published.
  const { rows } = await query<{ published: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM events WHERE first_published_at IS NOT NULL) AS published"
  );
  return !rows[0].published;
}

const publicFields = `
         id, slug, title, description, image, image_alt AS "imageAlt",
         start_at AS "startAt", end_at AS "endAt", time_zone AS "timeZone",
         public_location AS "publicLocation", (private_address IS NOT NULL) AS "hasPrivateAddress",
         price_minor AS "priceMinor", currency, capacity, sales_cutoff AS "salesCutoff",
         cancelled, price_version::text AS "priceVersion", details`;

const publicProjection = `
  SELECT ${publicFields},
         CASE
           WHEN cancelled THEN 'cancelled'
           WHEN end_at <= $1 THEN 'past'
           WHEN start_at <= $1 THEN 'closed'
           WHEN (SELECT count(*) FROM bookings WHERE event_id = events.id AND state = 'confirmed')
             >= capacity THEN 'sold-out'
           WHEN sales_cutoff <= $1 THEN 'closed'
           ELSE 'open'
         END AS status
  FROM events
`;

type PublicRow = Omit<PublicEvent, "startAt" | "endAt" | "salesCutoff"> & {
  startAt: Date | string;
  endAt: Date | string;
  salesCutoff: Date | string;
};

function publicEvent(row: PublicRow): PublicEvent {
  return {
    ...row,
    startAt: new Date(row.startAt).toISOString(),
    endAt: new Date(row.endAt).toISOString(),
    salesCutoff: new Date(row.salesCutoff).toISOString(),
  };
}

// Explicitly select public fields; the content file may also contain private addresses.
function previewEvents(now: Date): PublicEvent[] {
  return catalog.filter(event => event.published).map(event => publicEvent({
    id: event.id,
    slug: event.slug,
    title: event.title,
    description: event.description,
    image: event.image ?? null,
    imageAlt: event.imageAlt ?? null,
    startAt: event.startAt,
    endAt: event.endAt,
    timeZone: event.timeZone,
    publicLocation: event.publicLocation,
    hasPrivateAddress: false,
    priceMinor: event.priceMinor,
    currency: event.currency,
    capacity: event.capacity,
    salesCutoff: event.salesCutoff,
    cancelled: event.cancelled,
    status: event.cancelled ? "cancelled" : Date.parse(event.endAt) <= now.getTime() ? "past" : "closed",
    priceVersion: "preview",
    details: event.details ?? null,
  }));
}

export async function listUpcoming(now = new Date()): Promise<PublicEvent[]> {
  if (await usePreviewCatalog()) {
    return previewEvents(now)
      .filter(event => !event.cancelled && Date.parse(event.startAt) > now.getTime())
      .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id))
      .slice(0, 3);
  }

  if (!hasEventDatabase()) return [];
  const { rows } = await query<PublicRow>(`${publicProjection}
    WHERE published AND NOT cancelled AND start_at > $1
    ORDER BY start_at, id
    LIMIT 3
  `, [now]);
  return rows.map(publicEvent);
}

export async function getPublicEvent(slug: string, now = new Date()): Promise<PublicEvent | null> {
  if (slug.length > 90 || !eventSlugPattern.test(slug)) return null;
  if (await usePreviewCatalog()) return previewEvents(now).find(event => event.slug === slug) ?? null;
  if (!hasEventDatabase()) return null;

  const { rows: [row] } = await query<PublicRow>(`${publicProjection} WHERE published AND slug = $2`, [now, slug]);
  return row ? publicEvent(row) : null;
}

// Availability applies to the suggested events, even when the current event has ended.
export async function listRelated(event: PublicEvent, now = new Date()): Promise<PublicEvent[]> {
  if (event.priceVersion === "preview") {
    return previewEvents(now)
      .filter(other => other.id !== event.id && !other.cancelled &&
        Date.parse(other.startAt) > now.getTime() && Date.parse(other.salesCutoff) > now.getTime())
      .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id))
      .slice(0, 2);
  }
  if (!hasEventDatabase()) return [];
  const { rows } = await query<PublicRow>(`
    SELECT ${publicFields}, 'open' AS status
    FROM events
    WHERE published AND NOT cancelled AND id <> $2 AND start_at > $1 AND sales_cutoff > $1
      AND capacity > (
        SELECT count(*) FROM bookings WHERE event_id = events.id AND (
          state = 'confirmed' OR (state IN ${ACTIVE_STATES} AND hold_expires_at > $1)
        )
      )
    ORDER BY start_at, id LIMIT 2
  `, [now, event.id]);
  return rows.map(publicEvent);
}
