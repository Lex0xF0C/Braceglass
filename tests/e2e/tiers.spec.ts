import { expect, test } from '@playwright/test';
import { closeSync, openSync, ftruncateSync } from 'node:fs';
import { writeGeoJsonLike } from './generate';
import { openApp, t } from './helpers';

const MiB = 1024 * 1024;

test.describe('Size tiers', () => {
  test('large documents open with a read-only editor and a working tree', async ({
    page,
  }, testInfo) => {
    const path = testInfo.outputPath('large.json');
    writeGeoJsonLike(path, 10 * MiB);
    await openApp(page);
    await page.getByTestId('file-input').setInputFiles(path);
    await expect(page.getByTestId('tier')).toHaveText(t('en', 'tier.large'), { timeout: 60_000 });
    await expect(page.getByText(t('en', 'editor.readOnlyLarge'))).toBeVisible();
    await expect(page.getByRole('button', { name: t('en', 'toolbar.format') })).toBeDisabled();
    const tree = page.getByRole('tree');
    await tree.getByRole('treeitem', { name: /features/ }).click();
    await page.keyboard.press('ArrowRight');
    await expect(tree.getByRole('treeitem', { name: /features/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await page.keyboard.press('End');
    await expect(page.getByTestId('pointer')).toHaveText(/^\/features\/\d+$/);
  });

  test('huge documents hide the editor and keep the tree and statistics', async ({
    page,
  }, testInfo) => {
    const path = testInfo.outputPath('huge.json');
    writeGeoJsonLike(path, 52 * MiB);
    await openApp(page);
    await page.getByTestId('file-input').setInputFiles(path);
    await expect(page.getByTestId('tier')).toHaveText(t('en', 'tier.huge'), { timeout: 90_000 });
    await expect(page.getByText(t('en', 'editor.hiddenHuge'))).toBeVisible();
    await expect(page.getByTestId('editor')).toBeHidden();
    await expect(page.getByRole('tree').getByRole('treeitem').first()).toBeVisible();
    await page.getByRole('tab', { name: t('en', 'panel.stats') }).click();
    await expect(page.getByRole('table', { name: t('en', 'stats.topKeys') })).toBeVisible();
  });

  test('refuses documents above the huge limit without reading them', async ({
    page,
  }, testInfo) => {
    const path = testInfo.outputPath('too-large.json');
    const fd = openSync(path, 'w');
    ftruncateSync(fd, 200 * MiB);
    closeSync(fd);
    await openApp(page);
    await page.getByTestId('file-input').setInputFiles(path);
    await expect(page.getByRole('status')).toContainText('too-large.json');
    await expect(page.getByText(t('en', 'workspace.empty'))).toBeVisible();
  });
});
