import assert from 'node:assert/strict';
import { chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { article, mockApi, summary, waitForApplication } from './browser-fixtures.mjs';

const server = await preview();
const base = server.url.origin;
try {
  const response = await fetch(`${base}/assets/blog-assets.json`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { format: 1, bundler: 'vite', runtime: 'react' });

  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ locale: 'en', viewport: { width: 1024, height: 800 } });
      const errors = [];
      const modules = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', response => {
        if (/\/assets\/.*\.js$/.test(new URL(response.url()).pathname)) modules.push(response);
      });
      await mockApi(page, { authenticated: true });

      await page.goto(`${base}/?lang=en`);
      await waitForApplication(page);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Believe in the power of stories');
      await expect(page.getByRole('link', { name: /articles/i }).first()).toBeVisible();
      assert.ok(modules.some(response => /\/assets\/PublicApp-/.test(response.url())));
      assert.ok(modules.every(response => !/\/assets\/AdminApp-/.test(response.url())));

      await page.goto(`${base}/article/1?lang=en`);
      await waitForApplication(page);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(article.article_title);
      await expect(page.locator('.article-markdown')).toContainText('中文正文');
      await expect(page.getByRole('button', { name: 'Copy code', exact: true })).toBeVisible();

      modules.length = 0;
      await page.goto(`${base}/admin?lang=en#articles`);
      await waitForApplication(page);
      const region = page.getByRole('region', { name: 'Articles', exact: true });
      await expect(region).toBeVisible();
      await expect(region.getByText(summary.article_title, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Add article', exact: true }).click();
      await expect(page).toHaveTitle('Add article · blog');
      await page.getByLabel('Markdown content', { exact: true }).fill('## Draft preview');
      await page.getByRole('button', { name: 'Preview content', exact: true }).click();
      await expect(page.locator('.editor-markdown-preview')).toContainText('Draft preview');

      assert.ok(modules.some(response => /\/assets\/AdminApp-/.test(response.url())));
      assert.ok(modules.every(response => !/\/assets\/PublicApp-/.test(response.url())));
      assert.ok(modules.every(response => response.ok() || response.status() === 304));
      assert.deepEqual(errors, []);
      console.log(`${engine.name()}: React routes, admin navigation and Markdown preview passed`);
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
