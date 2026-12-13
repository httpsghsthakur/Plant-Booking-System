import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const server = await preview({
  preview: {
    host: '127.0.0.1',
    port: 5188,
    strictPort: true,
    proxy: { '/api': { target: process.env.QA_API || 'http://127.0.0.1:3000' } },
  },
  logLevel: 'silent',
});

let browser;
try {
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await page.addInitScript(() => {
    window.paintMetrics = { lcp: 0, cls: 0 };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.paintMetrics.lcp = entry.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.paintMetrics.cls += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  page.on('pageerror', (e) => console.error(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) console.error(m.text());
  });
  mkdirSync('screenshots', { recursive: true });
  for (const [name, path] of Object.entries({
    home: '/',
    catalogue: '/plants',
    login: '/login',
    register: '/register',
    contact: '/contact',
    policies: '/policies',
    forgot: '/forgot-password',
    verify: '/verify-email',
    document: '/verify-document/invalid',
    plant: process.env.QA_PLANT || '/plants/unknown',
    hindi: '/',
  })) {
    if (name === 'hindi') await page.locator('.mast select').selectOption('hi');
    await page.goto('http://127.0.0.1:5188' + path, { waitUntil: 'networkidle', timeout: 90000 });
    await page.evaluate(() => document.fonts.ready);
    if (name === 'home') await page.waitForTimeout(1000);
    if (name === 'home') console.log('Desktop local paint', await page.evaluate(() => window.paintMetrics));
    console.log(name, await page.title(), (await page.locator('main').innerText({ timeout: 5000 })).slice(0, 75));
    for (const width of [1440, 1280, 1920, 1024, 768, 430, 390, 375, 320]) {
      await page.setViewportSize({ width, height: width > 760 ? 960 : 844 });
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (extra > 0) console.error(name, width, 'overflow', extra);
      if (width === 1440 || width === 390)
        await page.screenshot({
          path: 'screenshots/' + name + '-' + width + '.png',
          fullPage: true,
          animations: 'disabled',
        });
    }
    if (name === 'catalogue' && process.env.QA_PLANT) {
      const cards = page.locator('.plant-list article');
      const before = await cards.count();
      const name = await cards.first().locator('h3').innerText();
      await page.getByRole('searchbox').fill(name.trim());
      console.log('Search results', before, await cards.count());
      await page.getByRole('searchbox').clear();
      await page.locator('.filters select').selectOption('price');
      await page.locator('.filters input[type=checkbox]').check();
      console.log('Price order, bookable only', await cards.locator('p').allTextContents());
    }
  }
  await page.context().setOffline(true);
  await page.locator('[role=status]').filter({ hasText: 'इंटरनेट' }).waitFor({ timeout: 5000 });
  console.log('Offline notice visible');
  await page.context().setOffline(false);
} finally {
  await browser?.close();
  await server.httpServer.close();
}
