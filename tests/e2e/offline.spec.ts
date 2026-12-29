import { expect, test } from '@playwright/test';
import { editorContent } from './helpers';

// Adapted from XMLens tests/e2e/offline.spec.ts (MIT, same maintainer).
test.describe('Offline support', () => {
  test('keeps working after the network is cut once the service worker is installed', async ({
    page,
    context,
  }) => {
    await page.goto('./?sw=1');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const names = (await caches.keys()).filter((n) => n.startsWith('braceglass-'));
          const cache = names[0] === undefined ? undefined : await caches.open(names[0]);
          return cache === undefined ? 0 : (await cache.keys()).length;
        }),
      )
      .toBeGreaterThan(4);

    await context.setOffline(true);
    await page.reload();
    await expect(editorContent(page)).toBeVisible();
    // The document worker is a separate build output; it must load from the cache too.
    await editorContent(page).click();
    await page.keyboard.type('[1, 2]');
    await expect(page.getByRole('tree').getByRole('treeitem')).toHaveCount(3);
    await context.setOffline(false);
  });
});
