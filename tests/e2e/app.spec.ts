import { expect, test, type Locator } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import {
  cspViolations,
  downloadedText,
  editorContent,
  expectNoAxeViolations,
  expectNoAxeViolationsExceptFirefox,
  fixture,
  openApp,
  openFixture,
  t,
} from './helpers';

test.describe('Open and read (M1)', () => {
  test('shows the empty workbench without accessibility or CSP problems', async ({ page }) => {
    const consoleViolations = await openApp(page);
    await expect(page.getByText(t('en', 'workspace.empty'))).toBeVisible();
    await expect(editorContent(page)).toBeVisible();
    await expectNoAxeViolations(page);
    expect(await cspViolations(page)).toEqual([]);
    expect(consoleViolations).toEqual([]);
  });

  test('opens a file, lists warnings, and syncs tree, breadcrumb, and editor', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'sample.json');
    await expect(page.getByTestId('format')).toHaveText(t('en', 'format.json'));
    await expect(page.getByTestId('tier')).toHaveText(t('en', 'tier.full'));

    // Warnings: duplicate key and unsafe integer.
    await expect(page.getByRole('tab', { name: /Problems/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      page.getByText(t('en', 'diagnostic.strict.duplicate-key', { key: 'name' })),
    ).toBeVisible();
    await expect(
      page.getByText(
        t('en', 'diagnostic.strict.unsafe-integer', { value: '12345678901234567890' }),
      ),
    ).toBeVisible();

    // Tree: root expanded with one member.
    const tree = page.getByRole('tree', { name: t('en', 'tree.label') });
    await expect(tree.getByRole('treeitem')).toHaveCount(2);
    const store = tree.getByRole('treeitem', { name: /store/ });
    await store.click();
    await expect(page.getByTestId('pointer')).toHaveText('/store');

    // Keyboard: expand, move to the first child.
    await store.press('ArrowRight');
    await expect(store).toHaveAttribute('aria-expanded', 'true');
    await store.press('ArrowDown');
    await expect(page.getByTestId('pointer')).toHaveText('/store/name');
    await expect(page.getByTestId('jsonpath')).toHaveText("$['store']['name']");

    // Choosing a problem reveals its node.
    await page.getByText(t('en', 'diagnostic.strict.duplicate-key', { key: 'name' })).click();
    await expect(page.getByTestId('pointer')).toHaveText('/store/name');

    await expectNoAxeViolations(page);
    expect(await cspViolations(page)).toEqual([]);
  });

  test('moves the breadcrumb with the editor caret', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'sample.json');
    await expect(page.getByRole('tree').getByRole('treeitem')).toHaveCount(2);
    await editorContent(page).getByText('"fiction"').click();
    await expect(page.getByTestId('pointer')).toHaveText('/store/books/0/tags/0');
    await expect(page.getByRole('treeitem', { name: /fiction/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('re-parses while typing and formats, minifies, and sorts keys', async ({ page }) => {
    await openApp(page);
    const content = editorContent(page);
    await content.click();
    await page.keyboard.type('{"b": [1, 2], "a": {}}');
    await expect(page.getByTestId('format')).toHaveText(t('en', 'format.json'));
    await expect(page.getByRole('tree').getByRole('treeitem')).toHaveCount(3);
    // The caret (after the closing brace) is located once the typed text is parsed.
    await expect(page.getByTestId('pointer')).toHaveText('""');
    await expect(page.getByRole('treeitem', { name: /^b array, 2 items/ })).toBeVisible();

    await page.getByRole('button', { name: t('en', 'toolbar.sortKeys') }).click();
    await expect(content).toContainText('"a": {}');
    await expect(page.getByText(t('en', 'notice.sorted'))).toBeVisible();
    await page.getByRole('button', { name: t('en', 'toolbar.minify') }).click();
    await expect(content).toHaveText('{"a":{},"b":[1,2]}');
    await page.getByRole('button', { name: t('en', 'toolbar.format') }).click();
    await expect(content.locator('.cm-line')).toHaveCount(7);
  });

  test('labels JSONC and JSON Lines and keeps comments visible as warnings', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'comments.jsonc');
    await expect(page.getByTestId('format')).toHaveText(t('en', 'format.jsonc'));
    await expect(page.getByText(t('en', 'diagnostic.strict.comment')).first()).toBeVisible();
    await page.getByRole('button', { name: t('en', 'toolbar.format') }).click();
    await expect(page.getByText(t('en', 'notice.formatted.commentsRemoved'))).toBeVisible();

    await openFixture(page, 'records.jsonl');
    await expect(page.getByTestId('format')).toHaveText(t('en', 'format.jsonl'));
    await expect(page.getByRole('tree').getByRole('treeitem').first()).toContainText(
      t('en', 'tree.records'),
    );
    await expect(page.getByRole('tree').getByRole('treeitem')).toHaveCount(4);
  });

  test('reports a syntax error with its line and column', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'broken.json');
    await expect(page.getByText(t('en', 'tree.syntaxError'))).toBeVisible();
    await expect(
      page.getByText(t('en', 'diagnostic.syntax.expected-colon', { token: '2' })),
    ).toBeVisible();
    await expect(
      page.getByText(t('en', 'problems.location', { line: 3, column: 7 })),
    ).toBeVisible();
  });

  test('reports a byte order mark, lone surrogates, and noncharacters', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'surrogates.json');
    await expect(page.getByText(t('en', 'diagnostic.strict.bom'))).toBeVisible();
    await expect(page.getByText(t('en', 'diagnostic.strict.lone-surrogate'))).toBeVisible();
    await expect(page.getByText(t('en', 'diagnostic.strict.noncharacter'))).toBeVisible();
  });

  test('shows statistics', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'sample.json');
    await page.getByRole('tab', { name: t('en', 'panel.stats') }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('table', { name: t('en', 'stats.topKeys') })).toBeVisible();
    await expect(panel.getByText(t('en', 'stats.maxDepth'))).toBeVisible();
    await panel.getByRole('button', { name: '/store/books', exact: true }).click();
    await expect(page.getByTestId('pointer')).toHaveText('/store/books');
    await expectNoAxeViolations(page);
  });

  test('summarizes the shape of array items', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'sample.json');
    await page.getByRole('tab', { name: t('en', 'panel.shape') }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByTestId('shape-pattern')).toHaveText("$['store']['books'][*]");
    await expect(panel.getByRole('option', { name: /\['tags'\]\[\*\] \(1 item\)$/ })).toHaveCount(
      1,
    );
    const table = panel.getByRole('table', { name: t('en', 'shape.keysCaption', { count: 2 }) });
    await expect(table.getByRole('row', { name: /title/ })).toContainText('100%');
    await panel.getByRole('button', { name: t('en', 'shape.showFirst') }).click();
    await expect(page.getByTestId('pointer')).toHaveText('/store/books/0');
    // Arrow keys move between the tabs.
    await page.getByRole('tab', { name: t('en', 'panel.shape') }).press('ArrowLeft');
    await expect(page.getByRole('tab', { name: t('en', 'panel.stats') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expectNoAxeViolations(page);
  });

  test('runs JSONPath queries and jumps to the results', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'sample.json');
    await page.getByRole('tab', { name: t('en', 'panel.query') }).click();
    const input = page.getByLabel(t('en', 'query.label'));
    await input.fill('$.store.books[?@.price < 10].title');
    await input.press('Enter');
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('status')).toHaveText(t('en', 'query.results.one', { count: 1 }));
    const results = panel.getByRole('list', { name: t('en', 'query.resultsLabel') });
    await expect(results.getByRole('button')).toHaveCount(1);
    await results.getByRole('button', { name: /\$\['store'\]\['books'\]\[0\]\['title'\]/ }).click();
    await expect(page.getByTestId('pointer')).toHaveText('/store/books/0/title');
    await expect(editorContent(page).locator('.cm-query-match')).toHaveCount(1);
    await expectNoAxeViolations(page);

    await input.fill('$.store[');
    await input.press('Enter');
    await expect(panel.getByRole('status')).toHaveText(
      t('en', 'query.error.syntax', { position: 9 }),
    );

    // The shape summary can run its pattern as a query.
    await page.getByRole('tab', { name: t('en', 'panel.shape') }).click();
    await page.getByRole('button', { name: t('en', 'shape.query') }).click();
    await expect(page.getByRole('tab', { name: t('en', 'panel.query') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(input).toHaveValue("$['store']['books'][*]");
    await expect(page.getByRole('tabpanel').getByRole('status')).toHaveText(
      t('en', 'query.results', { count: 2 }),
    );
  });

  test('validates against loaded schemas and jumps to problems', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'people.json');
    await page.getByRole('tab', { name: t('en', 'panel.schema') }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('status')).toHaveText(t('en', 'schema.none'));
    await page
      .getByTestId('schema-input')
      .setInputFiles([fixture('people.schema.json'), fixture('defs.schema.json')]);
    await expect(panel.getByLabel(t('en', 'schema.main'))).toHaveValue('0');
    await panel.getByRole('button', { name: t('en', 'schema.validate') }).click();
    await expect(panel.getByRole('status')).toHaveText(t('en', 'schema.invalid', { count: 2 }));
    await expect(
      panel.getByText(t('en', 'schema.draftUsed.declared', { draft: '2020-12' })),
    ).toBeVisible();
    const issues = panel.getByRole('list', { name: t('en', 'schema.issuesLabel') });
    await issues.getByRole('button', { name: /\/people\/1\/age/ }).click();
    await expect(page.getByTestId('pointer')).toHaveText('/people/1/age');
    await expectNoAxeViolations(page);

    // Without format assertion the invalid email is accepted.
    await panel.getByLabel(t('en', 'schema.assertFormat')).uncheck();
    await panel.getByRole('button', { name: t('en', 'schema.validate') }).click();
    await expect(panel.getByRole('status')).toHaveText(t('en', 'schema.invalid.one', { count: 1 }));

    // A reference that no loaded file provides is reported, not fetched.
    await panel.getByRole('button', { name: t('en', 'schema.clear') }).click();
    await page.getByTestId('schema-input').setInputFiles(fixture('people.schema.json'));
    await panel.getByRole('button', { name: t('en', 'schema.validate') }).click();
    await expect(panel.getByRole('status')).toContainText('defs.schema.json');
  });

  test('compares with another document and saves a JSON Patch', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'people.json');
    await page.getByRole('tab', { name: t('en', 'panel.diff') }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('status')).toHaveText(t('en', 'diff.hint'));
    await page.getByTestId('diff-input').setInputFiles(fixture('people-v2.json'));
    // By position: every member of the first two items differs, and one item is added.
    await expect(panel.getByRole('status')).toHaveText(
      `${t('en', 'diff.changes', { count: 7 })} ${t('en', 'diff.counts', {
        added: 1,
        removed: 0,
        changed: 6,
        moved: 0,
      })}`,
    );
    const key = panel.getByLabel(t('en', 'diff.arrayKey'));
    await key.fill('name');
    await key.press('Enter');
    await expect(panel.getByRole('status')).toHaveText(
      `${t('en', 'diff.changes', { count: 4 })} ${t('en', 'diff.counts', {
        added: 1,
        removed: 0,
        changed: 2,
        moved: 1,
      })}`,
    );
    await expect(
      panel.getByText(t('en', 'diff.keyedArrays', { count: 1, key: 'name' })),
    ).toBeVisible();
    const table = panel.getByRole('table', {
      name: t('en', 'diff.tableCaption', { name: 'people-v2.json' }),
    });
    await expect(table.getByRole('row')).toHaveCount(5);
    // The change is shown at its new place; choosing it reveals the value in this document.
    await table.getByRole('button', { name: '/people/0/age' }).click();
    await expect(page.getByTestId('pointer')).toHaveText('/people/1/age');
    await expectNoAxeViolations(page);

    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: t('en', 'diff.export') }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('people.patch.json');
    const patch = JSON.parse(await downloadedText(file)) as {
      op: string;
      path: string;
      from?: string;
    }[];
    expect(patch.map((op) => op.op)).toEqual(['move', 'add', 'replace', 'replace']);
    expect(patch[0]).toEqual({ op: 'move', from: '/people/1', path: '/people/0' });
    await expect(page.getByRole('status').first()).toHaveText(
      t('en', 'notice.patchSaved', { name: 'people.patch.json' }),
    );
  });

  test('shows an array of objects as a table and saves it as CSV', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'people.json');
    await page.getByRole('tab', { name: t('en', 'panel.table') }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('status')).toHaveText(
      t('en', 'table.rows', { from: 1, to: 2, total: 2 }),
    );
    const table = panel.getByRole('table', {
      name: t('en', 'table.caption', { pointer: '/people', items: 2 }),
    });
    await expect(table.getByRole('columnheader')).toHaveText([
      t('en', 'table.index'),
      'name',
      'age',
      'email',
    ]);
    await expect(table.getByRole('row')).toHaveCount(3);
    await expect(table.getByRole('row').nth(2)).toContainText('not-an-email');
    await table.getByRole('button', { name: t('en', 'table.reveal', { index: 1 }) }).click();
    await expect(page.getByTestId('pointer')).toHaveText('/people/1');
    await expectNoAxeViolations(page);

    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: t('en', 'table.export') }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('people.csv');
    expect(await downloadedText(file)).toBe(
      '\ufeffname,age,email\r\nAnn,30,ann@example.org\r\nBo,x,not-an-email\r\n',
    );
  });

  test('draws a treemap of subtree sizes with a table alternative and exports it', async ({
    page,
  }) => {
    await openApp(page);
    await openFixture(page, 'sample.json');
    await page.getByRole('tab', { name: t('en', 'panel.treemap') }).click();
    const panel = page.getByRole('tabpanel');
    const chart = panel.getByRole('img', { name: /^Treemap of document/ });
    await expect(chart).toBeVisible();
    await expect(chart.locator('[data-pointer="/store/books"]')).toHaveCount(1);
    await expectNoAxeViolations(page);

    // Clicking a container shows its contents and reveals it.
    await chart.locator('[data-pointer="/store"]').click({ position: { x: 4, y: 4 } });
    await expect(page.getByTestId('pointer')).toHaveText('/store');
    await expect(panel.getByRole('status')).toContainText('/store');

    // The table lists the same values; its buttons work with the keyboard.
    await panel.getByRole('radio', { name: t('en', 'treemap.view.table') }).check();
    const table = panel.getByRole('table', { name: /^Treemap of \/store/ });
    const books = table.getByRole('button', { name: t('en', 'treemap.open', { name: 'books' }) });
    await books.focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status')).toContainText('/store/books');
    await expect(page.getByTestId('pointer')).toHaveText('/store/books');
    await expectNoAxeViolations(page);
    await panel.getByRole('button', { name: t('en', 'treemap.up') }).click();
    await expect(panel.getByRole('status')).toContainText('/store (');

    const svg = page.waitForEvent('download');
    await panel.getByRole('button', { name: t('en', 'treemap.saveSvg') }).click();
    const svgFile = await svg;
    expect(svgFile.suggestedFilename()).toBe('sample-treemap.svg');
    expect(await downloadedText(svgFile)).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    const png = page.waitForEvent('download');
    await panel.getByRole('button', { name: t('en', 'treemap.savePng') }).click();
    expect((await png).suggestedFilename()).toBe('sample-treemap.png');
  });

  test('reads schema references, definitions, and required properties', async ({ page }) => {
    await openApp(page);
    await page.getByRole('tab', { name: t('en', 'panel.schema') }).click();
    const panel = page.getByRole('tabpanel');
    await page
      .getByTestId('schema-input')
      .setInputFiles([fixture('people.schema.json'), fixture('defs.schema.json')]);
    // Reading works without an open document.
    await panel.getByRole('radio', { name: t('en', 'schema.view.references') }).check();
    await expect(panel.getByRole('status').last()).toHaveText(
      t('en', 'schemaMap.referenceSummary', { count: 1, resolved: 1, unresolved: 0 }),
    );
    const graph = panel.getByRole('img', { name: /^Reference graph/ });
    await expect(graph.locator('[data-node="person"]')).toHaveCount(1);
    const references = panel.getByRole('table', { name: t('en', 'schemaMap.referencesCaption') });
    await expect(references.getByRole('row').nth(1)).toContainText(
      'defs.schema.json#/$defs/person',
    );
    await expect(references.getByRole('row').nth(1)).toContainText(
      t('en', 'schemaMap.status.resolved'),
    );
    await expectNoAxeViolations(page);

    await panel.getByRole('radio', { name: t('en', 'schema.view.definitions') }).check();
    const definitions = panel.getByRole('table', {
      name: t('en', 'schemaMap.definitionsCaption'),
    });
    await expect(definitions.getByRole('row', { name: /person/ })).toContainText('/$defs/person');

    // Arrow keys move between the views like any radio group.
    await panel
      .getByRole('radio', { name: t('en', 'schema.view.definitions') })
      .press('ArrowRight');
    await expect(panel.getByRole('radio', { name: t('en', 'schema.view.required') })).toBeChecked();
    const required = panel.getByRole('table', { name: t('en', 'schemaMap.requiredCaption') });
    await expect(required.getByRole('row', { name: /name/ })).toContainText(
      t('en', 'schemaMap.yes'),
    );
    await expect(required.getByRole('row', { name: /email/ })).toContainText(
      t('en', 'schemaMap.no'),
    );
    await expectNoAxeViolations(page);
  });

  test('works in Japanese', async ({ page }) => {
    await openApp(page, 'ja');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(page.getByText(t('ja', 'workspace.empty'))).toBeVisible();
    await openFixture(page, 'sample.json');
    await expect(page.getByTestId('tier')).toHaveText(t('ja', 'tier.full'));
    await expect(
      page.getByText(t('ja', 'diagnostic.strict.duplicate-key', { key: 'name' })),
    ).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole('tab', { name: t('ja', 'panel.shape') }).click();
    await expect(page.getByText(t('ja', 'shape.items', { count: 2 }))).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole('tab', { name: t('ja', 'panel.query') }).click();
    await page.getByLabel(t('ja', 'query.label')).fill('$..title');
    await page.getByRole('button', { name: t('ja', 'query.run') }).click();
    await expect(page.getByRole('tabpanel').getByRole('status')).toHaveText(
      t('ja', 'query.results', { count: 2 }),
    );
    await expectNoAxeViolations(page);
    await openFixture(page, 'people.json');
    await page.getByRole('tab', { name: t('ja', 'panel.schema') }).click();
    await page
      .getByTestId('schema-input')
      .setInputFiles([fixture('people.schema.json'), fixture('defs.schema.json')]);
    await page.getByRole('button', { name: t('ja', 'schema.validate') }).click();
    await expect(page.getByRole('tabpanel').getByRole('status')).toHaveText(
      t('ja', 'schema.invalid', { count: 2 }),
    );
    await expectNoAxeViolations(page);
  });

  test('M3 features work with the keyboard', async ({ page }) => {
    await openApp(page);
    const panel = page.getByRole('tabpanel');
    const pressOn = async (locator: Locator, key: string) => {
      await locator.focus();
      await page.keyboard.press(key);
    };
    const chooser = page.waitForEvent('filechooser');
    await pressOn(page.getByRole('button', { name: t('en', 'toolbar.open') }), 'Enter');
    await (await chooser).setFiles(fixture('people.json'));
    await expect(page.getByTestId('format')).toHaveText(t('en', 'format.json'));

    // Tabs: arrow keys from Problems to Table.
    await pressOn(page.getByRole('tab', { name: /Problems/ }), 'ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const tableTab = page.getByRole('tab', { name: t('en', 'panel.table') });
    await expect(tableTab).toHaveAttribute('aria-selected', 'true');
    await expect(tableTab).toBeFocused();
    await pressOn(
      panel.getByRole('button', { name: t('en', 'table.reveal', { index: 0 }) }),
      'Enter',
    );
    await expect(page.getByTestId('pointer')).toHaveText('/people/0');

    // Treemap: the table view, then open a container.
    await pressOn(tableTab, 'ArrowRight');
    await expect(page.getByRole('tab', { name: t('en', 'panel.treemap') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await pressOn(panel.getByRole('radio', { name: t('en', 'treemap.view.chart') }), 'ArrowRight');
    await expect(panel.getByRole('radio', { name: t('en', 'treemap.view.table') })).toBeChecked();
    await pressOn(
      panel.getByRole('button', { name: t('en', 'treemap.open', { name: 'people' }) }),
      'Enter',
    );
    await expect(panel.getByRole('status')).toContainText('/people');

    // Compare: load, key, compare, reveal, and save.
    await pressOn(page.getByRole('tab', { name: t('en', 'panel.treemap') }), 'ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: t('en', 'panel.diff') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const diffChooser = page.waitForEvent('filechooser');
    await pressOn(panel.getByRole('button', { name: t('en', 'diff.load') }), 'Enter');
    await (await diffChooser).setFiles(fixture('people-v2.json'));
    await expect(panel.getByRole('status')).toContainText(t('en', 'diff.changes', { count: 7 }));
    await panel.getByLabel(t('en', 'diff.arrayKey')).focus();
    await page.keyboard.type('name');
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status')).toContainText(t('en', 'diff.changes', { count: 4 }));
    await pressOn(panel.getByRole('button', { name: '/people/0/email' }), 'Enter');
    await expect(page.getByTestId('pointer')).toHaveText('/people/1/email');
    const download = page.waitForEvent('download');
    await pressOn(panel.getByRole('button', { name: t('en', 'diff.export') }), 'Enter');
    expect((await download).suggestedFilename()).toBe('people.patch.json');

    // Schema: load files, validate, and switch to the reading views.
    await pressOn(page.getByRole('tab', { name: t('en', 'panel.diff') }), 'ArrowLeft');
    const schemaChooser = page.waitForEvent('filechooser');
    await pressOn(panel.getByRole('button', { name: t('en', 'schema.load') }), 'Enter');
    await (
      await schemaChooser
    ).setFiles([fixture('people.schema.json'), fixture('defs.schema.json')]);
    // The files are read asynchronously; Validate is enabled once they are loaded.
    const validate = panel.getByRole('button', { name: t('en', 'schema.validate') });
    await expect(validate).toBeEnabled();
    await pressOn(validate, 'Enter');
    await expect(panel.getByRole('status')).toHaveText(t('en', 'schema.invalid', { count: 2 }));
    await pressOn(
      panel.getByRole('radio', { name: t('en', 'schema.view.validate') }),
      'ArrowRight',
    );
    await expect(
      panel.getByRole('radio', { name: t('en', 'schema.view.references') }),
    ).toBeChecked();
    await expect(
      panel.getByRole('table', { name: t('en', 'schemaMap.referencesCaption') }),
    ).toBeVisible();
  });

  test('M3 features work in Japanese', async ({ page }) => {
    await openApp(page, 'ja');
    await openFixture(page, 'people.json');
    const panel = page.getByRole('tabpanel');

    await page.getByRole('tab', { name: t('ja', 'panel.table') }).click();
    await expect(
      panel.getByRole('table', {
        name: t('ja', 'table.caption', { pointer: '/people', items: 2 }),
      }),
    ).toBeVisible();
    await expect(panel.getByRole('status')).toHaveText(
      t('ja', 'table.rows', { from: 1, to: 2, total: 2 }),
    );
    await expectNoAxeViolations(page);

    await page.getByRole('tab', { name: t('ja', 'panel.treemap') }).click();
    await expect(
      panel.getByRole('img', {
        name: new RegExp(`^${t('ja', 'treemap.root')} のツリーマップ`),
      }),
    ).toBeVisible();
    await panel.getByRole('radio', { name: t('ja', 'treemap.view.table') }).check();
    await expect(
      panel.getByRole('columnheader', { name: t('ja', 'treemap.column.share') }),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    await page.getByRole('tab', { name: t('ja', 'panel.diff') }).click();
    await page.getByTestId('diff-input').setInputFiles(fixture('people-v2.json'));
    await expect(panel.getByRole('status')).toHaveText(
      `${t('ja', 'diff.changes', { count: 7 })} ${t('ja', 'diff.counts', {
        added: 1,
        removed: 0,
        changed: 6,
        moved: 0,
      })}`,
    );
    await expect(
      panel.getByRole('columnheader', { name: t('ja', 'diff.column.before') }),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    await page.getByRole('tab', { name: t('ja', 'panel.schema') }).click();
    await page
      .getByTestId('schema-input')
      .setInputFiles([fixture('people.schema.json'), fixture('defs.schema.json')]);
    await panel.getByRole('radio', { name: t('ja', 'schema.view.references') }).check();
    await expect(panel.getByRole('status').last()).toHaveText(
      t('ja', 'schemaMap.referenceSummary', { count: 1, resolved: 1, unresolved: 0 }),
    );
    await expectNoAxeViolations(page);
    await panel.getByRole('radio', { name: t('ja', 'schema.view.required') }).check();
    await expect(
      panel.getByRole('table', { name: t('ja', 'schemaMap.requiredCaption') }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
  });
});

test.describe('Connect (M4)', () => {
  test('saves a document as XML and converts the XML back', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'sample.json');
    // A duplicate key and an integer beyond 2^53.
    const problems = page.getByRole('tab', { name: /^Problems/ });
    await expect(problems).toHaveText(t('en', 'panel.problemsCount', { count: 2 }));
    await page.getByRole('tab', { name: t('en', 'panel.convert') }).click();
    const panel = page.getByRole('tabpanel');
    await expectNoAxeViolations(page);

    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: t('en', 'convert.saveXml') }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('sample.xml');
    const xml = await downloadedText(file);
    expect(xml).toContain('<map xmlns="http://www.w3.org/2005/xpath-functions">');
    expect(xml).toContain('>12345678901234567890</number>');
    await expect(panel.getByRole('status')).toContainText(
      t('en', 'convert.saved', { name: 'sample.xml' }),
    );

    await page.getByTestId('xml-input').setInputFiles({
      name: 'sample.xml',
      mimeType: 'application/xml',
      buffer: Buffer.from(xml, 'utf-8'),
    });
    await expect(panel.getByRole('status')).toContainText(
      t('en', 'convert.converted', {
        source: 'sample.xml',
        target: 'sample.json',
        encoding: 'utf-8',
      }),
    );
    // Duplicate keys and the big integer survive the round trip, so the warnings are the same.
    await expect(problems).toHaveText(t('en', 'panel.problemsCount', { count: 2 }));
    await expect(page.getByTestId('format')).toHaveText(t('en', 'format.json'));
  });

  test('converts any XML with JsonML from pasted text by keyboard', async ({ page }) => {
    await openApp(page);
    const convertTab = page.getByRole('tab', { name: t('en', 'panel.convert') });
    await page.getByRole('tab', { name: /^Problems/ }).focus();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await expect(convertTab).toBeFocused();
    const panel = page.getByRole('tabpanel');
    const mapping = panel.getByLabel(t('en', 'convert.mapping'));
    await mapping.selectOption('jsonml');
    await panel
      .getByLabel(t('en', 'convert.xmlText'))
      .fill('<!-- note --><order id="7"><item>pen</item>\n<item>ink</item></order>');
    await panel.getByRole('button', { name: t('en', 'convert.convertText') }).focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status')).toContainText(
      t('en', 'convert.converted', {
        source: t('en', 'convert.pastedName'),
        target: 'converted.json',
        encoding: 'utf-8',
      }),
    );
    await expect(panel.getByRole('status')).toContainText(
      t('en', 'convert.lost', {
        items: [
          t('en', 'convert.lost.comments', { count: 1 }),
          t('en', 'convert.lost.whitespace', { count: 1 }),
        ].join(t('en', 'convert.listSeparator')),
      }),
    );
    await expect(editorContent(page)).toContainText('"order"');
    await expect(editorContent(page)).toContainText('"id": "7"');

    // XML in the JSON representation only is refused with the XPath mapping.
    await mapping.selectOption('xpath');
    await panel.getByLabel(t('en', 'convert.xmlText')).fill('<order/>');
    await panel.getByRole('button', { name: t('en', 'convert.convertText') }).click();
    await expect(panel.getByRole('status')).toContainText(
      t('en', 'convert.error.xml', {
        line: 1,
        column: 1,
        message: t('en', 'convert.error.code.not-json-xml', { name: 'order' }),
      }),
    );
    await expectNoAxeViolationsExceptFirefox(page);
  });

  test('converts in Japanese', async ({ page }) => {
    await openApp(page, 'ja');
    await page.getByRole('tab', { name: t('ja', 'panel.convert') }).click();
    const panel = page.getByRole('tabpanel');
    await panel.getByLabel(t('ja', 'convert.mapping')).selectOption('jsonml');
    await panel.getByLabel(t('ja', 'convert.xmlText')).fill('<名前>値</名前>');
    await panel.getByRole('button', { name: t('ja', 'convert.convertText') }).click();
    await expect(panel.getByRole('status')).toContainText(
      t('ja', 'convert.converted', {
        source: t('ja', 'convert.pastedName'),
        target: 'converted.json',
        encoding: 'utf-8',
      }),
    );
    await expect(editorContent(page)).toContainText('"名前"');
    await expectNoAxeViolationsExceptFirefox(page);
  });

  test('recognizes a CSAF advisory and summarizes it', async ({ page }) => {
    await openApp(page);
    await openFixture(page, 'advisory.csaf.json');
    await expect(page.getByTestId('profile')).toHaveText(
      t('en', 'profile.status', { name: 'CSAF', version: '2.0' }),
    );
    await page.getByRole('tab', { name: t('en', 'panel.stats') }).click();
    const panel = page.getByRole('tabpanel');
    const table = panel.getByRole('table', {
      name: t('en', 'profile.caption', { name: 'CSAF', version: '2.0' }),
    });
    await expect(
      table.getByRole('row', { name: new RegExp(t('en', 'profile.fact.products')) }),
    ).toContainText('2');
    await table.getByRole('button', { name: 'EXAMPLE-2026-0001' }).click();
    await expect(page.getByTestId('pointer')).toHaveText('/document/tracking/id');
    await expect(panel.getByText(t('en', 'profile.schemaNote', { name: 'CSAF' }))).toBeVisible();
    await expectNoAxeViolations(page);

    await page.getByRole('combobox', { name: t('en', 'toolbar.language') }).selectOption('ja');
    await expect(
      panel.getByRole('table', {
        name: t('ja', 'profile.caption', { name: 'CSAF', version: '2.0' }),
      }),
    ).toBeVisible();
    await expect(
      panel.getByRole('rowheader', { name: t('ja', 'profile.fact.vulnerabilities') }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('keeps documents and schemas in a project, exports and imports ZIP, and saves it', async ({
    page,
  }) => {
    await openApp(page);
    await openFixture(page, 'people.json');
    await page.getByRole('tab', { name: t('en', 'panel.schema') }).click();
    await page
      .getByTestId('schema-input')
      .setInputFiles([fixture('people.schema.json'), fixture('defs.schema.json')]);
    await expect(page.getByRole('status').first()).toHaveText(
      t('en', 'notice.schemasLoaded', { names: 'people.schema.json, defs.schema.json' }),
    );
    await page.getByRole('tab', { name: t('en', 'panel.project') }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('status')).toHaveText(t('en', 'project.hint'));
    await panel.getByLabel(t('en', 'project.name')).fill('Shop data');
    await panel.getByRole('button', { name: t('en', 'project.addCurrent') }).click();
    await page
      .getByTestId('project-files-input')
      .setInputFiles([fixture('people-v2.json'), fixture('sample.json')]);
    const documents = panel.getByRole('table', {
      name: t('en', 'project.documentsCaption', { count: 3 }),
    });
    await expect(documents.getByRole('row')).toHaveCount(4);
    await expect(
      documents.getByRole('combobox', {
        name: t('en', 'project.schemaFor', { name: 'people.json' }),
      }),
    ).toHaveValue('people.schema.json');
    await expectNoAxeViolations(page);

    await documents.getByRole('button', { name: 'sample.json', exact: true }).click();
    await expect(editorContent(page)).toContainText('Corner shop');

    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: t('en', 'project.export') }).click();
    const file = await download;
    // WebKit replaces the space in download names.
    expect(file.suggestedFilename()).toMatch(/^Shop[ _]data\.zip$/);
    const zip = await readFile(await file.path());

    page.once('dialog', (dialog) => void dialog.accept());
    await panel.getByRole('button', { name: t('en', 'project.new') }).click();
    await expect(panel.getByRole('status')).toHaveText(t('en', 'project.cleared'));
    await page.getByTestId('project-zip-input').setInputFiles({
      name: 'Shop data.zip',
      mimeType: 'application/zip',
      buffer: zip,
    });
    await expect(panel.getByRole('status')).toHaveText(
      t('en', 'project.imported', { name: 'Shop data', documents: 3, schemas: 2 }),
    );
    await expect(documents.getByRole('row')).toHaveCount(4);
    await expect(
      documents.getByRole('combobox', {
        name: t('en', 'project.schemaFor', { name: 'people.json' }),
      }),
    ).toHaveValue('people.schema.json');
    // The document that was open when exporting is open again.
    await expect(editorContent(page)).toContainText('Corner shop');

    await panel.getByRole('button', { name: t('en', 'project.save') }).click();
    await expect(panel.getByRole('status')).toHaveText(
      t('en', 'project.saved', { name: 'Shop data' }),
    );
    await page.reload();
    await page.getByRole('tab', { name: t('en', 'panel.project') }).click();
    const saved = page
      .getByRole('tabpanel')
      .getByRole('table', { name: t('en', 'project.savedCaption') });
    await saved
      .getByRole('button', { name: t('en', 'project.openSavedNamed', { name: 'Shop data' }) })
      .click();
    await expect(page.getByRole('tabpanel').getByRole('status')).toHaveText(
      t('en', 'project.loaded', { name: 'Shop data', documents: 3, schemas: 2 }),
    );
    await expectNoAxeViolations(page);
  });

  test('shows the project tab in Japanese', async ({ page }) => {
    await openApp(page, 'ja');
    await page.getByRole('tab', { name: t('ja', 'panel.project') }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('status')).toHaveText(t('ja', 'project.hint'));
    await openFixture(page, 'sample.json');
    await panel.getByRole('button', { name: t('ja', 'project.addCurrent') }).click();
    await expect(panel.getByRole('status')).toHaveText(
      t('ja', 'project.added', { name: 'sample.json' }),
    );
    await expectNoAxeViolations(page);
  });

  test('receives a document from a same-origin page that opened it', async ({ page }) => {
    await openApp(page);
    const popup = page.waitForEvent('popup');
    await page.evaluate(() => {
      const target = window.open('./#receive', '_blank');
      window.addEventListener('message', (event) => {
        const data = event.data as { type?: string } | null;
        if (
          event.origin === location.origin &&
          event.source === target &&
          data?.type === 'braceglass:ready'
        ) {
          target?.postMessage(
            {
              type: 'braceglass:open',
              version: 1,
              name: 'catalog.xml',
              mediaType: 'application/xml',
              text: '<catalog><book id="1">Rivers</book></catalog>',
              mapping: 'jsonml',
            },
            location.origin,
          );
        }
      });
    });
    const received = await popup;
    await expect(received.getByRole('tabpanel').getByRole('status')).toContainText(
      t('en', 'convert.converted', {
        source: 'catalog.xml',
        target: 'catalog.json',
        encoding: 'utf-8',
      }),
    );
    await expect(editorContent(received)).toContainText('"Rivers"');
    expect(new URL(received.url()).hash).toBe('');
  });
});

test.describe('About (v1)', () => {
  for (const locale of ['en', 'ja'] as const) {
    test(`describes the app in the About box (${locale})`, async ({ page }) => {
      await openApp(page, locale);
      await page.getByRole('button', { name: t(locale, 'toolbar.about') }).click();
      const dialog = page.getByRole('dialog', { name: t(locale, 'about.title') });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(t(locale, 'about.storage'))).toBeVisible();
      await expect(dialog.getByText(t(locale, 'about.standards'))).toBeVisible();
      await expect(dialog.getByText(t(locale, 'about.profiles'))).toBeVisible();
      await expect(
        dialog.getByText(
          t(locale, 'about.limits', {
            full: t(locale, 'size.mb', { value: '8' }),
            large: t(locale, 'size.mb', { value: '48' }),
            huge: t(locale, 'size.mb', { value: '128' }),
          }),
        ),
      ).toBeVisible();
      await expect(dialog.getByRole('link', { name: t(locale, 'about.docs') })).toHaveAttribute(
        'href',
        locale === 'ja'
          ? 'https://github.com/Lex0xF0C/Braceglass/blob/main/README.ja.md'
          : 'https://github.com/Lex0xF0C/Braceglass#readme',
      );
      await expectNoAxeViolations(page);
      await dialog.getByRole('button', { name: t(locale, 'about.close') }).press('Enter');
      await expect(dialog).toBeHidden();
    });
  }
});
