import { test, expect } from '@playwright/test';

// Google's brand verification needs a home page that describes the game and links this policy.
for (const [width, height] of [
  [1280, 720],
  [390, 844],
]) {
  test(`the home page describes the game and links the privacy policy at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: width!, height: height! });
    await page.goto('http://127.0.0.1:3000/');
    // Landscape shows it in the header; scrolling layouts show it in the footer.
    const notice = page.locator('.site-tagline:visible, .site-footer:visible');
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText('daily physics puzzle');
    await notice.getByRole('link', { name: 'Privacy', exact: true }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Signing in with Google' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
