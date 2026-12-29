import { expect, test } from '@playwright/test';
import { writeGeoJsonLike } from './generate';
import { openApp } from './helpers';

const MiB = 1024 * 1024;

/**
 * Browser measurements for the size tiers (docs/performance.md). Each result is printed as a
 * GitHub Actions notice so that it shows up on the CI run. Budgets are generous: they catch
 * regressions by an order of magnitude, not normal runner noise.
 */
const CASES = [
  { name: 'full', bytes: 7 * MiB, budgetMs: 15_000 },
  { name: 'large', bytes: 40 * MiB, budgetMs: 45_000 },
  { name: 'huge', bytes: 110 * MiB, budgetMs: 110_000 },
] as const;

test.describe('Performance measurements', () => {
  for (const sample of CASES) {
    test(`opens a ${sample.name}-tier document within budget`, async ({ page }, testInfo) => {
      test.setTimeout(sample.budgetMs + 60_000);
      const path = testInfo.outputPath(`${sample.name}.json`);
      const bytes = writeGeoJsonLike(path, sample.bytes);
      await openApp(page);
      const started = Date.now();
      await page.getByTestId('file-input').setInputFiles(path);
      await expect(page.getByRole('tree').getByRole('treeitem').first()).toBeVisible({
        timeout: sample.budgetMs,
      });
      const openMs = Date.now() - started;
      const parseText = (await page.locator('.statusbar').textContent()) ?? '';
      const parseMs = Number(/(\d[\d,]*) ms/.exec(parseText)?.[1]?.replace(/,/g, '') ?? NaN);
      // Keyboard response on the opened document: move to the last row of the expanded root.
      const tree = page.getByRole('tree');
      await tree.getByRole('treeitem', { name: /features/ }).click();
      const keyStarted = Date.now();
      await page.keyboard.press('ArrowRight');
      await expect(tree.getByRole('treeitem', { name: /features/ })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      await page.keyboard.press('End');
      await expect(page.getByTestId('pointer')).toHaveText(/^\/features\/\d+$/);
      const keyMs = Date.now() - keyStarted;
      const heapBytes = await page.evaluate(() => {
        const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        return memory ? memory.usedJSHeapSize : -1;
      });
      const heapMB = heapBytes < 0 ? -1 : Math.round(heapBytes / MiB);
      const result = {
        tier: sample.name,
        mb: Math.round((bytes / MiB) * 10) / 10,
        openMs,
        parseMs,
        expandAndEndMs: keyMs,
        mainHeapMB: heapMB,
      };
      console.log(`::notice title=Braceglass performance::${JSON.stringify(result)}`);
      expect(openMs).toBeLessThan(sample.budgetMs);
    });
  }
});
