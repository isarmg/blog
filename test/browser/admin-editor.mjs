import assert from 'node:assert/strict';
import { article, fixtureImageBytes, mockApi, session } from './browser-fixtures.mjs';
import { expect } from './dependencies.mjs';
import { browserSuite } from './suite.mjs';

browserSuite('admin editor contracts', {
  'a mismatched article cannot become the editable draft': async (browser, base) => {
    const page = await browser.newPage({ locale: 'en' });
    try {
      await mockApi(page, { authenticated: true });
      const path = '**/api/v1/content/articles/1';
      const wrongArticle = route => route.fulfill({ json: { ...article, id: 2 } });
      await page.route(path, wrongArticle);
      await page.goto(`${base}/admin?lang=en#edit/1`);
      const error = page.getByRole('alert').filter({ hasText: 'Unable to load article' });
      const body = page.getByRole('textbox', { name: 'Markdown content', exact: true });
      await expect(error).toBeVisible();
      await expect(body).toHaveCount(0);
      await page.unroute(path, wrongArticle);
      await error.getByRole('button', { name: 'Try again', exact: true }).click();
      await expect(body).toHaveValue(article.article_content);
    } finally {
      await page.close();
    }
  },

  'file selection is distinct from upload and the same file can be selected again': async (browser, base) => {
    const page = await browser.newPage({ locale: 'en', viewport: { width: 390, height: 720 } });
    const image = { name: '示例.png', mimeType: 'image/png', buffer: fixtureImageBytes };
    let upload;
    try {
      await mockApi(page, { authenticated: true });
      await page.route('**/api/v1/content/upload', route => {
        const request = route.request();
        assert.equal(request.method(), 'POST');
        assert.equal(request.headers()['x-file-name'], encodeURIComponent(image.name));
        assert.equal(request.headers()['x-csrf-token'], session.csrf_token);
        assert.deepEqual(request.postDataBuffer(), image.buffer);
        upload = route;
      });
      await page.goto(`${base}/admin?lang=en#resources`);
      const file = page.getByLabel('Image (PNG/JPEG/GIF/WebP)', { exact: true });
      const picker = page.getByRole('button', { name: 'Choose file: Image (PNG/JPEG/GIF/WebP)', exact: true });
      async function choose() {
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), picker.press('Enter')]);
        await chooser.setFiles(image);
        await expect(picker).toHaveAccessibleDescription(image.name);
      }
      await expect(file).toBeHidden();
      await choose();
      assert.equal(upload, undefined);
      await page.getByRole('button', { name: 'Upload', exact: true }).click();
      await expect.poll(() => Boolean(upload)).toBe(true);
      await expect(picker).toBeDisabled();
      await upload.fulfill({ json: {
        id: 1, path: `/media/${'a'.repeat(64)}.png`, mime_type: image.mimeType, size: image.buffer.length,
      } });
      await expect(picker).toBeEnabled();
      await expect(picker).toHaveAccessibleDescription('No file chosen');
      assert.equal(await file.evaluate(node => node.files.length), 0);
      await choose();
    } finally {
      await page.close();
    }
  },
});
