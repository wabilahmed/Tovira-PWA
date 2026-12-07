import { test, expect, type Page } from '@playwright/test';

/**
 * [P98 · owner, Prompt 93, 7 Dec] In a real browser: the lighter headings, the cuts and the /install guide.
 *  - A. the hero h1 paints at weight 500 and reaches 96px on a wide screen (never more); section h2s and the scene's
 *    statement lines paint at 500; the game page's headline too;
 *  - D2. no sideways scrolling and no clipped headline at 360, 390, 768 and 1440px, on the landing and on /install;
 *  - D4. no gap where "What Tovira does" was;
 *  - D5. nothing shifts as the pages load;
 *  - D6. the /install tabs work by keyboard, and each picture is readable at 390px (one step per row; four side by side
 *    on desktop);
 *  - C1. the tab for the visitor's device opens first; "Install Tovira" shows only when the browser offers its prompt;
 *  - C3. the landing's third question draws the steps for the visitor's device when opened.
 * The scene's five stops in both directions and reduced motion are landing-usecases.spec.ts, unchanged (D1, D3).
 * Saves the owner's screenshots when P98_SHOTS is set.
 */
const SHOTS = process.env.P98_SHOTS;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';

async function quiet(page: Page): Promise<void> {
  await page.route('**/api/**', (route) => route.fulfill({ status: 204, body: '' }));
}
const noSideScroll = async (page: Page, what: string) => {
  const { scrollW, clientW } = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth }));
  expect(scrollW, `sideways scroll ${what}`).toBeLessThanOrEqual(clientW);
};
/** Every line box of an element is inside the viewport's width, and nothing cuts the element's own content. */
const whole = async (page: Page, sel: string, what: string) => {
  const r = await page.locator(sel).first().evaluate((el) => {
    const range = document.createRange(); range.selectNodeContents(el);
    const rects = [...range.getClientRects()];
    return { left: Math.min(...rects.map((x) => x.left)), right: Math.max(...rects.map((x) => x.right)), vw: document.documentElement.clientWidth, cut: el.scrollWidth > el.clientWidth + 1 };
  });
  expect(r.left, `${what}: left edge`).toBeGreaterThanOrEqual(0);
  expect(r.right, `${what}: right edge`).toBeLessThanOrEqual(r.vw);
  expect(r.cut, `${what}: clipped`).toBe(false);
};

