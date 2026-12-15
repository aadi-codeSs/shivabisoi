import { randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';

const auth = { Authorization: 'Bearer playwright-only-maintenance-key' };
const current = (slug: string) => `/api/bookings/current?event=${slug}`;
const testGuest = (slug: string, extras = {}) => ({
  slug, requestKey: randomUUID(), priceVersion: '1',
  name: '  Éka  ', email: 'eka@example.com', ...extras,
});

async function authorizedEvent(
  operator: APIRequestContext,
  orderId: string,
  paymentId: string,
  status: 'authorized' | 'captured' | 'failed' | 'refunded',
  overrides = {},
) {
  return operator.post('/api/payments/simulator/events', {
    headers: auth,
    data: { orderId, paymentId, eventId: randomUUID(), status, amount: 180000, currency: 'INR', ...overrides },
  });
}

test('server price, request replay, signature and captured-payment rules, refund and privacy', async ({ playwright, baseURL, request }) => {
  const guest = await playwright.request.newContext({ baseURL });
  const stranger = await playwright.request.newContext({ baseURL });
  const slug = 'changes-price';
  try {
    await guest.get(current(slug));
    const stale = await guest.post('/api/checkout', { data: testGuest(slug, { priceVersion: '0' }) });
    expect(stale.status()).toBe(409);
    expect(await stale.json()).toMatchObject({ amount: 180000, priceVersion: '1', currency: 'INR' });

    const body = testGuest(slug, { amount: 1 });
    const responses = await Promise.all([
      guest.post('/api/checkout', { data: body }),
      guest.post('/api/checkout', { data: body }),
    ]);
    expect(responses.some((response) => response.ok())).toBeTruthy();
    const replay = await guest.post('/api/checkout', { data: body });
    expect(replay.ok()).toBeTruthy();
    const order = await replay.json();
    expect(order).toMatchObject({ amount: 180000, currency: 'INR', name: 'Éka', mode: 'simulator' });
    for (const response of responses.filter((response) => response.ok())) {
      expect((await response.json()).orderId).toBe(order.orderId);
    }

    const wrongSignature = await guest.post('/api/payments/verify', {
      data: { slug, orderId: order.orderId, paymentId: 'pay_unverified', signature: 'invalid' },
    });
    expect(wrongSignature.ok()).toBeFalsy();
    const paymentId = `pay_${randomUUID()}`;
    await authorizedEvent(request, order.orderId, paymentId, 'captured', { amount: 1 });
    expect((await (await guest.get(current(slug))).json()).confirmation).toBeUndefined();
    expect((await authorizedEvent(request, order.orderId, paymentId, 'authorized')).ok()).toBeTruthy();
    expect((await (await guest.get(current(slug))).json()).confirmation).toBeUndefined();

    const eventId = randomUUID();
    const capture = () => authorizedEvent(request, order.orderId, paymentId, 'captured', { eventId });
    expect((await capture()).ok()).toBeTruthy();
    expect((await capture()).ok()).toBeTruthy();
    expect((await authorizedEvent(request, order.orderId, paymentId, 'failed')).ok()).toBeTruthy();
    const confirmed = await (await guest.get(current(slug))).json();
    expect(confirmed.state).toBe('confirmed');
    expect(confirmed.confirmation.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(confirmed.confirmation.emailStatus).not.toBe('sent');
    expect((await (await guest.get(current(slug))).json()).confirmation.code).toBe(confirmed.confirmation.code);
    const privateStatus = await stranger.get(current(slug));
    expect(privateStatus.headers()['cache-control']).toMatch(/no-store/);
    expect(await privateStatus.json()).toMatchObject({ state: 'none' });

    expect((await authorizedEvent(request, order.orderId, paymentId, 'refunded', { refundedAmount: 180000 })).ok()).toBeTruthy();
    const refunded = await (await guest.get(current(slug))).json();
    expect(refunded.state).toBe('refunded');
    expect(refunded.confirmation).toBeUndefined();
  } finally {
    await guest.dispose();
    await stranger.dispose();
  }
});

test('concurrent buyers cannot both hold the last place', async ({ playwright, baseURL }) => {
  const first = await playwright.request.newContext({ baseURL });
  const second = await playwright.request.newContext({ baseURL });
  const slug = 'single-place';
  try {
    await Promise.all([first.get(current(slug)), second.get(current(slug))]);
    const results = await Promise.all([first, second].map(
      (visitor) => visitor.post('/api/checkout', { data: testGuest(slug) }),
    ));
    expect(results.filter((result) => result.ok())).toHaveLength(1);
    const unavailable = results.find((result) => !result.ok())!;
    expect(await unavailable.json()).toMatchObject({ error: 'All places are being booked. Check again shortly.' });
  } finally {
    await first.dispose();
    await second.dispose();
  }
});
