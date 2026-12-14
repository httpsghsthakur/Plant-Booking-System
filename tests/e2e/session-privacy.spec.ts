import { expect, test } from '@playwright/test';

test('logout clears private views and drafts across tabs', async ({ page, context }) => {
  let active = true;
  const user = {
    userId: 'fixture', customerId: 'test', email: 'tester@example.test', fullName: 'Test Grower',
    roles: ['CUSTOMER'], permissions: [], isStaff: false, preferredLang: 'en',
  };
  await context.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/logout')) active = false;
    const data = path.endsWith('/auth/session') ? { authenticated: active, user: active ? user : null } : path.endsWith('/plants') ? [{ id: 'fixture', name: 'Plant', minBookingQty: 1, maxBookingQty: 2, unitPricePaise: '1000', currentSeasonStatus: 'OPEN', availableQty: 2 }] : null;
    return route.fulfill({ json: { ok: true, data } });
  });
  await page.goto('/booking/checkout');
  const other = await context.newPage();
  await other.goto('/booking/checkout');
  await expect(other.locator('#checkout-policy')).toBeAttached();
  await expect(page.locator('#checkout-policy')).toBeAttached();
  await other.evaluate(() => sessionStorage.setItem('kgn:selection:fixture', 'draft'));
  await expect.poll(() => other.evaluate(() => sessionStorage.getItem('kgn_user_cache'))).toBeNull();
  const logout = page.getByRole('button', { name: 'Logout' }).first();
  if (!(await logout.isVisible())) {
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    if (await menu.isVisible()) await menu.click();
  }
  const revoked = page.waitForResponse(response => response.url().endsWith('/auth/logout'));
  await logout.click();
  await revoked;
  await expect(other).toHaveURL(/\/login/);
  await expect.poll(() => other.evaluate(() => sessionStorage.getItem('kgn:selection:fixture'))).toBeNull();
  expect(active).toBe(false);
});
