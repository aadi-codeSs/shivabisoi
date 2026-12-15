import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { closeDatabase, db } from '../lib/db';
import { getPublicEvent, listUpcoming } from '../lib/events';
import { getCurrent, simulateEvent, startCheckout } from '../lib/payments/service';
import { importEvents, parseEvents } from '../scripts/events';
import { migrateDatabase } from '../scripts/migrate';
import demoEvents from '../fixtures/demo-events.json';

test('production without PostgreSQL serves an empty calendar and no fictional event pages', async () => {
  const originalEnv = process.env;
  try {
    process.env = { ...originalEnv, NODE_ENV: 'production', DATABASE_URL: '', SHOW_EVENT_PREVIEWS: '' };
    expect(await listUpcoming()).toEqual([]);
    expect(await getPublicEvent(demoEvents[0].slug)).toBeNull();
  } finally {
    process.env = originalEnv;
  }
});

test('opt-in previews list only public event details without creating a booking', async () => {
  const originalEnv = process.env;
  try {
    process.env = { ...originalEnv, NODE_ENV: 'production', DATABASE_URL: '', SHOW_EVENT_PREVIEWS: 'true' };
    const now = new Date('2027-01-01T00:00:00Z');
    const previews = await listUpcoming(now);
    expect(previews.map(event => event.slug)).toEqual(demoEvents.map(event => event.slug));
    for (const event of previews) {
      expect(await getPublicEvent(event.slug, now)).toEqual(event);
      expect(event.status).toBe('closed');
      expect(event).not.toHaveProperty('privateAddress');
    }
    expect(await getPublicEvent('not-a-preview', now)).toBeNull();
    expect(await listUpcoming(new Date('2027-04-01T00:00:00Z'))).toEqual([]);
  } finally {
    process.env = originalEnv;
  }
});

test('expired final seat can resell; late capture enters review and CSV excludes refunds', async () => {
  const local = path.resolve('.local');
  mkdirSync(local, { recursive: true });
  const isolated = mkdtempSync(path.join(local, 'operations-'));
  process.env.PGLITE_DATA_DIR = path.join(isolated, 'postgres');
  process.env.DATABASE_URL = '';
  process.env.PAYMENT_MODE = 'simulator';
  const cli = (...args: string[]) => execFileSync(
    process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/db.ts', ...args],
    { encoding: 'utf8', env: process.env },
  );
  const fixture = { ...demoEvents[0], capacity: 1 };
  const slug = fixture.slug;
  const request = (name: string) => ({
    slug, name, email: 'test@example.com', priceVersion: '1', requestKey: randomUUID(),
  });
  await migrateDatabase();
  try {
    await importEvents(parseEvents([fixture, ...demoEvents.slice(1)]));
    await expect(importEvents(parseEvents([{ ...fixture, slug: 'replacement-slug' }]))).rejects.toThrow();
    expect(() => parseEvents([fixture, { ...fixture, id: 'different-id' }])).toThrow();
    const extra = {
      ...fixture, id: 'fourth-event', slug: 'fourth-event',
      startAt: '2035-02-20T19:00:00+05:30', endAt: '2035-02-20T21:00:00+05:30',
      salesCutoff: '2035-02-20T17:00:00+05:30',
    };
    await importEvents(parseEvents([extra]));
    const now = new Date('2027-01-01T00:00:00Z');
    expect((await listUpcoming(now)).map(({ slug }) => slug)).toEqual(demoEvents.map(({ slug }) => slug));
    expect((await listUpcoming(new Date('2027-12-01T00:00:00Z'))).map(({ slug }) => slug)).toEqual(['fourth-event']);
    expect(await listUpcoming(new Date('2036-01-01T00:00:00Z'))).toEqual([]);

    const early = await startCheckout(request('Early guest'), 'early-session');
    await db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE provider_order_id = $1", [early.orderId]);
    const winner = await startCheckout(request('=Guest'), 'winning-session');
    const capture = (orderId: string, id: string) => ({
      id, order_id: orderId, amount: fixture.priceMinor, currency: fixture.currency,
      status: 'captured' as const, amount_refunded: 0, captured: true,
    });
    const winningPayment = capture(winner.orderId!, 'pay_winner');
    await simulateEvent(winningPayment, randomUUID());
    await simulateEvent(capture(early.orderId!, 'pay_late'), randomUUID());
    expect(await getCurrent('early-session', slug, false)).toMatchObject({ state: 'review' });
    const confirmed = await getCurrent('winning-session', slug, false);
    expect(confirmed).toMatchObject({ state: 'confirmed', confirmation: { name: '=Guest' } });
    expect((await db.query("SELECT count(*)::int AS n FROM confirmation_jobs")).rows).toEqual([{ n: 1 }]);
    expect(await listUpcoming(now)).toEqual(expect.arrayContaining([expect.objectContaining({ slug, status: 'sold-out' })]));
    await closeDatabase();

    const beforeRefund = cli('export', slug);
    expect(beforeRefund.trim().split(/\r?\n/)).toHaveLength(2);
    expect(beforeRefund).toContain(`"'=Guest","test@example.com"`);
    await simulateEvent({ ...winningPayment, status: 'refunded', amount_refunded: fixture.priceMinor }, randomUUID());
    await closeDatabase();
    expect(cli('export', slug).trim().split(/\r?\n/)).toHaveLength(1);
  } finally {
    await closeDatabase();
  }
});
