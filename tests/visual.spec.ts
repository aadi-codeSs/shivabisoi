import { test, expect, type Page } from '@playwright/test';
import demoEvents from '../fixtures/demo-events.json';

const ink = 'rgb(18, 19, 21)';
const paper = 'rgb(247, 247, 244)';

function withinPixel(actual: number, target: number) {
  expect(Math.abs(actual - target), `Expected ${target}px, measured ${actual}px`).toBeLessThanOrEqual(1);
}

test('A14 · opening typography, cold mobile images and editorial grid', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const viewports = [
    { width: 390, height: 844, headline: 50.7, statement: 23.4, gutter: 24, columns: 1 },
    { width: 360, height: 800, gutter: 24, columns: 1 },
    { width: 768, height: 900, headline: 72, statement: 36, gutter: 48, columns: 2 },
    { width: 1024, height: 900, headline: 120, statement: 52, gutter: 80, columns: 4 },
    { width: 1280, height: 720, headline: 120, statement: 52, gutter: 80, columns: 4 },
    { width: 1440, height: 900, headline: 120, statement: 52, gutter: 80, columns: 4 },
    { width: 1920, height: 900, headline: 120, statement: 52, gutter: 80, columns: 4 },
  ];
  for (const size of viewports) {
    await test.step(`${size.width} × ${size.height}`, async () => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto('/');
      await page.evaluate(() => document.fonts.ready);
      if (size.width === 390) {
        const photos = page.locator('img.collage');
        await expect(photos).toHaveCount(5);
        await photos.evaluateAll((images) => Promise.all(images.map((img) => (img as HTMLImageElement).decode())));
        await expect(photos.first()).toHaveCSS('filter', /grayscale\(1\)/);
      }
      const layout = await page.evaluate(() => {
        const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
        const box = (selector: string) => find(selector).getBoundingClientRect();
        const font = (selector: string) => parseFloat(getComputedStyle(find(selector)).fontSize);
        const wordmark = box('.masthead .wordmark');
        const lines = Array.from(document.querySelectorAll('.opening h1 > span'), (line) => {
          const rect = line.getBoundingClientRect();
          return { top: rect.top, height: rect.height, overflow: line.scrollWidth - line.clientWidth };
        });
        const cells = Array.from(document.querySelectorAll('.characteristic'), (cell) => {
          const heading = cell.querySelector('h3')!;
          return {
            x: cell.getBoundingClientRect().x,
            headingTop: heading.getBoundingClientRect().top,
            paragraphTop: cell.querySelector('p')!.getBoundingClientRect().top,
            overflow: heading.scrollWidth - heading.clientWidth,
          };
        });
        return {
          lines, cells, headline: font('.opening h1'), statement: font('.about-statement'),
          gridGutter: box('.characteristics').left, listingGutter: box('.event-list').left,
          heading: font('.characteristic h3'), card: font('.event-card h3'), body: font('.characteristic p'),
          masthead: box('.masthead').height, wordmarkY: wordmark.y + wordmark.height / 2,
          columnGap: parseFloat(getComputedStyle(find('.characteristics')).columnGap),
          labelInset: box('.expectations h2').top - box('.expectations').top,
          ruleGap: box('.characteristics').top - box('.expectations h2').bottom,
          titleInset: cells[0].headingTop - box('.characteristics').top,
        };
      });

      if (size.headline) withinPixel(layout.headline, size.headline);
      if (size.statement) withinPixel(layout.statement, size.statement);
      expect(layout.lines).toHaveLength(2);
      withinPixel(layout.lines[1].top - layout.lines[0].top, layout.headline * 1.1);
      for (const line of layout.lines) {
        expect(line.height).toBeLessThanOrEqual(layout.headline * 1.1 + 1);
        expect(line.overflow).toBeLessThanOrEqual(1);
      }
      withinPixel(layout.gridGutter, size.gutter);
      withinPixel(layout.listingGutter, size.gutter);
      withinPixel(layout.heading, size.width === 1920 ? 32 : 24);
      withinPixel(layout.card, layout.heading);
      withinPixel(layout.body, size.width === 1920 ? 18 : 16);
      expect(new Set(layout.cells.map((cell) => cell.x)).size).toBe(size.columns);
      for (const cell of layout.cells) expect(cell.overflow).toBeLessThanOrEqual(1);
      if (size.columns === 4) {
        const first = layout.cells[0];
        for (const cell of layout.cells) {
          withinPixel(cell.headingTop, first.headingTop);
          withinPixel(cell.paragraphTop, first.paragraphTop);
        }
      }
      if (size.width === 1024) withinPixel(layout.columnGap, 40);
      if (size.width === 1280) {
        withinPixel(layout.masthead, 124);
        withinPixel(layout.wordmarkY, 62);
        withinPixel(layout.columnGap, 80);
        withinPixel(layout.labelInset, 120);
        withinPixel(layout.ruleGap, 180);
        withinPixel(layout.titleInset, 64);
        await expect(page.locator('.opening')).toHaveCSS('background-color', ink);
        await expect(page.locator('.menu-toggle')).toHaveCSS('font-size', '16px');
        await expect(page.locator('.events-jump')).toHaveCSS('font-size', '18px');
      }
    });
  }
});

