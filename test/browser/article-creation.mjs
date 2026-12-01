import assert from 'node:assert/strict';
import { expect } from './dependencies.mjs';
import { article } from './browser-fixtures.mjs';

export async function articleRecovery(page, base) {
  const requests = [], receipts = new Map();
  const response = input => {
    const { password, ...draft } = input;
    return { ...article, ...draft, id: 77, view_status: input.view_status ? 1 : 0,
      recommend_status: input.recommend_status ? 1 : 0, comment_status: input.comment_status ? 1 : 0,
      password_required: password ? 1 : 0 };
  };
  await page.route('**/api/v1/content/labels', route => route.fulfill({ json: [
    { id: 1, sort_id: 1, label_name: 'Tag', label_description: null },
  ] }));
  await page.route(/\/api\/v1\/content\/articles(?:\/77)?$/, route => {
    const request = route.request();
    if (!['POST', 'PUT'].includes(request.method())) return route.fallback();
    const input = request.postDataJSON(), key = request.headers()['idempotency-key'];
    requests.push({ method: request.method(), path: new URL(request.url()).pathname, input, key });
    if (request.method() === 'PUT') {
      return route.fulfill({ json: requests.length === 3 ? { id: 77 } : response(input) });
    }
    assert.ok(key);
    if (!receipts.has(key)) { receipts.set(key, input); return route.abort('failed'); }
    assert.deepEqual(input, receipts.get(key));
    return route.fulfill({ json: { ...response(input), article_title: 'Original article edited elsewhere' } });
  });
  await page.goto(`${base}admin?lang=en#new`);
  const title = page.getByRole('textbox', { name: 'Title', exact: true });
  const content = page.getByRole('textbox', { name: 'Markdown content', exact: true });
  await title.fill('x'.repeat(121));
  await content.fill('Original body');
  await page.getByRole('combobox', { name: 'Category', exact: true }).click();
  await page.getByRole('option', { name: '中文分类', exact: true }).click();
  await page.getByRole('combobox', { name: 'Tags', exact: true }).click();
  await page.getByRole('option', { name: 'Tag', exact: true }).click();
  await page.getByRole('button', { name: 'Save article', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Use no more than 120 characters');
  assert.equal(requests.length, 0);
  await title.fill('😀'.repeat(100));
  await expect(title).toHaveValue('😀'.repeat(100));
  await page.getByRole('button', { name: 'Save article', exact: true }).click();
  const confirm = page.getByRole('button', { name: 'Confirm original article', exact: true });
  await expect(confirm).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Save article', exact: true })).toBeDisabled();
  await title.fill('Newer article title');
  await content.fill('');
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Save article', exact: true })).toBeEnabled();
  await expect(title).toHaveValue('Newer article title');
  await expect(content).toHaveValue('');
  assert.equal(receipts.size, 1);
  assert.deepEqual(requests[1], requests[0]);
  assert.equal([...requests[0].input.article_title].length, 100);
  await content.fill('Newer body');
  await page.getByRole('button', { name: 'Save article', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('The operation result could not be confirmed.');
  await expect(title).toHaveValue('Newer article title');
  await expect(content).toHaveValue('Newer body');
  await page.getByRole('button', { name: 'Save article', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Articles', exact: true })).toBeVisible();
  assert.equal(requests[2].method, 'PUT');
  assert.equal(requests[2].key, undefined);
  assert.equal(requests[2].path, '/api/v1/content/articles/77');
  assert.equal(requests[2].input.article_title, 'Newer article title');
  assert.deepEqual(requests[3], requests[2]);
}
