import { query } from "./db";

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

export const eventSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// A newly deployed site can serve its introduction before PostgreSQL is connected.
// Never treat a failure on a configured database as an empty calendar.
export function hasEventDatabase() {
  return process.env.NODE_ENV !== "production" || Boolean(process.env.DATABASE_URL?.trim());
}

const publicProjection = `
  SELECT id, slug, title, description, image, image_alt AS "imageAlt",
         start_at AS "startAt", end_at AS "endAt", time_zone AS "timeZone",
         public_location AS "publicLocation", (private_address IS NOT NULL) AS "hasPrivateAddress",
         price_minor AS "priceMinor", currency, capacity, sales_cutoff AS "salesCutoff",
         cancelled, price_version::text AS "priceVersion", details,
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

export async function listUpcoming(now = new Date()): Promise<PublicEvent[]> {
  if (!hasEventDatabase()) return [];

  const { rows } = await query<PublicRow>(`${publicProjection}
    WHERE published AND NOT cancelled AND start_at > $1
    ORDER BY start_at, id
    LIMIT 3
  `, [now]);
  return rows.map(publicEvent);
}

export async function getPublicEvent(slug: string, now = new Date()): Promise<PublicEvent | null> {
  if (!hasEventDatabase() || slug.length > 90 || !eventSlugPattern.test(slug)) return null;

  const { rows: [row] } = await query<PublicRow>(`${publicProjection} WHERE published AND slug = $2`, [now, slug]);
  return row ? publicEvent(row) : null;
}
