import { test, expect } from '../../support/fixtures.js';

test.describe('VirtualList windowing', () => {
  test('renders and reuses a small window over 5000 fixed-height rows', async ({ page, app }) => {
    await app.open('virtual-list');

    const scrollContainer = page.getByTestId('scroll-container');
    const rows = scrollContainer.getByTestId('virtual-row');
    const viewport = scrollContainer.locator('div').nth(2);

    await expect(page.getByTestId('virtual-list-heading')).toHaveText('VirtualList Windowing');
    await expect(rows.first()).toHaveText('Row 0');
    await expect.poll(() => rows.count()).toBeLessThan(50);

    await viewport.evaluate((element) => {
      element.scrollTop = 2000;
      element.dispatchEvent(new Event('scroll'));
    });

    const row50 = rows.filter({ hasText: /^\s*Row 50\s*$/ }).first();
    await expect(row50).toHaveAttribute('data-index', '50');
    await expect(row50).toBeVisible();
    await expect.poll(async () => viewport.evaluate((element) => {
      const row = element.querySelector('[data-testid="virtual-row"][data-index="50"]');
      if (!row) return false;
      const rowTop = row.getBoundingClientRect().top;
      const viewportTop = element.getBoundingClientRect().top;
      return Math.round(rowTop - viewportTop);
    })).toBe(0);
    await expect(rows.filter({ hasText: /^\s*Row 500\s*$/ })).toHaveCount(0);
    await expect(rows.filter({ hasText: 'Row 0' })).toHaveCount(0);

    await viewport.evaluate((element) => {
      element.scrollTop = 0;
      element.dispatchEvent(new Event('scroll'));
    });

    await expect(rows.first()).toHaveText('Row 0');
    await expect(rows.filter({ hasText: 'Row 50' })).toHaveCount(0);

    await viewport.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      element.dispatchEvent(new Event('scroll'));
    });

    await expect(rows.filter({ hasText: 'Row 4999' }).first()).toBeVisible();
    await expect.poll(async () => viewport.evaluate((element) => {
      const lastRow = element.querySelector('[data-testid="virtual-row"]:last-child');
      if (!lastRow) return false;
      const rowBottom = lastRow.getBoundingClientRect().bottom;
      const viewportBottom = element.getBoundingClientRect().bottom;
      return Math.abs(rowBottom - viewportBottom) <= 1;
    })).toBe(true);
  });

  test('fills the viewport after replacing tall rows at the end of the list', async ({ page, app }) => {
    await app.open('virtual-list');
    const viewport = page.locator('.virtual-list-viewport');
    const rows = page.getByTestId('virtual-row');
    await page.getByRole('button', { name: 'Tall rows' }).click();
    await expect(rows.first()).toHaveCSS('height', '200px');
    await expect.poll(() => viewport.evaluate((el) => el.scrollHeight)).toBeGreaterThan(2000);
    await expect.poll(async () => {
      await viewport.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      return rows.last().getAttribute('data-index');
    }).toBe('49');

    await page.getByRole('button', { name: 'Short rows' }).click();
    await expect(rows.first()).toHaveCSS('height', '20px');
    await expect.poll(() => rows.evaluateAll((elements) => {
      const viewport = elements[0].closest('.virtual-list-viewport').getBoundingClientRect();
      return elements.filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.bottom > viewport.top && rect.top < viewport.bottom;
      }).length;
    })).toBeGreaterThanOrEqual(20);
    await viewport.evaluate((el) => { el.scrollTop = 0; });
    await expect(rows.first()).toHaveText('Row 0');
    await expect.poll(() => viewport.evaluate((el) => el.scrollHeight)).toBe(1000);
  });
});
