import { test, expect } from '../../support/fixtures.js';

// Playwright's default Chromium headless shell disables the back/forward cache.
test.use({
  channel: 'chromium',
  launchOptions: {
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
    args: ['--enable-features=BackForwardCache'],
  },
});
test.skip(({ browserName }) => browserName !== 'chromium', 'Requires Chromium back/forward cache options.');

test('a polling resource updates after a back/forward cache restore', async ({ page, app }) => {
  let requests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/poll') requests++;
  });

  await app.open('async', { hash: '#/polling' });
  const count = page.getByTestId('poll-count');
  await expect(count).toHaveText(/^\d+$/);

  // A reload would create a new resource and hide the regression.
  await page.evaluate(() => {
    window.addEventListener('pageshow', (event) => {
      document.documentElement.dataset.restored = String(event.persisted);
    });
  });

  await app.open('counter');
  await page.goBack({ waitUntil: 'commit' });

  await expect(page.locator('html')).toHaveAttribute('data-restored', 'true');
  const requestsAfterRestore = requests;
  const countAfterRestore = Number(await count.textContent());
  await expect.poll(() => requests).toBeGreaterThanOrEqual(requestsAfterRestore + 2);
  await expect.poll(async () => Number(await count.textContent())).toBeGreaterThan(countAfterRestore);
});
