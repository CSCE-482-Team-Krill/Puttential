import { test, expect } from '@playwright/test';

// Google's brand verification needs a home page that describes the game and links this policy.
test('the home page describes the game and links the privacy policy', async ({ page }) => {
  await page.goto('http://127.0.0.1:3000/');
  const footer = page.getByRole('contentinfo');
  await expect(footer).toContainText('daily physics puzzle');
  await footer.getByRole('link', { name: 'Privacy', exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Signing in with Google' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
