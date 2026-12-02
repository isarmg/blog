import assert from 'node:assert/strict';
import { expect } from './dependencies.mjs';
import { mockApi } from './browser-fixtures.mjs';
import { browserSuite } from './suite.mjs';

const category = (id, name) => ({
  id, sort_name: name, sort_description: null, priority: 0, article_count: 0,
});
const label = (id, name) => ({
  id, label_name: name, label_description: null, sort_id: 1,
});

async function workflow(browser, base, { hash, listPath, tableName, inputName, record, fields }) {
  const page = await browser.newPage({ locale: 'en' });
  const writePath = `/api/v1/content/${hash}`;
  const firstRecord = record(1, 'First item');
  const secondRecord = record(2, 'Second item');
  const writes = [];
  let items = [firstRecord, secondRecord];
  let deleteReply;
  let pendingRead;
  let holdRead = false;

  try {
    page.on('dialog', dialog => dialog.accept());
    await mockApi(page, { authenticated: true });
    await page.route(url => url.pathname === listPath, route => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (holdRead) {
        pendingRead = route;
        return;
      }
      return route.fulfill({ json: items });
    });
    // Playwright prioritizes later routes; GET delegates to the list fixture.
    await page.route(url => url.pathname === writePath || url.pathname.startsWith(writePath + '/'), route => {
      const request = route.request();
      if (request.method() === 'GET') return route.fallback();
      writes.push({ method: request.method(), path: new URL(request.url()).pathname });
      if (request.method() === 'DELETE') {
        deleteReply = route;
        return;
      }
      const body = request.postDataJSON();
      assert.deepEqual(Object.keys(body).sort(), fields);
      assert.equal(body.name, 'Newer draft');
      items = [record(2, body.name)];
      return route.fulfill({ json: items[0] });
    });

    await page.goto(`${base}/admin?lang=en#${hash}`);
    const table = page.getByRole('table', { name: tableName, exact: true });
    const first = table.getByRole('row').filter({ hasText: 'First item' });
    const second = table.getByRole('row').filter({ hasText: 'Second item' });
    const input = page.getByRole('textbox', { name: inputName, exact: true });
    const save = page.getByRole('button', { name: 'Save changes', exact: true });
    const remove = first.getByRole('button', { name: 'Delete', exact: true });
    const editSecond = second.getByRole('button', { name: 'Edit', exact: true });

    await first.getByRole('button', { name: 'Edit', exact: true }).click();
    await input.fill('First draft');
    await remove.click();
    await expect.poll(() => writes.length).toBe(1);
    await expect(save).toBeDisabled();

    await editSecond.click();
    await input.fill('Newer draft');
    await expect(save).toBeEnabled();
    await deleteReply.fulfill({ status: 503, json: { code: 'unavailable' } });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(input).toHaveValue('Newer draft');

    // Leave a read in flight while the deletion commits. The old snapshot can
    // no longer revive the removed row or clobber the other row's draft.
    holdRead = true;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => Boolean(pendingRead)).toBe(true);
    const staleRead = pendingRead;
    pendingRead = undefined;
    await remove.click();
    await expect.poll(() => writes.length).toBe(2);
    items = [secondRecord];
    await deleteReply.fulfill({ json: { deleted: true } });
    await expect.poll(() => Boolean(pendingRead)).toBe(true);
    await expect(first).toHaveCount(0);
    await staleRead.fulfill({ json: [firstRecord, secondRecord] }).catch(() => {
      // Some engines reject fulfillment when the page already canceled the read.
    });
    await pendingRead.fulfill({ status: 503, json: { code: 'unavailable' } });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(first).toHaveCount(0);
    await expect(second).toBeVisible();
    await expect(input).toHaveValue('Newer draft');

    holdRead = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await save.click();
    await expect(table.getByRole('cell', { name: 'Newer draft', exact: true })).toBeVisible();
    assert.deepEqual(writes, [
      { method: 'DELETE', path: `${writePath}/1` },
      { method: 'DELETE', path: `${writePath}/1` },
      { method: 'PUT', path: `${writePath}/2` },
    ]);
  } finally {
    await page.close();
  }
}

browserSuite('admin taxonomy', {
  'category deletion, refresh and edit stay independent': (browser, base) => workflow(browser, base, {
    hash: 'categories', listPath: '/api/v1/categories', tableName: 'Category list',
    inputName: 'Category name', record: category, fields: ['description', 'name', 'priority'],
  }),
  'tag deletion, refresh and edit stay independent': (browser, base) => workflow(browser, base, {
    hash: 'labels', listPath: '/api/v1/content/labels', tableName: 'Tag list',
    inputName: 'Tag name', record: label, fields: ['description', 'name', 'sort_id'],
  }),
});
