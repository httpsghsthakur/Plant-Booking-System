import { expect, test } from '@playwright/test';

test('checkout policy checkbox stays square and usable beside wrapping policy text', async ({ page }) => {
  await page.route('**/api/v1/auth/session', route => route.fulfill({
    json: { ok: true, data: { authenticated: true, user: {
      userId: 'test-user', customerId: 'test-customer', email: 'test@example.test', fullName: 'Test User',
      roles: ['CUSTOMER'], permissions: [], isStaff: false, preferredLang: 'en',
    } } },
  }));
  await page.route('**/api/v1/plants', route => route.fulfill({
    json: { ok: true, data: [{
      id: 'test', name: 'Test plant', nameHi: 'पौधा', varietyCode: 'TEST', availableQty: 10,
      unitPricePaise: '1000', minBookingQty: 1, maxBookingQty: 10, currentSeasonId: 'season',
      currentSeasonName: 'Test season', currentSeasonStatus: 'OPEN', bookable: true,
    }] },
  }));
  await page.route('**/api/v1/policies/current', route => route.fulfill({
    json: { ok: true, data: { id: 'policy', versionCode: 'v2.0-2026', title: 'Booking policy' } },
  }));
  await page.goto('/booking/checkout?variety=test');
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await next.click();
  await page.locator('select').filter({ has: page.locator('option[value="SELF_PICKUP"]') }).selectOption('SELF_PICKUP');
  await page.locator('input[type="tel"][required]:visible').fill('9000000000');
  await next.click();

  const checkbox = page.locator('#checkout-policy');
  await expect(checkbox).toBeVisible();
  const box = await checkbox.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(18);
  expect(box?.width).toBe(box?.height);
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await expect(checkbox).toBeChecked();
  await checkbox.press('Space');
  await expect(checkbox).not.toBeChecked();
});
