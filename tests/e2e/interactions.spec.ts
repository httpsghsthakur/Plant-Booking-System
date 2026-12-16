import { test, expect } from '@playwright/test';

test('plant preferences, animated filters and mobile navigation', async ({ page, isMobile }) => {
  const plants = ['Chandler', 'Howard'].map((name, i) => ({
    id: name,
    slug: name,
    name,
    varietyCode: name,
    plantAge: '2 years',
    unitPricePaise: '10000',
    availableQty: i ? 0 : 20,
    minBookingQty: 1,
    maxBookingQty: 20,
    currentSeasonStatus: 'OPEN',
    bookable: !i,
  }));
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      json: {
        ok: true,
        data: path.endsWith('/plants')
          ? plants
          : path.endsWith('/auth/session')
            ? { authenticated: false }
            : {},
      },
    });
  });
  await page.goto('/plants');
  const cards = page.locator('.plant-card');
  await expect(cards).toHaveCount(2);
  const first = cards.first().locator('.plant-heart');
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  const saved = page.getByRole('switch', { name: /Saved/ });
  await saved.check();
  await expect(cards).toHaveCount(1);
  await saved.press('Space');
  await expect(cards).toHaveCount(2);
  const search = page.getByRole('searchbox');
  const width = await search.evaluate((el) => el.getBoundingClientRect().width);
  await search.fill('Howard');
  await expect(cards).toHaveCount(1);
  await expect.poll(() => search.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(width);
  await expect(page.locator('body')).toHaveJSProperty(
    'scrollWidth',
    await page.evaluate(() => document.documentElement.clientWidth),
  );
  if (isMobile) {
    const nav = page.locator('.mobile-tabs');
    const glider = nav.locator('.tab-glider');
    const previous = await glider.evaluate((el) => el.style.transform);
    await nav.locator('a[href="/"]').click();
    await expect.poll(() => glider.evaluate((el) => el.style.transform)).not.toBe(previous);
    await expect
      .poll(() =>
        nav.evaluate((el) => {
          const a = el.querySelector('a[aria-current] span')!.getBoundingClientRect();
          const b = el.querySelector('.tab-glider')!.getBoundingClientRect();
          return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        }),
      )
      .toBeLessThan(2);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(page.locator('dialog.origin-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/plants');
  await expect(first).toHaveCSS('animation-name', 'none');
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'false');
});

test('early release cancels the hold and a full hold submits exactly once', async ({ page }) => {
  let sent = 0;
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/cancellation-request')) sent++;
    const data = path.endsWith('/auth/session')
      ? {
          authenticated: true,
          user: {
            userId: 'test',
            customerId: 'customer',
            roles: ['CUSTOMER'],
            permissions: [],
            fullName: 'Grower',
            preferredLang: 'en',
            isStaff: false,
          },
        }
      : path.endsWith('/bookings/hold')
        ? {
            booking: {
              id: 'hold',
              publicReference: 'TEST',
              bookingStatus: 'AWAITING_ADVANCE',
              paymentStatus: 'UNPAID',
              fulfilmentStatus: 'NOT_STARTED',
              items: [],
              payments: [],
              documents: [],
              dispatches: [],
              season: {
                name: 'Sample',
                expectedDispatchStart: '2027-01-01',
                expectedDispatchEnd: '2027-01-31',
              },
            },
            paymentSummary: {
              totalPaise: '10000',
              outstandingPaise: '10000',
              paidPercent: 0,
              netVerifiedPaise: '0',
              pendingVerificationPaise: '0',
            },
          }
        : {};
    return route.fulfill({ json: { ok: true, data } });
  });
  await page.goto('/account/bookings/hold');
  const hold = page.locator('.hold-request');
  await expect(hold).toBeDisabled();
  await page.getByLabel('Request reason').fill('Sample request');
  await hold.click();
  await expect(hold).toHaveAttribute('data-holding', 'false');
  await page.waitForTimeout(1100);
  expect(sent).toBe(0);
  await hold.click({ delay: 1150 });
  await expect(page.getByText(/Cancellation request submitted/)).toBeVisible();
  expect(sent).toBe(1);
});

test('loading cards hand off to plants and pending actions show progress', async ({ page, isMobile }) => {
  let releasePlants!: () => void, releaseAlerts!: () => void;
  const plantGate = new Promise<void>((resolve) => {
    releasePlants = resolve;
  });
  const alertGate = new Promise<void>((resolve) => {
    releaseAlerts = resolve;
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/plants')) await plantGate;
    if (path.endsWith('/alerts/subscribe')) await alertGate;
    const data = path.endsWith('/plants')
      ? [
          {
            id: 'plant',
            slug: 'plant',
            name: 'Chandler',
            availableQty: 10,
            unitPricePaise: '10000',
            bookable: true,
          },
        ]
      : path.endsWith('/auth/session')
        ? { authenticated: false }
        : path.endsWith('/seasons')
          ? []
          : {};
    await route.fulfill({ json: { ok: true, data } });
  });
  await page.goto('/');
  await expect(page.locator('.plant-placeholder')).toHaveCount(3);
  releasePlants();
  const visual = page.locator('.tilting-plant');
  await expect(visual).toBeVisible();
  await expect(page.locator('.plant-placeholder')).toHaveCount(0);
  if (!isMobile) {
    const cta = page.locator('.magnetic');
    await cta.hover({ position: { x: 16, y: 14 } });
    await expect.poll(() => cta.evaluate((el) => el.style.translate)).not.toBe('');
    await visual.evaluate((el) => {
      for (const clientX of [40, 85])
        el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX }));
      if (!el.style.transform.includes('rotateY')) throw Error('No tilt');
    });
    await expect.poll(() => visual.evaluate((el) => el.style.transform)).toBe('');
  }
  await page.locator('#alert-email').fill('motion@example.test');
  const action = page.locator('.alerts button');
  await action.click();
  await expect(action).toHaveAttribute('aria-busy', 'true');
  await expect(action).toBeDisabled();
  releaseAlerts();
  await expect(action).toHaveAttribute('aria-busy', 'false');
  await expect(action).toBeEnabled();
});
