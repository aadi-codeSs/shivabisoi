import { test, expect } from '@playwright/test';
import demo from '../fixtures/demo-events.json';
import { closeDatabase, db } from '../lib/db';
import { getPublicEvent, listRelated } from '../lib/events';
import { importEvents, parseEvents } from '../scripts/events';
import { migrateDatabase } from '../scripts/migrate';

test('event links show only the other two cards below checkout on desktop and mobile', async ({page}) => {
  test.setTimeout(90_000);
  for (const width of [390, 768, 1440, 1920]) {
    await page.setViewportSize({width, height: 844});
    await page.goto('/#events');
    await page.evaluate(() => document.fonts.ready);
    const homeSize = await page.locator('.event-card time').first().evaluate(el => getComputedStyle(el).fontSize);
    for (const event of demo) {
      const response = await page.goto('/' + event.slug);
      expect(await response?.text()).not.toContain(demo[0].privateAddress);
      const section = page.getByRole('region', {name: 'You can also sign up for'});
      const cards = section.locator('.event-card');
      await expect(cards).toHaveCount(2);
      const help = (await page.locator('.event-help').boundingBox())!;
      expect((await section.boundingBox())!.y).toBeGreaterThan(help.y + help.height);
      await expect(cards.first().locator('time')).toHaveCSS('font-size', homeSize);
      const others = demo.filter(item => item.id !== event.id);
      for (const [index, other] of others.entries()) {
        await expect(cards.nth(index)).toHaveAttribute('href', '/' + other.slug);
        await expect(cards.nth(index).locator('h3')).toHaveText(other.title);
      }
      const [first, second] = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      expect(first.width).toBeCloseTo(second.width, 0);
      if (width > 650) {
        expect(first.top).toBe(second.top);
        expect(first.right).toBeLessThan(second.left);
      } else {
        expect(first.bottom).toBeLessThan(second.top);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.CAPTURE_SCREENSHOTS && event === demo[0]) {
        await section.scrollIntoViewIfNeeded();
        await section.locator('img').evaluateAll(images => Promise.all(images.map(img => (img as HTMLImageElement).decode())));
        await section.screenshot({path: '.local/related-' + width + '.png', animations: 'disabled'});
      }
      await cards.first().click();
      await expect(page.locator('h1')).toHaveText(others[0].title);
    }
  }
});

test('recommendations filter eligibility before limiting, including holds and expired cutoffs', async () => {
  const originalEnv = process.env;
  const now = new Date('2030-01-01T00:00:00Z');
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
  const event = (id: string, start: number, edits = {}) => ({
    ...demo[0], id, slug: id, capacity: 1, startAt: at(start), endAt: at(start + 60),
    salesCutoff: at(start - 5), ...edits,
  });
  try {
    process.env = { ...originalEnv, NODE_ENV: 'test', DATABASE_URL: '', PGLITE_DATA_DIR: 'memory://' };
    await migrateDatabase();
    await importEvents(parseEvents([
      event('past', -100), event('started', -5), event('draft', 10, {published: false}),
      event('cancelled', 15, {cancelled: true}), event('closed', 20, {salesCutoff: at(0)}),
      event('sold', 30), event('held', 40), event('b', 50), event('a', 50), event('later', 60),
    ]));
    await db.query(`
      INSERT INTO bookings (id, event_id, name, email, amount, currency, state, hold_expires_at,
                            request_key, session_digest, provider_environment, reference)
      SELECT gen_random_uuid(), id, 'Guest', 'guest@example.com', price_minor, currency,
             CASE WHEN id = 'sold' THEN 'confirmed' ELSE 'held' END, $1,
             id, id, 'simulator', id FROM events WHERE id IN ('held', 'sold')
    `, [at(5)]);
    const current = (await getPublicEvent('a', now))!;
    const past = (await getPublicEvent('past', now))!;
    expect((await listRelated(past, now)).map(other => other.id)).toEqual(['a', 'b']);
    expect((await listRelated(current, now)).map(other => other.id)).toEqual(['b', 'later']);
    expect((await listRelated(current, new Date(at(5)))).map(other => other.id)).toEqual(['held', 'b']);
    expect((await listRelated(current, new Date(at(46)))).map(other => other.id)).toEqual(['later']);
    expect(await listRelated(current, new Date(at(55)))).toEqual([]);
  } finally {
    await closeDatabase();
    process.env = originalEnv;
  }
});

test('the private content file is not a public asset', async ({request}) => {
  const response = await request.get('/site-content.json');
  expect(response.status()).toBe(404);
  expect(await response.text()).not.toContain(demo[0].privateAddress);
});