test('A15 · wheel reversal, scroll-linked portrait and live reduced-motion switch', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const html = page.locator('html');
  const composition = page.locator('.about-composition');
  const portrait = page.locator('img.portrait');
  await expect(html).toHaveClass(/\blenis\b/);
  await page.mouse.wheel(0, 650);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(30);
  await page.mouse.wheel(0, -900);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(2);
  await expect(html).not.toHaveClass(/lenis-scrolling/);

  await expect(composition).toHaveCSS('position', 'sticky');
  const track = page.locator('.portrait-track');
  const revealAt = (fraction: number) => track.evaluate((element, fraction) => {
    const rect = element.getBoundingClientRect();
    const distance = rect.height - element.querySelector('.about-composition')!.getBoundingClientRect().height;
    window.scrollTo({ top: rect.top + scrollY + distance * fraction, behavior: 'instant' });
  }, fraction);
  const portraitWidth = () => portrait.evaluate((image) => image.getBoundingClientRect().width);
  await revealAt(0);
  await expect.poll(() => portrait.evaluate((img) => Number(getComputedStyle(img).opacity))).toBeLessThan(0.1);
  const small = await portraitWidth();
  await revealAt(1);
  await expect.poll(portraitWidth).toBeGreaterThan(small * 2);
  const large = await portraitWidth();
  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await portrait.evaluate((img: HTMLImageElement) => img.decode());
    await page.screenshot({ path: 'docs/screenshots/portrait-desktop.png', animations: 'disabled' });
  }
  await revealAt(0.5);
  await expect.poll(portraitWidth).toBeLessThan(large - 1);
  expect(await portraitWidth()).toBeGreaterThan(small + 1);
  await revealAt(0);
  await expect.poll(portraitWidth).toBeLessThanOrEqual(small + 1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(html).not.toHaveClass(/\blenis\b/);
  await expect(composition).not.toHaveCSS('position', 'sticky');
  await expect(portrait).toHaveCSS('opacity', '1');
  const statement = await page.locator('.about-statement').boundingBox();
  const image = await portrait.boundingBox();
  expect(statement!.y + statement!.height).toBeLessThanOrEqual(image!.y);
  expect(image!.y + image!.height).toBeLessThanOrEqual((await page.locator('.about-bio').boundingBox())!.y);
});

async function checkBookingPage(page: Page, title: string, mobile: boolean) {
  const heading = page.getByRole('heading', { name: title, level: 1 });
  await expect(heading).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const pay = page.getByRole('button', { name: /^Pay / });
  await expect(pay).toBeEnabled();
  await expect(page.locator('html')).not.toHaveClass(/\blenis\b/);
  await expect(page.locator('.masthead').getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/#events');
  await expect(pay).toHaveCSS('background-color', ink);
  await expect(pay).toHaveCSS('color', paper);
  await expect(heading).toHaveCSS('font-family', /Marcellus/);
  await expect(page.locator('.field input').first()).toHaveCSS('font-family', /Manrope/);
  withinPixel(await heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), mobile ? 36 : 52);
  withinPixel((await pay.boundingBox())!.height, 52);
  if (title === demoEvents[0].title) {
    await expect(pay).toBeInViewport({ ratio: 0.99 });
    if (!mobile && process.env.CAPTURE_SCREENSHOTS === '1') {
      await page.locator('.event-cover img').evaluate((img: HTMLImageElement) => img.decode());
      await page.screenshot({ path: 'docs/screenshots/event-desktop.png', animations: 'disabled' });
    }
  }
}

test('A16 · direct and homepage bookings share type and palette, with native scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const event of demoEvents) {
    await page.goto('/' + event.slug);
    await checkBookingPage(page, event.title, true);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/#events');
  for (const event of demoEvents) {
    await expect(page.locator('html')).toHaveClass(/\blenis\b/);
    const card = page.locator('#events').getByRole('link', { name: new RegExp(event.title) });
    await expect(card).toBeInViewport();
    await card.click();
    await checkBookingPage(page, event.title, false);
    await page.goBack();
    await expect(page).toHaveURL(/\/#events$/);
    await expect(card).toBeInViewport();
  }
});