test('A: headings paint at weight 500; the hero reaches 96px on a wide screen and no more; the app-facing sizes hold', async ({ page }) => {
  await quiet(page);
  const font = (sel: string) => page.locator(sel).first().evaluate((el) => { const c = getComputedStyle(el); return { w: c.fontWeight, size: parseFloat(c.fontSize), lh: parseFloat(c.lineHeight), ls: parseFloat(c.letterSpacing) }; });
  for (const [width, size] of [[360, 38], [390, 38], [1440, 95.04], [1920, 96], [2560, 96]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const h1 = await font('#b1 h1');
    expect(h1.w, `${width}`).toBe('500');
    expect(h1.size, `${width}`).toBeCloseTo(size, 1);
    expect(h1.lh / h1.size, `${width} line height ratio`).toBeCloseTo(1.02, 2);
    expect(h1.ls / h1.size, `${width} letter spacing ratio`).toBeCloseTo(-0.045, 3);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' }); // the stacked page: every heading is laid out
  await page.goto('/');
  for (const h of await page.locator('main h2').all()) expect(await h.evaluate((el) => getComputedStyle(el).fontWeight), await h.textContent() ?? '').toBe('500');
  expect(await page.locator('main h2').count()).toBe(7);
  for (const c of await page.locator('.cap').all()) expect(await c.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('500');
  expect((await font('#missed-h')).size).toBe(52);
  expect((await font('#b2 .cap')).size).toBe(44);
  for (const path of ['/game/', '/game/property/']) {
    await page.goto(path);
    expect((await font('.g-h1')).w, path).toBe('500');
    expect((await font('.g-close p')).w, path).toBe('500');
  }
  await page.goto('/install/');
  expect((await font('h1')).w).toBe('500');
  expect((await font('#why-h')).w).toBe('500');
});

for (const width of [360, 390, 768, 1440]) {
  test(`D2 ${width}px: no sideways scrolling and no clipped headline, on the landing and on /install`, async ({ page }) => {
    await quiet(page);
    const height = width < 500 ? 780 : 900;
    await page.setViewportSize({ width, height });
    // the landing with the scene running: the hero as it first paints, whole and below the header
    await page.goto('/');
    await page.waitForFunction(() => (window as unknown as { __tovScene?: boolean }).__tovScene === true);
    await noSideScroll(page, `landing ${width}`);
    await whole(page, '#b1 h1', `hero ${width}`);
    const hero = await page.locator('#b1').evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight, bar: document.querySelector('.bar')!.getBoundingClientRect().bottom }; });
    expect(hero.top, 'the hero starts below the header').toBeGreaterThanOrEqual(hero.bar - 1);
    expect(hero.bottom, 'the hero ends on screen').toBeLessThanOrEqual(hero.vh);
    // the whole page, stacked: every heading whole, nothing wider than the screen
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await noSideScroll(page, `stacked landing ${width}`);
    for (const id of ['missed-h', 'different-h', 'how-h', 'trust-h', 'pricing-h', 'faq-h', 'start-h']) await whole(page, `#${id}`, `${id} ${width}`);
    await page.locator('details[data-install-q] summary').click();
    await expect(page.locator('[data-install-strip] ol')).toBeVisible();
    await noSideScroll(page, `landing with the steps open ${width}`);
    // /install, every tab
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/install/');
    await whole(page, 'h1', `/install h1 ${width}`);
    for (const t of ['iphone', 'android', 'computer']) {
      await page.locator(`[data-tab="${t}"]`).click();
      await noSideScroll(page, `/install ${t} ${width}`);
      for (const li of await page.locator(`[data-panel="${t}"] li`).all()) {
        const b = (await li.boundingBox())!;
        expect(b.x, `${t} step inside the page`).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(width);
      }
    }
  });
}

test('D4: no gap where "What Tovira does" was: the privacy section starts where the three steps end', async ({ page }) => {
  await quiet(page);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const gap = await page.evaluate(() => document.getElementById('privacy')!.getBoundingClientRect().top - document.getElementById('how')!.getBoundingClientRect().bottom);
    expect(Math.abs(gap), `${width}`).toBeLessThan(1);
    await expect(page.getByText('What Tovira does')).toHaveCount(0);
    // three statements: one row on desktop, one column on phones
    const tops = await page.locator('#different-h').locator('xpath=ancestor::section').locator('.t2-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(tops).toHaveLength(3);
    expect(new Set(tops).size, `${width}`).toBe(width === 1440 ? 1 : 3);
  }
});

test('D5: nothing shifts while the landing or /install loads, or when the tab for the device opens', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as { hadRecentInput: boolean; value: number }[]) if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
  });
  await quiet(page);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const path of ['/', '/install/']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(600);
      expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls), `${path} ${width}`).toBeLessThan(0.01);
    }
  }
});

test('D6 keyboard: the /install tabs are reached with Tab, moved with the arrow keys, and show their steps', async ({ page }) => {
  await quiet(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/install/');
  const open = () => page.locator('[role="tab"][aria-selected="true"]').getAttribute('data-tab');
  expect(await open()).toBe('computer'); // a desktop browser
  // Tab reaches each of the three tabs in turn (after the header's links)
  const order: string[] = [];
  for (let i = 0; i < 12 && order.length < 3; i++) { await page.keyboard.press('Tab'); const t = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.tab ?? ''); if (t) order.push(t); }
  expect(order).toEqual(['iphone', 'android', 'computer']);
  // the focused tab shows a visible outline
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe('none');
  await page.keyboard.press('ArrowLeft');
  expect(await open()).toBe('android');
  expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.tab)).toBe('android');
  await expect(page.locator('[data-panel="android"]')).toBeVisible();
  await expect(page.locator('[data-panel="computer"]')).toBeHidden();
  await page.keyboard.press('Home');
  expect(await open()).toBe('iphone');
  await page.keyboard.press('End');
  expect(await open()).toBe('computer');
  await page.keyboard.press('ArrowRight');
  expect(await open()).toBe('iphone');
  await page.locator('[data-tab="android"]').focus();
  await page.keyboard.press('Enter');
  expect(await open()).toBe('android');
  await expect(page.locator('[data-panel="android"] li')).toHaveCount(4);
});

