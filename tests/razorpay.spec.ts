import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { NextRequest } from 'next/server';
import { POST as webhook } from '../app/api/payments/webhook/route';
import { closeDatabase, db } from '../lib/db';
import { getCurrent, startCheckout, verifyCheckout } from '../lib/payments/service';
import { checkTestConnection, paymentEnvironment } from '../lib/payments/provider';
import { getPublicEvent, listRelated } from '../lib/events';
import { parseEvents, importEvents } from '../scripts/events';
import { migrateDatabase } from '../scripts/migrate';
import fixtures from '../fixtures/demo-events.json';

test('Razorpay contract with mocked network, signed callbacks, verified capture and webhook replay', async () => {
  const originalEnv = process.env;
  const originalFetch = globalThis.fetch;
  const local = path.resolve('.local');
  mkdirSync(local, {recursive: true});
  const secret = randomUUID();
  const webhookSecret = randomUUID();
  process.env = {
    ...originalEnv, DATABASE_URL: '', PGLITE_DATA_DIR: mkdtempSync(path.join(local, 'razorpay-')),
    PAYMENT_MODE: 'razorpay', RAZORPAY_KEY_ID: 'rzp_test_local', RAZORPAY_KEY_SECRET: secret,
    RAZORPAY_WEBHOOK_SECRET: webhookSecret, RAZORPAY_ACCOUNT_ID: 'acc_mock',
    RESEND_API_KEY: randomUUID(), BOOKING_EMAIL_FROM: 'host@example.org', BOOKING_SUPPORT_EMAIL: 'help@example.org',
  };
  const payment = {id: 'pay_demo', order_id: 'order_demo', amount: fixtures[0].priceMinor, currency: 'INR',
    status: 'authorized', captured: false, amount_refunded: 0};
  const sign = (message: string, key: string) => createHmac('sha256', key).update(message).digest('hex');
  let created = 0, probes = 0;
  const messages: {subject: string; text: string; to: string[]}[] = [];
  let lostOrder: Record<string, unknown> | undefined;
  let paymentResponse: Response | undefined;
  try {
    await migrateDatabase();
    await importEvents(parseEvents(fixtures.map(event => ({...event, capacity: 1}))));
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.href === 'https://api.resend.com/emails') {
        messages.push(JSON.parse(String(init?.body)));
        return Response.json({id: 'simulated-delivery'});
      }
      expect(url.origin).toBe('https://api.razorpay.com');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Basic ' +
        Buffer.from('rzp_test_local:' + secret).toString('base64'));
      if (url.pathname === '/v1/orders' && init?.method === 'GET') {
        const receipt = url.searchParams.get('receipt');
        return Response.json({items: lostOrder && lostOrder.receipt === receipt ? [lostOrder] : []});
      }
      if (url.pathname === '/v1/orders' && init?.method === 'POST') {
        created++;
        const body = JSON.parse(String(init.body));
        expect(body).toMatchObject({amount: payment.amount, currency: 'INR'});
        lostOrder = {...body, id: payment.order_id};
        throw new Error('Response lost after creating the order');
      }
      if (url.pathname === '/v1/orders/order_demo/payments') return Response.json({items: []});
      if (url.pathname === '/v1/payments/pay_demo') {
        probes++;
        return paymentResponse ?? Response.json(payment);
      }
      throw Error('Unexpected network call in test');
    };
    expect(paymentEnvironment()).toBe('razorpay:test');
    await checkTestConnection();
    expect(created).toBe(0);
    const slug = fixtures[0].slug;
    const guest = {name: 'Guest', email: 'guest@example.org', slug, requestKey: randomUUID(), priceVersion: '1'};
    await expect(startCheckout(guest, 'test-session')).rejects.toMatchObject({code: 'uncertain'});
    const order = await startCheckout(guest, 'test-session');
    expect(order).toMatchObject({mode: 'razorpay', orderId: payment.order_id, amount: payment.amount});
    expect(JSON.stringify(order)).not.toContain(secret);
    expect(created).toBe(1);
    const verify = (sig: string) => verifyCheckout('test-session', slug, payment.order_id, payment.id, sig);
    await expect(verify('0'.repeat(64))).rejects.toThrow(/verify/);
    expect(probes).toBe(0);
    const signature = sign(payment.order_id + '|' + payment.id, secret);
    // A signed success with no provider status yet is not a safe opportunity to charge again.
    paymentResponse = new Response(null, {status: 503});
    expect(await verify(signature)).toMatchObject({state: 'uncertain'});
    await expect(startCheckout(guest, 'test-session')).rejects.toMatchObject({code: 'uncertain'});
    expect(created).toBe(1);
    paymentResponse = undefined;
    expect(await verify(signature)).not.toHaveProperty('confirmation');
    payment.status = 'captured';
    payment.captured = true;
    for (const mismatch of [{captured: undefined}, {amount: 1}, {currency: 'USD'}, {order_id: 'order_other'}]) {
      paymentResponse = Response.json({...payment, ...mismatch});
      expect(await verify(signature)).toMatchObject({state: 'uncertain'});
    }
    expect((await db.query('SELECT booking_id FROM confirmation_jobs')).rows).toHaveLength(0);
    paymentResponse = undefined;
    const body = JSON.stringify({event: 'payment.captured', account_id: 'acc_mock', payload: {payment: {entity: {id: payment.id}}}});
    const notify = (signature: string, rawBody = body) => webhook(new NextRequest('https://example.org/api/payments/webhook', {
      method: 'POST', body: rawBody, headers: {'x-razorpay-signature': signature, 'x-razorpay-event-id': 'evt_1',
        'content-type': 'application/json'},
    }));
    expect((await notify(sign(body, secret))).status).toBe(400);
    const wrongAccount = body.replace('acc_mock', 'acc_other');
    expect((await notify(sign(wrongAccount, webhookSecret), wrongAccount)).status).toBe(400);
    expect((await notify(sign(body, webhookSecret), body + ' ')).status).toBe(400);
    expect(messages).toHaveLength(0);
    expect((await notify(sign(body, webhookSecret))).status).toBe(200);
    const confirmed = await getCurrent('test-session', slug, false);
    expect(confirmed.state).toBe('confirmed');
    if (!('confirmation' in confirmed)) throw new Error('Missing confirmed booking');
    expect(confirmed.confirmation.code).toBeTruthy();
    expect((await notify(sign(body, webhookSecret))).status).toBe(200);
    expect(await verify(signature)).toMatchObject({confirmation: {code: confirmed.confirmation.code}});
    expect((await db.query('SELECT booking_id FROM confirmation_jobs')).rows).toHaveLength(1);
    expect(messages).toHaveLength(1);
    expect(messages[0].to).toEqual([guest.email]);
    expect(messages[0].subject).toContain(fixtures[0].title);
    expect(messages[0].text).toContain(confirmed.confirmation.code!);
    expect(messages[0].text).toContain(fixtures[0].privateAddress!);
    const event = await getPublicEvent(fixtures[1].slug);
    expect((await listRelated(event!)).map(item => item.slug)).toEqual([fixtures[2].slug]);
    await db.query("UPDATE events SET sales_cutoff = NOW() - INTERVAL '1 hour' WHERE slug = $1", [fixtures[2].slug]);
    expect(await listRelated(event!)).toEqual([]);
  } finally {
    globalThis.fetch = originalFetch;
    await closeDatabase();
    process.env = originalEnv;
  }
});

