import { test, expect } from '../../support/fixtures.js';

test.describe('VirtualList horizontal orientation', () => {
  test('windows along the X axis and handles scrollToIndex in LTR and RTL', async ({ page, app }) => {
    await app.open('virtual-list', { hash: '#/horizontal' });
    await expect(page.getByTestId('horizontal-list-heading')).toHaveText('VirtualList Horizontal');

    // LTR
    const ltr = page.getByTestId('horizontal-ltr');
    const ltrItems = ltr.getByTestId('horizontal-item');
    const ltrViewport = ltr.locator('.virtual-list-viewport');
    const ltrHost = ltr.locator('[data-avenx-comp="VirtualList"]');

    await expect(ltrItems.first()).toHaveText('Col 0');
    await expect.poll(() => ltrItems.count()).toBeLessThan(50);

    await ltrViewport.evaluate((el) => {
      el.scrollLeft = 2000;
      el.dispatchEvent(new Event('scroll'));
    });

    const ltrCol20 = ltrItems.filter({ hasText: /^\s*Col 20\s*$/ }).first();
    await expect(ltrCol20).toHaveAttribute('data-index', '20');
    await expect.poll(() => ltrViewport.evaluate((el) => {
      const item = el.querySelector('[data-testid="horizontal-item"][data-index="20"]');
      if (!item) return null;
      return Math.round(item.getBoundingClientRect().left - el.getBoundingClientRect().left);
    })).toBe(0);
    await expect(ltrItems.filter({ hasText: /^\s*Col 0\s*$/ })).toHaveCount(0);
    await expect(ltrItems.filter({ hasText: /^\s*Col 80\s*$/ })).toHaveCount(0);

    await ltrHost.evaluate((el) => el.__avenx_comp_instance.scrollToIndex(50, { align: 'end' }));
    await expect.poll(() => ltrViewport.evaluate((el) => el.scrollLeft)).toBe(4700);
    await expect.poll(() => ltrViewport.evaluate((el) => {
      const item = el.querySelector('[data-testid="horizontal-item"][data-index="50"]');
      if (!item) return null;
      return Math.round(item.getBoundingClientRect().right - el.getBoundingClientRect().right);
    })).toBe(0);

    // A wider item is measured and moves the items after it.
    const spacerWidth = () => ltr.locator('.virtual-list-spacer').evaluate((el) => el.offsetWidth);
    expect(await spacerWidth()).toBe(10000);
    await ltr.locator('[data-index="48"]').evaluate((el) => { el.style.width = '160px'; });
    await expect.poll(spacerWidth).toBe(10060);

    // RTL (modern browsers use zero or negative scrollLeft)
    const rtl = page.getByTestId('horizontal-rtl');
    const rtlItems = rtl.getByTestId('horizontal-item');
    const rtlViewport = rtl.locator('.virtual-list-viewport');
    const rtlHost = rtl.locator('[data-avenx-comp="VirtualList"]');

    await expect(rtlItems.first()).toHaveText('Col 0');
    await expect.poll(() => rtlItems.count()).toBeLessThan(50);
    await expect.poll(() => rtlViewport.evaluate((el) => {
      const item = el.querySelector('[data-testid="horizontal-item"][data-index="0"]');
      if (!item) return null;
      return Math.round(item.getBoundingClientRect().right - el.getBoundingClientRect().right);
    })).toBe(0);

    await rtlViewport.evaluate((el) => {
      el.scrollLeft = -2000;
      el.dispatchEvent(new Event('scroll'));
    });

    const rtlCol20 = rtlItems.filter({ hasText: /^\s*Col 20\s*$/ }).first();
    await expect(rtlCol20).toHaveAttribute('data-index', '20');
    await expect.poll(() => rtlViewport.evaluate((el) => {
      const item = el.querySelector('[data-testid="horizontal-item"][data-index="20"]');
      if (!item) return null;
      return Math.round(item.getBoundingClientRect().right - el.getBoundingClientRect().right);
    })).toBe(0);
    await expect(rtlItems.filter({ hasText: /^\s*Col 0\s*$/ })).toHaveCount(0);
    await expect(rtlItems.filter({ hasText: /^\s*Col 80\s*$/ })).toHaveCount(0);

    await rtlHost.evaluate((el) => el.__avenx_comp_instance.scrollToIndex(50, { align: 'start' }));
    await expect.poll(() => rtlViewport.evaluate((el) => el.scrollLeft)).toBe(-5000);
    await expect.poll(() => rtlViewport.evaluate((el) => {
      const item = el.querySelector('[data-testid="horizontal-item"][data-index="50"]');
      if (!item) return null;
      return Math.round(item.getBoundingClientRect().right - el.getBoundingClientRect().right);
    })).toBe(0);

    await rtlHost.evaluate((el) => el.__avenx_comp_instance.scrollToIndex(50, { align: 'end' }));
    await expect.poll(() => rtlViewport.evaluate((el) => el.scrollLeft)).toBe(-4700);
    await expect.poll(() => rtlViewport.evaluate((el) => {
      const item = el.querySelector('[data-testid="horizontal-item"][data-index="50"]');
      if (!item) return null;
      return Math.round(item.getBoundingClientRect().left - el.getBoundingClientRect().left);
    })).toBe(0);
  });
});
