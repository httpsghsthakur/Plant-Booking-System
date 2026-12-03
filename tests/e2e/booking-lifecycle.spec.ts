import { test, expect } from '@playwright/test';

test.describe('Kishtwar Gold Nuts LLP — Public & Bilingual Smoke', () => {
  test('homepage renders and switches between English and Hindi', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Kishtwar Gold Nuts LLP').first()).toBeVisible();

    const langBtn = page.getByRole('button', { name: 'Switch Language' });
    await langBtn.click();
    await expect(page.getByText('किश्तवाड़ गोल्ड नट्स एलएलपी').first()).toBeVisible();
  });

  test('unauthenticated user is redirected away from admin portal', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login/);
  });
});
