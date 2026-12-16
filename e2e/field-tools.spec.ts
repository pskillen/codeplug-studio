import { expect, test } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true });

test('bearing map survives changes between phone and desktop layouts', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  await page.route('https://*.tile.openstreetmap.org/**', (route) => route.abort());
  await page.addInitScript(() =>
    localStorage.setItem(
      'codeplug-studio:analytics-consent',
      JSON.stringify({ version: 1, choice: 'declined' }),
    ),
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: 53.4, longitude: -2.2 });
  await page.goto('/tools/locator');
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeEnabled();
  await page.getByRole('link', { name: 'Distance & bearing' }).first().click();
  await page.getByLabel('Swap A and B').waitFor();
  for (const width of [1280, 390, 1024, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.getByRole('heading', { name: 'Distance & bearing' })).toHaveCount(
      width > 768 ? 1 : 0,
    );
    await expect(page.locator('.leaflet-overlay-pane > svg').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Swap A and B' })).toBeEnabled();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  }
  expect(failures).toEqual([]);
});
