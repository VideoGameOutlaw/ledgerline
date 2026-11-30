// Drives the built page in headless Chromium, checks behaviour, and with --shots writes docs/*.png.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const shots = process.argv.includes('--shots');
const errors = [];
const open = async (w, h, hash, opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url + (hash ? '#' + hash : ''));
  await page.waitForTimeout(400);
  return page;
};
const val = (page, r, c) => page.evaluate(([r, c]) => { const v = window.ledgerline.book.value(window.ledgerline.sheet, r, c); return v && typeof v === 'object' ? v.code : v; }, [r, c]);
const pos = (page, r, c) => page.evaluate(([r, c]) => { const g = window.ledgerline.grid, b = g.cellBox(r, c), o = g.canvas.getBoundingClientRect(); return [o.left + b.x + b.w / 2, o.top + b.y + b.h / 2]; }, [r, c]);
const click = async (page, r, c) => page.mouse.click(...(await pos(page, r, c)));

try {
  {
    const page = await open(1200, 800, 'blank');
    await page.keyboard.type('12'); await page.keyboard.press('Enter');
    await page.keyboard.type('30'); await page.keyboard.press('Tab');
    await page.keyboard.type('=su');
    assert.match(await page.locator('.ac').innerText(), /SUM/);
    await page.keyboard.press('Tab');
    assert.match(await page.locator('.ac').innerText(), /SUM\(number1/);
    await click(page, 0, 0);
    await page.keyboard.down('Shift'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Shift');
    await page.keyboard.type(')'); await page.keyboard.press('Enter');
    assert.equal(await val(page, 1, 1), 42, 'typed formula with pointed range');
    await page.keyboard.press('Control+z');
    assert.equal(await val(page, 1, 1), null);
    await page.keyboard.press('Control+y');
    assert.equal(await val(page, 1, 1), 42);
    // Fill handle continues 12, 30 to 48.
    await click(page, 0, 0); await page.keyboard.press('Shift+ArrowDown');
    const [x, y] = await pos(page, 1, 0), [, y2] = await pos(page, 4, 0);
    await page.mouse.move(x + 42, y + 11); await page.mouse.down(); await page.mouse.move(x, y2, { steps: 5 }); await page.mouse.up();
    assert.equal(await val(page, 2, 0), 48);
    // Clipboard events carry TSV in and HTML out.
    await click(page, 6, 3);
    await page.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'a\t5\nb\t=D8'); document.querySelector('.keys').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
    assert.equal(await val(page, 6, 4), 5); assert.equal(await val(page, 7, 4), 'b');
    const html = await page.evaluate(() => { const d = new DataTransfer(); document.querySelector('.keys').dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true })); return d.getData('text/html'); });
    assert.match(html, /<td[^>]*>a<\/td><td[^>]*>5<\/td>/);
    await page.keyboard.press('Control+Home'); await page.keyboard.press('Control+End');
    assert.equal(await page.locator('.namebox').inputValue(), 'E8');
    await page.locator('.namebox').fill('XFD1048576'); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.ledgerline.grid.active.r), 1048575);
    await page.keyboard.type('=PRIMECOUNT(1000000)'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.ledgerline.book.value(1, 1048575, 16383) === 78498, null, { timeout: 8000 });
    // A formula error keeps the editor open.
    await page.keyboard.press('Control+Home'); await page.keyboard.type('=1+'); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.ledgerline.editor.active), true);
    await page.keyboard.press('Escape');
    assert.equal(await val(page, 0, 0), 12);
    assert.equal(await page.locator('[role=grid]').getAttribute('aria-rowcount'), '1048576');
    const ms = await page.evaluate(async () => { const g = window.ledgerline.grid, out = []; for (let i = 0; i < 120; i++) { g.scrollTo((i % 7) * 30, i * 7919); const t = performance.now(); g.draw(); out.push(performance.now() - t); } return out.sort((a, b) => a - b)[108]; });
    console.log(`frame, 90th percentile, empty area of a million rows: ${ms.toFixed(2)} ms`);
    await page.close();
  }
  {
    const page = await open(1440, 900, 'sales');
    const ms = await page.evaluate(() => { const g = window.ledgerline.grid, out = []; for (let i = 0; i < 120; i++) { g.scrollTo(0, i * 211); const t = performance.now(); g.draw(); out.push(performance.now() - t); } return out.sort((a, b) => a - b)[108]; });
    console.log(`frame, 90th percentile, 1440x900 full of data: ${ms.toFixed(2)} ms (software rendering)`);
    assert.ok(ms < 50);
    for (const id of ['montecarlo', 'gradebook', 'gantt', 'life', 'mandelbrot', 'sales', 'plan', 'wave', 'loan']) {
      await page.locator('.top select').selectOption(id); await page.waitForTimeout(350);
      
    }
    await page.locator('.top select').selectOption('plan');
    await page.getByRole('button', { name: 'Data' }).click(); await page.getByRole('menuitem', { name: /Solver/ }).click();
    await page.locator('.side .act').click();
    assert.match(await page.locator('.say').innerText(), /Optimal/);
    await page.close();
  }
  {
    const page = await open(390, 844, 'gradebook', { deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390, 'no horizontal page scroll');
    if (shots) { await page.evaluate(() => window.ledgerline.select({ r1: 7, c1: 2, r2: 7, c2: 2 })); await page.waitForTimeout(200); await page.screenshot({ path: 'docs/mobile.png' }); }
    await page.close();
  }
  if (shots) {
    const hero = await open(1440, 900, 'loan');
    await hero.evaluate(() => window.ledgerline.select({ r1: 13, c1: 5, r2: 13, c2: 5 }));
    await hero.waitForTimeout(300);
    await hero.screenshot({ path: 'docs/hero.png' });
    const wave = await open(1440, 900, 'wave');
    await wave.getByRole('button', { name: 'Recalculation' }).click();
    await wave.evaluate(() => { window.ledgerline.grid.scrollTo(0, 0); window.ledgerline.book.set(1, 3, 26, '0'); });
    await wave.waitForTimeout(1500);
    await wave.evaluate(() => window.ledgerline.book.set(1, 3, 26, '1'));
    await wave.waitForTimeout(650);
    await wave.screenshot({ path: 'docs/recalculation.png' });
  }
  assert.deepEqual(errors, []);
  console.log('browser checks passed');
} finally {
  await browser.close();
  await new Promise(r => server.httpServer.close(r));
}
