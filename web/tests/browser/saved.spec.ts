import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function records(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('kernellab-experiments', 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      return await new Promise<import('../../src/saved/records').SavedRecord[]>(
        (resolve, reject) => {
          const tx = db.transaction('experiments', 'readonly');
          let values: import('../../src/saved/records').SavedRecord[];
          tx.objectStore('experiments').getAll().onsuccess = (e) => {
            values = (e.target as IDBRequest).result;
          };
          tx.oncomplete = () => resolve(values);
          tx.onabort = () => reject(tx.error);
        },
      );
    } finally {
      db.close();
    }
  });
}
async function save(page: Page, name: string) {
  await page.getByLabel('Experiment name').fill(name);
  await page
    .getByRole('button', { name: 'Save experiment', exact: true })
    .click();
  await expect(
    page.getByText(`Saved “${name}” locally.`, { exact: false }),
  ).toBeVisible();
}
async function clear(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        if (!globalThis.indexedDB) {
          resolve();
          return;
        }
        const r = indexedDB.deleteDatabase('kernellab-experiments');
        r.onsuccess = () => resolve();
        r.onerror = () => reject(r.error);
        r.onblocked = () => reject(new Error('Test database still open'));
      }),
  );
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    (window as unknown as { requestKinds: string[] }).requestKinds = [];
    Worker.prototype.postMessage = function (
      message: { kind: string },
      options?: StructuredSerializeOptions | Transferable[],
    ) {
      (window as unknown as { requestKinds: string[] }).requestKinds.push(
        message.kind,
      );
      send.call(
        this,
        message,
        Array.isArray(options) ? { transfer: options } : options,
      );
    };
  });
});
test.afterEach(async ({ page }) => {
  await clear(page);
});
for (const [module, sweep, generated, theme, width] of [
  ['cpu', false, false, 'light', 375],
  ['cpu', true, true, 'dark', 1280],
  ['memory', false, true, 'dark', 375],
  ['memory', true, false, 'light', 1280],
] as const) {
  test(`save reload open rerun and delete ${module} ${sweep ? 'sweep' : 'comparison'} ${theme}`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 850 });
    await page.goto('./#/experiments');
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    await page.getByLabel('Experiment module').selectOption(module);
    if (sweep) await page.getByLabel('Experiment type').selectOption('sweep');
    if (generated) {
      await page.getByLabel('Workload source').selectOption('generated');
      await page
        .getByLabel(module === 'cpu' ? 'Process count' : 'Reference count', {
          exact: true,
        })
        .fill('20');
      await page.getByRole('button', { name: 'Generate workload' }).click();
    }
    const runLabel = sweep ? 'Run sweep' : 'Compare algorithms';
    await expect(page.getByRole('button', { name: runLabel })).toBeEnabled();
    await page.getByRole('button', { name: runLabel }).click();
    await expect(
      page.getByRole('button', { name: 'Save experiment', exact: true }),
    ).toBeVisible();
    const table = page.getByRole('table', {
      name:
        module === 'cpu'
          ? sweep
            ? 'CPU parameter sweep results'
            : 'CPU algorithm comparison'
          : sweep
            ? 'Memory parameter sweep results'
            : 'Page replacement algorithm comparison',
      exact: true,
    });
    const original = await table.innerText();
    await save(page, 'Local study');
    const stored = await records(page);
    expect(stored).toHaveLength(1);
    expect(stored[0].inputMode).toBe(generated ? 'generated' : 'manual');
    expect(stored[0].comparison.status).toBe('success');
    if (generated)
      expect(
        stored[0].comparison.snapshot.provenance?.workload.generatorVersion,
      ).toBeTruthy();
    await page.reload();
    await page
      .getByRole('link', { name: 'Saved Experiments', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Local study' }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath('saved-list.png'),
      fullPage: true,
    });
    const open = page.getByRole('button', {
      name: 'Open Local study',
      exact: true,
    });
    await open.focus();
    await expect(open).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { name: 'Experiments', exact: true }),
    ).toBeFocused();
    await expect(
      page.getByText('Saved results:', { exact: false }),
    ).toBeVisible();
    await expect(table).toHaveText(original.replace(/\s+/g, ' '), {
      useInnerText: true,
    });
    expect(await table.innerText()).toBe(original);
    const kinds = await page.evaluate(
      () => (window as unknown as { requestKinds: string[] }).requestKinds,
    );
    expect(kinds.length).toBe(stored[0].comparison.rows.length);
    expect(kinds.every((kind) => kind === module)).toBe(true);
    await page.screenshot({
      path: info.outputPath('restored-results.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: runLabel }).click();
    await expect(
      page.getByText('Saved results:', { exact: false }),
    ).not.toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Save experiment', exact: true }),
    ).toBeVisible();
    expect(await table.innerText()).toBe(original);
    await page
      .getByRole('link', { name: 'Saved Experiments', exact: true })
      .click();
    await page.getByRole('button', { name: 'Delete Local study' }).click();
    expect(await records(page)).toHaveLength(1);
    await page.getByRole('button', { name: 'Keep record' }).click();
    expect(await records(page)).toHaveLength(1);
    await page.getByRole('button', { name: 'Delete Local study' }).click();
    await page.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(
      page.getByText('No saved experiments yet.', { exact: false }),
    ).toBeVisible();
    expect(await records(page)).toHaveLength(0);
    expect(errors).toEqual([]);
  });
}
test('cancelled saved sweep stays incomplete after reload and opening', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  await page.getByLabel('Experiment module').selectOption('memory');
  await page.getByLabel('Experiment type').selectOption('sweep');
  await page.getByLabel('Workload source').selectOption('generated');
  await page.getByLabel('Reference count', { exact: true }).fill('40000');
  await page.getByRole('button', { name: 'Generate workload' }).click();
  await expect(page.getByRole('button', { name: 'Run sweep' })).toBeEnabled();
  await page.getByRole('button', { name: 'Run sweep' }).click();
  await expect(page.getByLabel('Execution progress')).toContainText(
    /references completed/,
  );
  await page.getByRole('button', { name: 'Cancel sweep' }).click();
  await expect(
    page.getByRole('button', { name: 'Save experiment', exact: true }),
  ).toBeVisible();
  await save(page, 'Cancelled study');
  const original = (await records(page))[0];
  expect(original.comparison.status).toBe('cancelled');
  await page.reload();
  await page
    .getByRole('link', { name: 'Saved Experiments', exact: true })
    .click();
  await expect(page.getByText('Incomplete — cancelled')).toBeVisible();
  await page.getByRole('button', { name: 'Open Cancelled study' }).click();
  await expect(
    page.getByText('Saved results:', { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText('Incomplete sweep:', { exact: false }),
  ).toBeVisible();
  const table = page.getByRole('table', {
    name: 'Memory parameter sweep results',
    exact: true,
  });
  await expect(table).toContainText('cancelled');
  await expect(table).toContainText('not run');
  expect((await records(page))[0]).toEqual(original);
});
test('transaction abort after add success, quota failure, retry, corrupt records and failed deletion keep data intact', async ({
  page,
}) => {
  await page.goto('./#/experiments');
  await page.getByRole('button', { name: 'Compare algorithms' }).click();
  await expect(page.getByLabel('Experiment name')).toBeVisible();
  await page.getByLabel('Experiment name').fill('Robust study');
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    (window as unknown as { restoreAdd: () => void }).restoreAdd = () => {
      IDBObjectStore.prototype.add = add;
    };
    IDBObjectStore.prototype.add = function (value, key) {
      const request = add.call(this, value, key);
      const tx = this.transaction;
      request.addEventListener('success', () => tx.abort());
      return request;
    };
  });
  await page
    .getByRole('button', { name: 'Save experiment', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText('aborted');
  expect(await records(page)).toHaveLength(0);
  await page.evaluate(() => {
    IDBObjectStore.prototype.add = function () {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await page
    .getByRole('button', { name: 'Save experiment', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText('storage is full');
  await page.evaluate(() =>
    (window as unknown as { restoreAdd: () => void }).restoreAdd(),
  );
  await save(page, 'Robust study');
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open('kernellab-experiments', 1);
      r.onsuccess = () => resolve(r.result);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction('experiments', 'readwrite');
      const store = tx.objectStore('experiments');
      store.add({ id: 'future', formatVersion: 999 });
      store.add({ id: 'bad', formatVersion: 1, name: 'bad' });
      tx.oncomplete = () => resolve();
    });
    db.close();
  });
  await page
    .getByRole('link', { name: 'Saved Experiments', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Robust study' }),
  ).toBeVisible();
  await expect(
    page.getByText('Unsupported saved-record format version.', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByText('Corrupt or oversized record:', { exact: false }),
  ).toBeVisible();
  await page.evaluate(() => {
    const remove = IDBObjectStore.prototype.delete;
    (window as unknown as { restoreDelete: () => void }).restoreDelete = () => {
      IDBObjectStore.prototype.delete = remove;
    };
    IDBObjectStore.prototype.delete = function (key) {
      const request = remove.call(this, key);
      const tx = this.transaction;
      request.addEventListener('success', () => tx.abort());
      return request;
    };
  });
  await page.getByRole('button', { name: 'Delete Robust study' }).click();
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(page.getByRole('alert')).toContainText('aborted');
  await expect(
    page.getByRole('heading', { name: 'Robust study' }),
  ).toBeVisible();
  expect(await records(page)).toHaveLength(3);
  await page.evaluate(() =>
    (window as unknown as { restoreDelete: () => void }).restoreDelete(),
  );
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(
    page.getByRole('heading', { name: 'Robust study' }),
  ).not.toBeVisible();
  await page
    .getByRole('button', { name: 'Delete unavailable record' })
    .first()
    .click();
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  expect(await records(page)).toHaveLength(1);
});
test('unavailable IndexedDB gives a visible error and allows retry', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
  });
  await page.goto('./#/saved');
  await expect(page.getByRole('alert')).toContainText(
    'IndexedDB is not supported',
  );
  await expect(
    page.getByRole('button', { name: 'Refresh saved experiments' }),
  ).toBeEnabled();
});

test('quantum-only records preserve empty unrelated selections, long names fit narrow screens, and edits invalidate saved results', async ({
  page,
}) => {
  const name = 'X'.repeat(200);
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto('./#/experiments');
  await page.getByLabel('FCFS', { exact: true }).uncheck();
  await page.getByLabel('SJF', { exact: true }).uncheck();
  await page.getByLabel('Experiment type').selectOption('sweep');
  await page.getByLabel('Sweep parameter').selectOption('quantum');
  await page.getByLabel('Sweep start').fill('1');
  await page.getByLabel('Sweep end').fill('3');
  await page.getByRole('button', { name: 'Run sweep' }).click();
  await expect(page.getByLabel('Experiment name')).toBeVisible();
  await save(page, name);
  const saved = (await records(page))[0];
  expect(saved.configuration.selected).toEqual([]);
  await page
    .getByRole('link', { name: 'Saved Experiments', exact: true })
    .click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole('button', { name: `Open ${name}`, exact: true }).click();
  await expect(
    page.getByText('Saved results:', { exact: false }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByLabel('Sweep end').fill('4');
  await expect(
    page.getByText('Saved results:', { exact: false }),
  ).not.toBeVisible();
  await expect(
    page.getByRole('table', {
      name: 'CPU parameter sweep results',
      exact: true,
    }),
  ).not.toBeVisible();
  await page
    .getByRole('link', { name: 'Saved Experiments', exact: true })
    .click();
  await page
    .getByRole('button', { name: `Delete ${name}`, exact: true })
    .click();
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(
    page.getByText('No saved experiments yet.', { exact: false }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Experiments', exact: true }).click();
  await expect(
    page.getByText('Saved results:', { exact: false }),
  ).not.toBeVisible();
});