test('D6 pictures: at 390px one step per row, each picture large enough to read; on desktop four side by side', async ({ page }) => {
  await quiet(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/install/');
  for (const t of ['iphone', 'android', 'computer']) {
    await page.locator(`[data-tab="${t}"]`).click();
    const items = await page.locator(`[data-panel="${t}"] li`).evaluateAll((els) => els.map((li) => {
      const svg = li.querySelector('svg')!; const cap = li.querySelector('figcaption')!;
      const s = svg.getBoundingClientRect(); const c = cap.getBoundingClientRect(); const l = li.getBoundingClientRect();
      const texts = [...svg.querySelectorAll('text')].map((x) => x.getBoundingClientRect().height);
      const stroke = getComputedStyle(svg.querySelector('rect, path')!).vectorEffect;
      return { left: Math.round(l.left), width: s.width, picBottom: s.bottom, capTop: c.top, capSize: parseFloat(getComputedStyle(cap).fontSize), minText: texts.length ? Math.min(...texts) : null, stroke };
    }));
    expect(items.length, t).toBe(t === 'computer' ? 3 : 4);
    expect(new Set(items.map((i) => i.left)).size, `${t}: one column`).toBe(1);
    for (const i of items) {
      expect(i.width, `${t}: picture width`).toBeGreaterThanOrEqual(280);
      expect(i.capTop, `${t}: the picture is above its caption`).toBeGreaterThanOrEqual(i.picBottom);
      expect(i.capSize).toBeGreaterThanOrEqual(16);
      if (i.minText !== null) expect(i.minText, `${t}: words in the picture`).toBeGreaterThanOrEqual(14);
      expect(i.stroke).toBe('non-scaling-stroke'); // the 2px ink line stays 2px at any size
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/install/');
  for (const [t, n] of [['iphone', 4], ['android', 4], ['computer', 3]] as const) {
    await page.locator(`[data-tab="${t}"]`).click();
    const boxes = await page.locator(`[data-panel="${t}"] li`).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left) }; }));
    expect(new Set(boxes.map((b) => b.top)).size, `${t}: one row`).toBe(1);
    expect(new Set(boxes.map((b) => b.left)).size, `${t}: side by side`).toBe(n);
  }
});

