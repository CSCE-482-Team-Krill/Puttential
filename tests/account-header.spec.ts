import { test, expect } from '@playwright/test';

test('the header shows sign-in status and opens the account card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('http://127.0.0.1:3000/');
  const chip = page.locator('.site-header .account-chip');
  await expect(chip).toHaveText('Log in');
  await expect(page.locator('.nav-signed-in-dot')).toHaveCount(0);
  await chip.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Account');
  // Narrow screens keep the header compact; the chip is hidden there.
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(chip).toBeHidden();
});
