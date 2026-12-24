import { test, expect } from '../../support/fixtures.js';

/**
 * `$router.isNavigating` and `$router.pendingRoute` read from a template, as an
 * application-wide progress indicator does.
 */
test.describe('navigation in progress', () => {
  test.beforeEach(async ({ app, page }) => {
    await app.open('routing');
    await expect(page.getByTestId('page-home')).toBeVisible();
    await expect(page.getByTestId('nav-progress')).toHaveCount(0);
  });

  test('shows while a guard decides, and goes away once the page is there', async ({ page }) => {
    await page.getByTestId('nav-slow').click();

    await expect(page.getByTestId('nav-progress')).toHaveText('Loading Dashboard');
    await expect(page.getByTestId('page-home')).toBeVisible();

    await expect(page.getByTestId('page-dashboard')).toBeVisible();
    await expect(page.getByTestId('nav-progress')).toHaveCount(0);
  });

  test('goes away when the guard refuses', async ({ page }) => {
    await page.getByTestId('nav-slow-denied').click();

    await expect(page.getByTestId('nav-progress')).toBeVisible();
    await expect(page.getByTestId('nav-progress')).toHaveCount(0);
    await expect(page.getByTestId('page-home')).toBeVisible();
    await expect(page).not.toHaveURL(/slow/);
  });

  test('goes away when another navigation supersedes the slow one', async ({ page }) => {
    await page.getByTestId('nav-slow').click();
    await expect(page.getByTestId('nav-progress')).toBeVisible();
    await page.getByTestId('nav-profile-42').click();

    await expect(page.getByTestId('page-profile')).toBeVisible();
    await expect(page.getByTestId('nav-progress')).toHaveCount(0);
  });

  test('goes away after a guard redirect', async ({ page }) => {
    await page.getByTestId('nav-dashboard').click();
    await expect(page.getByTestId('page-dashboard')).toBeVisible();
    await page.getByTestId('nav-admin').click();

    await expect(page.getByTestId('page-home')).toBeVisible();
    await expect(page.getByTestId('nav-progress')).toHaveCount(0);
  });
});