test('C1: the tab for the visitor\'s device opens first, and the install button shows only when the browser offers its prompt', async ({ browser }) => {
  for (const [ua, want] of [[IPHONE_UA, 'iphone'], [ANDROID_UA, 'android']] as const) {
    const ctx = await browser.newContext({ userAgent: ua, viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await quiet(page);
    await page.goto('/install/');
    expect(await page.locator('[role="tab"][aria-selected="true"]').getAttribute('data-tab')).toBe(want);
    await expect(page.locator(`[data-panel="${want}"]`)).toBeVisible();
    for (const t of ['iPhone', 'Android', 'Computer']) await expect(page.getByRole('tab', { name: t })).toBeVisible(); // all three stay reachable
    await expect(page.locator('[data-install]')).toHaveCount(0); // no prompt offered: only the steps
    if (want === 'android') {
      await page.evaluate(() => {
        const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void> };
        e.prompt = () => { (window as unknown as { __prompted: number }).__prompted = ((window as unknown as { __prompted?: number }).__prompted ?? 0) + 1; return Promise.resolve(); };
        window.dispatchEvent(e);
      });
      const go = page.locator('[data-panel="android"] [data-install]');
      await expect(go).toBeVisible();
      await expect(go).toHaveText('Install Tovira');
      const look = await go.evaluate((el) => { const c = getComputedStyle(el); return { bg: c.backgroundColor, color: c.color, radius: parseFloat(c.borderTopLeftRadius), h: el.getBoundingClientRect().height, above: el.getBoundingClientRect().bottom <= el.parentElement!.querySelector('.in-steps')!.getBoundingClientRect().top }; });
      expect(look.bg).toBe('rgb(10, 10, 10)');
      expect(look.color).toBe('rgb(255, 255, 255)');
      expect(look.radius).toBeGreaterThan(20);
      expect(look.h).toBeGreaterThanOrEqual(44);
      expect(look.above).toBe(true);
      await go.click();
      expect(await page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(1);
      await expect(page.locator('[data-install]')).toHaveCount(0);
    }
    await ctx.close();
  }
});

test('without JavaScript /install shows all three lists, each under its name', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto('/install/');
  for (const n of ['iPhone', 'Android', 'Computer']) await expect(page.getByRole('heading', { name: n, exact: true })).toBeVisible();
  await expect(page.locator('ol.in-steps li:visible')).toHaveCount(11);
  await expect(page.locator('[role="tablist"]')).toBeHidden();
  await ctx.close();
});

test('C3: the landing\'s third question draws the steps for the visitor\'s device, and links to the guide; the footer links it too', async ({ browser }) => {
  for (const [ua, dev, n] of [[IPHONE_UA, 'iphone', 4], [undefined, 'computer', 3]] as const) {
    const ctx = await browser.newContext({ ...(ua ? { userAgent: ua } : {}), viewport: ua ? { width: 390, height: 844 } : { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await quiet(page);
    const asked: string[] = [];
    page.on('request', (r) => { if (/install-steps/.test(r.url())) asked.push(r.url()); });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    expect(asked, 'the pictures are not fetched until the question is opened').toEqual([]);
    const q = page.locator('details[data-install-q]');
    await q.locator('summary').click();
    await expect(q.locator('p').first()).toHaveText('Yes. Add it to your home screen and it opens like any other app.'); // the iPhone steps add a note line below
    await expect(q.locator(`ol[data-steps="${dev}"] li`)).toHaveCount(n);
    await expect(q.locator('ol li svg[role="img"]').first()).toBeVisible();
    expect(asked.length).toBe(1);
    const link = q.getByRole('link', { name: 'See the full guide' });
    expect(await link.getAttribute('href')).toBe('/install');
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if (SHOTS) await q.screenshot({ path: `${SHOTS}/landing-question-${ua ? 390 : 1440}.png` });
    expect(await page.locator('footer .foot-links a').first().getAttribute('href')).toBe('/install');
    await page.locator('footer .foot-links a').first().click();
    await expect(page.locator('h1')).toHaveText('Put Tovira on your home screen');
    await ctx.close();
  }
});

test('screenshots for the owner: the landing, /install on each tab and /game, at 390 and 1440', async ({ browser }) => {
  test.skip(!SHOTS, 'set P98_SHOTS to save them');
  for (const width of [390, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: width === 390 ? 2 : 1, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await quiet(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `${SHOTS}/landing-${width}-full.png`, fullPage: true });
    await page.goto('/install/');
    for (const t of ['iphone', 'android', 'computer']) { await page.locator(`[data-tab="${t}"]`).click(); await page.screenshot({ path: `${SHOTS}/install-${t}-${width}.png`, fullPage: true }); }
    await page.goto('/game/');
    await page.screenshot({ path: `${SHOTS}/game-${width}.png`, fullPage: true });
    await ctx.close();
    const moving = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: width === 390 ? 2 : 1 });
    const hero = await moving.newPage();
    await quiet(hero);
    await hero.goto('/');
    await hero.waitForTimeout(1200);
    await hero.screenshot({ path: `${SHOTS}/landing-${width}-hero.png` });
    await moving.close();
  }
});
