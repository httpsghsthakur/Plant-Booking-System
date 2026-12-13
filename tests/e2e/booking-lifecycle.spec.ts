import { test, expect } from '@playwright/test';

test.describe('Kishtwar Gold Nuts LLP — Public & Bilingual Smoke', () => {
  test('homepage renders and switches between English and Hindi', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Kishtwar Gold Nuts LLP').first()).toBeVisible();

    await page.getByRole('combobox', { name: 'Select language' }).selectOption('hi');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(page.getByText('किश्तवाड़ गोल्ड नट्स एलएलपी').first()).toBeVisible();
  });

  test('protected booking preserves selected quantity', async ({ page }) => {
    await page.goto('/booking/checkout?variety=test&qty=12');
    await expect(page).toHaveURL(/\/login\?redirect=/);
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/booking/checkout?variety=test&qty=12');
  });
  test('navigation via keyboard', async ({ page }) => {
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    if (await menu.isVisible()) {
      await menu.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(menu).toBeFocused();
    }
    await page.getByRole('link', { name: 'Explore plants', exact: true }).first().press('Enter');
    await expect(page.getByRole('searchbox')).toBeVisible();
  });
  test('unauthenticated user is redirected away from admin portal', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login/);
  });
});
