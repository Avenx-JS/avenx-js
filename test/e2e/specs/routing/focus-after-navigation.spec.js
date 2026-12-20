import { test, expect } from '../../support/fixtures.js';

/**
 * Focus management after a navigation, in built applications (#2494).
 *
 * The router used to look the page up as `app.currentPageInstance.$el`, which
 * no application has, so focus landed on `<body>`. These tests read
 * `document.activeElement` after real link navigations.
 */

/**
 * Describes the focused element: its tag, its test id, and whether it is the
 * application mount target or the layout outlet that holds the page.
 */
async function focused(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName,
      testId: el.getAttribute('data-testid'),
      isApp: el.id === 'app',
      isLayoutOutlet: el.getAttribute('data-ax-router-view') === 'true',
      tabindex: el.getAttribute('tabindex'),
      bodyTabindex: document.body.getAttribute('tabindex'),
    };
  });
}

test.describe('focus after navigation', () => {
  test('moves focus to the application container that holds the new page', async ({ page, app }) => {
    await app.open('routing');
    await expect(page.getByTestId('page-home')).toBeVisible();

    await page.getByTestId('nav-dashboard').click();
    await expect(page.getByTestId('page-dashboard')).toBeVisible();

    await expect.poll(async () => (await focused(page)).isApp).toBe(true);
    const state = await focused(page);
    expect(state.tabindex).toBe('-1');
    expect(state.bodyTabindex).toBeNull();
    expect(await page.locator('#app [data-testid="page-dashboard"]').count()).toBe(1);
  });

  test('moves focus to the layout outlet that holds a page in a layout', async ({ page, app }) => {
    await app.open('routing');
    await expect(page.getByTestId('page-home')).toBeVisible();

    await page.getByTestId('nav-layout-dashboard').click();
    await expect(page.getByTestId('admin-layout')).toBeVisible();

    await expect.poll(async () => (await focused(page)).isLayoutOutlet).toBe(true);
    expect(
      await page.evaluate(() =>
        document.activeElement.contains(document.querySelector('[data-testid="page-dashboard"]')),
      ),
    ).toBe(true);
    expect((await focused(page)).bodyTabindex).toBeNull();

    await page.getByTestId('nav-layout-users').click();
    await expect(page.getByTestId('page-admin')).toBeVisible();
    await expect.poll(async () => (await focused(page)).isLayoutOutlet).toBe(true);
  });

  test('moves focus to a page restored from keep-alive', async ({ page, app }) => {
    await app.open('composition');
    await expect(page.getByTestId('page-provider')).toBeVisible();

    await page.getByTestId('nav-cached').click();
    await expect(page.getByTestId('page-cached')).toBeVisible();
    await expect.poll(async () => (await focused(page)).isApp).toBe(true);

    await page.getByTestId('nav-uncached').click();
    await expect(page.getByTestId('page-cached')).toHaveCount(0);

    await page.getByTestId('nav-cached').click();
    await expect(page.getByTestId('page-cached')).toBeVisible();
    await expect.poll(async () => (await focused(page)).isApp).toBe(true);
    expect((await focused(page)).bodyTabindex).toBeNull();
  });
});
