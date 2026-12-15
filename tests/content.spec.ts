import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { closeDatabase, db } from '../lib/db';
import { parseSiteContent } from '../lib/content';
import { getPublicEvent, listUpcoming } from '../lib/events';
import { getCurrent, simulateBrowser, startCheckout } from '../lib/payments/service';
import { importEvents, parseEvents } from '../scripts/events';
import { migrateDatabase } from '../scripts/migrate';
import content from '../site-content.json';

test('content validation checks public text and limits what is passed to the browser', () => {
  const source = structuredClone(content);
  const trial = { ...source, labels: { ...source.labels, extra: 'unrecognized field' } };
  expect(parseSiteContent(trial).labels).not.toHaveProperty('extra');
  expect(() => parseSiteContent({ ...source, labels: { ...source.labels, pay: '' } })).toThrow(/labels.pay/);
  expect(() => parseSiteContent({ ...source, host: { ...source.host, photos: [] } })).toThrow(/host.photos/);
  expect(() => parseSiteContent({ ...source, host: { ...source.host, socials: [
    { label: 'Example', url: 'javascript:void(0)' },
  ] } })).toThrow(/HTTPS/);
});

test('event IDs, slugs and integer paise are validated before writing', () => {
  const event = content.events[0];
  expect(() => parseEvents([event, { ...event, slug: 'another-event' }])).toThrow(/Duplicate event ID/);
  expect(() => parseEvents([event, { ...event, id: 'another-id' }])).toThrow(/Duplicate event slug/);
  expect(() => parseEvents([{ ...event, priceMinor: 150000.5 }])).toThrow(/priceMinor/);
  expect(() => parseEvents([{ ...event, slug: 'api' }])).toThrow(/slug/);
});

test('content validation rolls back, applying updates checkout and preserves paid snapshots', async ({}, testInfo) => {
  const siteFile = testInfo.outputPath('site-content.json');
  const store = testInfo.outputPath('postgres');
  const originalEnv = process.env;
  process.env = {
    ...originalEnv,
    DATABASE_URL: '',
    PGLITE_DATA_DIR: store,
    PAYMENT_MODE: 'simulator',
    SHOW_EVENT_PREVIEWS: '',
  };
  const run = (action: 'validate' | 'import') => execFileSync(process.execPath, [
    path.resolve('node_modules/tsx/dist/cli.mjs'), path.resolve('scripts/db.ts'), action, 'site-content.json',
  ], { cwd: testInfo.outputDir, encoding: 'utf8', env: process.env });

  try {
    // Use a disposable copy of the editable JSON, never a developer's live catalog.
    const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
    const event = {
      ...content.events[0], id: 'content-test', slug: 'content-test', priceMinor: 150000, capacity: 3,
      startAt: date(3), endAt: date(4), salesCutoff: date(2), published: true, cancelled: false,
    };
    const edited = { ...event, title: 'New event title', priceMinor: 175000 };
    writeFileSync(siteFile, JSON.stringify({ ...content, events: [edited] }));
    expect(run('validate')).toContain('offline');
    expect(existsSync(store)).toBe(false);

    await migrateDatabase();
    await importEvents(parseEvents([event]));
    const request = (priceVersion: string) => ({
      slug: event.slug, requestKey: randomUUID(), name: 'Guest', email: 'guest@example.com', priceVersion,
    });
    const first = await startCheckout(request('1'), 'paid-guest');
    await simulateBrowser('paid-guest', event.slug, first.orderId!, 'capture');
    const receipt = await getCurrent('paid-guest', event.slug, false);
    expect(receipt).toMatchObject({ state: 'confirmed', confirmation: { amount: 150000 } });
    if (!('confirmation' in receipt)) throw new Error('Expected a confirmed payment.');
    await closeDatabase();

    expect(run('validate')).toContain('no changes saved');
    expect(await getPublicEvent(event.slug)).toMatchObject({ priceMinor: 150000, priceVersion: '1' });
    await closeDatabase();
    expect(run('import')).toContain('Imported 1');
    const updated = await getPublicEvent(event.slug);
    expect(updated).toMatchObject({ priceMinor: 175000, priceVersion: '2', title: edited.title });
    expect(await listUpcoming()).toEqual([updated]);
    await expect(startCheckout(request('1'), 'new-guest')).rejects.toMatchObject({ code: 'price_changed' });
    expect(await startCheckout(request('2'), 'new-guest')).toMatchObject({ amount: 175000, currency: 'INR' });
    await expect(importEvents(parseEvents([{ ...edited, capacity: 1 }]))).rejects.toThrow(/capacity/);
    await expect(importEvents(parseEvents([{ ...edited, slug: 'changed' }]))).rejects.toThrow(/published slug/);
    await importEvents(parseEvents([edited]));
    expect(await getPublicEvent(event.slug)).toEqual(updated);
    expect(await getCurrent('paid-guest', event.slug, false)).toMatchObject({
      state: 'confirmed', confirmation: { amount: 150000, code: receipt.confirmation.code },
    });
    expect((await db.query("SELECT count(*)::int AS paid FROM payment_attempts WHERE status = 'captured'")).rows)
      .toEqual([{ paid: 1 }]);
  } finally {
    await closeDatabase();
    process.env = originalEnv;
  }
});