test('the checkout passes the order and prefills to the Razorpay widget and submits a signed result', async ({page}) => {
  await page.route('**/api/checkout', async route => {
    const guest = route.request().postDataJSON();
    await route.fulfill({json: {keyId: 'rzp_test_local', mode: 'razorpay', orderId: 'order_fake',
      amount: 150000, currency: 'INR', title: fixtures[0].title, name: guest.name, email: guest.email}});
  });
  await page.route('https://checkout.razorpay.com/v1/checkout.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.Razorpay = class {constructor(o){window.widget=o} on(){} open(){window.widget.handler({razorpay_order_id:'order_fake',razorpay_payment_id:'pay_fake',razorpay_signature:'mock'})}}",
  }));
  await page.route('**/api/payments/verify', route => route.fulfill({json: {state: 'uncertain'}}));
  await page.goto('/' + fixtures[0].slug);
  await page.getByLabel('Name', {exact: true}).fill('Test Guest');
  await page.getByLabel('Email', {exact: true}).fill('guest@example.org');
  const verify = page.waitForRequest('**/api/payments/verify');
  await page.getByRole('button', {name: /^Pay /}).click();
  expect((await verify).postDataJSON()).toMatchObject({orderId: 'order_fake', paymentId: 'pay_fake', signature: 'mock'});
  expect(await page.evaluate(() => (window as Window & {widget?: unknown}).widget)).toMatchObject({
    key: 'rzp_test_local', amount: 150000, order_id: 'order_fake', currency: 'INR',
    prefill: {name: 'Test Guest', email: 'guest@example.org'},
  });
});
