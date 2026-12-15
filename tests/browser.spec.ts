import { test, expect, type Page } from '@playwright/test';
import demoEvents from '../fixtures/demo-events.json';
import { host } from '../lib/host';

const demo = demoEvents[0];
const screenshotOptions = { animations: 'disabled' as const };

async function checkOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )).toBeLessThanOrEqual(1);
}

test('homepage sections, menu, anchor navigation and each real event link', async ({ page }) => {
  await page.goto('/');
  const sections = page.locator('main > section, main > footer, body > footer');
  await expect(sections).toHaveCount(5);
  await expect(sections.nth(1)).toHaveAttribute('id', 'about');
  await expect(sections.nth(3)).toHaveAttribute('id', 'events');
  await expect(sections.nth(4)).toHaveAttribute('id', 'contact');
  await expect(sections.nth(3).getByRole('link')).toHaveCount(3);
  await expect(sections.nth(2).getByRole('heading', { level: 3 })).toHaveCount(4);

  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'About', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(page.getByRole('link', { name: 'About', exact: true })).toBeHidden();

  await page.getByRole('link', { name: 'View events', exact: true }).click();
  await expect(page).toHaveURL(/#events$/);
  await expect(page.getByRole('heading', { name: 'Upcoming events' })).toBeInViewport();
  for (const event of demoEvents) {
    await page.locator('#events').getByRole('link', { name: new RegExp(event.title, 'i') }).click();
    await expect(page).toHaveURL(new RegExp('/' + event.slug + '$'));
    await expect(page.getByRole('heading', { level: 1, name: event.title })).toBeVisible();
    await expect(page.getByText(event.publicLocation, { exact: true })).toBeVisible();
    await page.goto('/#events');
  }
});

test('fresh 390px direct link, form validation, simulated capture and private refresh', async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const response = await page.goto('/' + demo.slug);
  expect(response?.status()).toBe(200);
  expect(await response?.text()).not.toContain(demo.privateAddress);
  await expect(page).toHaveURL(new RegExp('/' + demo.slug + '$'));
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', new RegExp(demo.title));
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', new RegExp(demo.publicLocation));
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp('/' + demo.slug + '$'));
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  const email = page.getByRole('textbox', { name: 'Email', exact: true });
  const pay = page.getByRole('button', { name: /^Pay ₹1,500$/ });
  await expect(pay).toBeInViewport({ ratio: 0.95 });

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: 'docs/screenshots/event-phone.png', ...screenshotOptions });
  }

  await pay.click();
  await expect(name).toBeFocused();
  await name.fill('  Éka  ');
  await email.fill('not-email');
  await pay.click();
  await expect(email).toBeFocused();
  await expect(page.getByText('Enter an email address for your confirmation.')).toBeVisible();
  await expect(name).toHaveValue('  Éka  ');
  await email.fill('eka@example.com');
  await pay.click();
  const simulator = page.getByRole('dialog');
  await expect(simulator).toBeVisible();
  await simulator.getByRole('button', { name: 'Simulate payment', exact: true }).click();
  await expect(page.getByText(/you're on the list/i)).toBeVisible();
  await expect(page.getByText(/save this code while we retry your email/i)).toBeVisible();
  await expect(page.getByText(demo.privateAddress!)).toBeVisible();
  const code = page.getByText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await expect(code).toBeVisible();
  const bookingCode = await code.innerText();
  await page.reload();
  await expect(page.getByText(bookingCode, { exact: true })).toBeVisible();
  await expect(pay).toHaveCount(0);

  const visitor = await browser.newPage();
  await visitor.goto('/' + demo.slug);
  await expect(visitor.getByText(bookingCode, { exact: true })).toHaveCount(0);
  await expect(visitor.getByRole('button', { name: /^Pay / })).toBeVisible();
  await visitor.close();
});

test('responsive layout, reduced motion, enlarged text and screenshots', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'View events', exact: true })).toBeInViewport();
    await checkOverflow(page);
    if (width === 1440 && process.env.CAPTURE_SCREENSHOTS === '1') {
      await page.evaluate(async () => {
        await document.fonts.ready;
        for (const image of document.images) image.loading = 'eager';
        await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => {})));
      });
      await page.screenshot({ path: 'docs/screenshots/home-desktop.png', fullPage: true, ...screenshotOptions });
    }
    await page.goto('/' + demo.slug);
    await checkOverflow(page);
    const field = page.getByRole('textbox', { name: 'Name', exact: true });
    await expect(field).toBeVisible();
  }
  await page.setViewportSize({ width: 360, height: 844 });
  await page.addStyleTag({ content: 'html { font-size: 200%; }' });
  await checkOverflow(page);
  await expect(page.getByRole('button', { name: /^Pay / })).toBeVisible();
});

test('past and cancelled events stay readable, drafts and unknown slugs return 404', async ({ page }) => {
  for (const [slug, status] of [['past-test', 'This event has ended'], ['cancelled-test', 'Event cancelled']]) {
    const response = await page.goto('/' + slug);
    expect(response?.status()).toBe(200);
    await expect(page.getByText(status, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /upcoming events/i })).toBeVisible();
    await expect(page.locator('.event-cover')).toHaveCount(0);
  }
  for (const slug of ['draft-test', 'not-an-event']) {
    const response = await page.goto('/' + slug);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: /event not found/i })).toBeVisible();
  }
});

test('dismissal and failure retain inputs; delayed payment blocks Pay after refresh', async ({ page }) => {
  await page.clock.install();
  await page.goto('/bank-return-test');
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  const email = page.getByRole('textbox', { name: 'Email', exact: true });
  const simulator = page.getByRole('dialog');
  await name.fill('Ari');
  await email.fill('ari@example.com');
  await page.getByRole('button', { name: /^Pay / }).click();
  await simulator.getByRole('button', { name: 'Cancel checkout' }).click();
  await expect(page.getByText("Payment cancelled. Your place isn't confirmed.")).toBeVisible();
  await expect(name).toHaveValue('Ari');
  await page.getByRole('button', { name: /^Resume payment/ }).click();
  await simulator.getByRole('button', { name: 'Simulate failure' }).click();
  await expect(page.getByText('Payment failed. Please try again.')).toBeVisible();
  await expect(email).toHaveValue('ari@example.com');
  await page.getByRole('button', { name: /^Try again/ }).click();
  await simulator.getByRole('button', { name: 'Simulate delayed payment' }).click();
  await expect(page.getByText(/checking your payment/i)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/checking your payment/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
  await page.clock.fastForward(61_000);
  await expect(page.getByRole('button', { name: 'Check status' })).toBeVisible();
  await expect(page.getByRole('link', { name: host.supportEmail })).toBeVisible();
});
