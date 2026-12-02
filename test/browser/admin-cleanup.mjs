import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium, firefox, expect } from './dependencies.mjs';
import { AxeBuilder } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { article, mockApi, pageOf, session } from './browser-fixtures.mjs';

const output = process.env.BLOG_UI_ARTIFACT_DIR;
if (output) await mkdir(output, { recursive: true });
const server = await preview();
const base = server.url.origin;
const image = { name: '旅行图片.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') };

async function checkFilePickerAppearance(button) {
  await expect(button).toHaveCSS('clip-path', 'none');
  await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const box = await button.boundingBox();
  assert.ok(box && Math.abs(box.height - 36) <= .1, 'File chooser keeps the compact administration row height');
}

async function choose(page, button, keyboard = false) {
  const dialog = page.waitForEvent('filechooser');
  if (keyboard) { await button.focus(); await button.press('Enter'); }
  else await button.click();
  await (await dialog).setFiles(image);
}

try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      for (const language of ['zh-CN', 'en']) {
        const english = language === 'en', width = english ? 1280 : 390;
        const context = await browser.newContext({ locale: language, viewport: { width, height: 900 }, colorScheme: english ? 'dark' : 'light' });
        try {
          const page = await context.newPage(), errors = [], removedCalls = [], uploads = [], pending = [];
          page.on('pageerror', error => errors.push(error.message));
          page.on('request', request => { if (/\/api\/v1\/content\/users(?:\/|\?|$)/.test(request.url())) removedCalls.push(request.url()); });
          await mockApi(page, { authenticated: true });
          await page.route('**/api/v1/content/upload', route => {
            const request = route.request();
            assert.equal(request.method(), 'POST');
            assert.equal(request.headers()['content-type'], image.mimeType);
            assert.equal(request.headers()['x-file-name'], encodeURIComponent(image.name));
            assert.equal(request.headers()['x-csrf-token'], session.csrf_token);
            assert.deepEqual(request.postDataBuffer(), image.buffer);
            uploads.push(request);
            pending.push(() => route.fulfill({ json: { id: uploads.length, path: `/media/${String(uploads.length).repeat(64)}.png`, mime_type: image.mimeType, size: image.buffer.length } }));
          });
          const fieldLabel = english ? 'Image (PNG/JPEG/GIF/WebP)' : '上传图片（PNG、JPEG、GIF、WebP）';
          const triggerName = label => (english ? 'Choose file: ' : '选择文件：') + label;
          await page.goto(`${base}/admin?lang=${language}#dashboard`);
          await expect(page.getByRole('region', { name: english ? 'Overview' : '总览', exact: true })).toBeVisible();
          await expect(page.locator('a[href$="#users"]')).toHaveCount(0);
          const navigation = page.getByRole('navigation', { name: english ? 'Administration navigation' : '后台导航', exact: true });
          await expect(navigation.getByRole('button')).toHaveCount(13);
          await navigation.getByRole('button', { name: english ? 'Comments' : '评论管理', exact: true }).click();
          await expect(navigation.locator('[aria-current="page"]')).toHaveText(english ? 'Comments' : '评论管理');
          await expect(page.locator('.blog-secondary-navigation')).toHaveCount(0);
          await expect(page.getByRole('button', { name: english ? 'Users' : '用户管理', exact: true })).toHaveCount(0);
          await page.getByRole('button', { name: english ? 'Account settings' : '账号设置', exact: true }).click();
          await expect(page.locator('.blog-account-page')).toHaveAccessibleName(english ? 'Account settings' : '账号设置');
          await expect(page.locator('.blog-account-page')).toBeVisible();
          await expect(page.getByLabel(english ? 'Current password' : '当前密码', { exact: true })).toBeVisible();

          const retryName = english ? 'Try again' : '重试';
          const baseRow = { id: 1, user_id: null, username: null, create_time: null };
          for (const { routeName, name, row } of [
            { routeName: 'comments', name: english ? 'Comments' : '评论管理',
              row: { ...baseRow, source: 1, comment_type: 'article', comment_content: 'Moderation fixture' } },
            { routeName: 'tree-hole', name: english ? 'Message board' : '留言板管理',
              row: { ...baseRow, avatar: null, image_path: null, message: 'Moderation fixture' } },
          ]) {
            const listing = `**/api/v1/content/${routeName}?*`;
            const deletion = `**/api/v1/content/${routeName}/1`;
            let unavailable = true, deleted = false;
            const listRows = route => unavailable
              ? route.fulfill({ status: 503, json: { code: 'unavailable' } })
              : route.fulfill({ json: pageOf(deleted ? [] : [row], new URL(route.request().url())) });
            const deleteRow = route => {
              assert.equal(route.request().method(), 'DELETE');
              deleted = true;
              return route.fulfill({ json: { deleted: true } });
            };
            await page.route(listing, listRows);
            await page.route(deletion, deleteRow);
            await page.goto(`${base}/admin?lang=${language}#${routeName}`);
            const retry = page.getByRole('alert').getByRole('button', { name: retryName, exact: true });
            const heading = page.getByRole('heading', { name, exact: true });
            await expect(retry).toBeVisible();
            unavailable = false;
            await retry.press('Enter');
            await expect(heading).toBeFocused();
            await expect(page.getByText('Moderation fixture', { exact: true })).toBeVisible();
            page.once('dialog', dialog => dialog.accept());
            await page.getByRole('button', { name: english ? 'Delete' : '删除', exact: true }).press('Enter');
            await expect(heading).toBeFocused();
            await expect(page.getByText('Moderation fixture', { exact: true })).toHaveCount(0);
            await page.unroute(listing, listRows);
            await page.unroute(deletion, deleteRow);
          }

          const noCategories = route => route.fulfill({ json: [] });
          await page.route('**/api/v1/categories', noCategories);
          await page.goto(`${base}/admin?lang=${language}#labels`);
          await page.getByRole('link', { name: english ? 'Categories' : '分类管理', exact: true }).click();
          await expect(page).toHaveURL(`${base}/admin?lang=${language}#categories`);
          await page.unroute('**/api/v1/categories', noCategories);

          await page.goto(`${base}/admin?lang=${language}#resources`);
          const file = page.getByLabel(fieldLabel, { exact: true });
          const button = page.getByRole('button', { name: triggerName(fieldLabel), exact: true });
          await expect(file).toBeHidden();
          await expect(file).toHaveAttribute('accept', 'image/png,image/jpeg,image/gif,image/webp');
          await expect(button).toHaveAttribute('type', 'button');
          await checkFilePickerAppearance(button);
          if (output) await button.screenshot({ path: path.join(output, `file-button-${engine.name()}-${language}.png`) });
          await choose(page, button, true);
          assert.equal(uploads.length, 0, 'Choosing a resource file must not submit the form');
          await expect(button).toHaveAccessibleDescription(image.name);
          const upload = page.getByRole('button', { name: english ? 'Upload' : '上传', exact: true });
          await upload.click(); await expect.poll(() => pending.length).toBe(1);
          await expect(button).toBeDisabled(); await expect(file).toBeDisabled();
          await expect(page.getByRole('button', { name: english ? 'Uploading…' : '上传中…', exact: true })).toBeDisabled();
          await pending.shift()();
          await expect(button).toBeEnabled();
          await expect(button).toHaveAccessibleDescription(english ? 'No file chosen' : '未选择文件');
          assert.equal(await file.evaluate(node => node.files.length), 0);
          await choose(page, button);
          await expect(button).toHaveAccessibleDescription(image.name);
          assert.equal(uploads.length, 1, 'The same file is selectable again after the native input is cleared');
          assert.deepEqual((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations, []);

          const wrongArticle = route => route.fulfill({ json: { ...article, id: 2 } });
          await page.route('**/api/v1/content/articles/1', wrongArticle);
          await page.goto(`${base}/admin?lang=${language}#edit/1`);
          await expect(page.getByText(english ? 'Unable to load article' : '文章加载失败', { exact: true })).toBeVisible();
          await expect(page.locator('textarea.editor-textarea')).toHaveCount(0);
          await page.unroute('**/api/v1/content/articles/1', wrongArticle);
          await page.getByRole('alert').getByRole('button', { name: retryName, exact: true }).click();
          await expect(page.locator('textarea.editor-textarea')).toHaveValue(article.article_content);

          await page.goto(`${base}/admin?lang=${language}#new`);
          const coverLabel = english ? 'Upload cover image' : '上传封面图片', contentLabel = english ? 'Insert content image' : '插入正文图片';
          const cover = page.getByRole('button', { name: triggerName(coverLabel), exact: true });
          const content = page.getByRole('button', { name: triggerName(contentLabel), exact: true });
          await checkFilePickerAppearance(cover); await checkFilePickerAppearance(content);
          const body = page.locator('textarea.editor-textarea');
          await expect(body).toHaveAccessibleName(english ? 'Markdown content' : 'Markdown 正文');
          await body.fill('Original draft');
          await choose(page, cover); await expect.poll(() => pending.length).toBe(1);
          await expect(cover).toBeDisabled(); await expect(content).toBeDisabled();
          assert.equal(await page.getByLabel(coverLabel, { exact: true }).evaluate(node => node.files.length), 0);
          await pending.shift()();
          await expect(page.getByLabel(english ? 'Cover image URL' : '封面图片地址', { exact: true })).toHaveValue(`/media/${'2'.repeat(64)}.png`);
          await choose(page, content, true); await expect.poll(() => pending.length).toBe(1);
          await pending.shift()();
          await expect(body).toHaveValue(`Original draft\n\n![${image.name}](/media/${'3'.repeat(64)}.png)\n`);
          assert.equal(await page.getByLabel(contentLabel, { exact: true }).evaluate(node => node.files.length), 0);
          assert.equal(uploads.length, 3);
          for (const removed of ['/about', '/weiYan']) {
            await page.goto(`${base}${removed}?lang=${language}`);
            await expect(page.getByRole('heading', { name: english ? 'Page not found' : '页面不存在', exact: true }).first()).toBeVisible();
            await expect(page.getByRole('navigation', { name: english ? 'Main navigation' : '主导航', exact: true })
              .locator(`a[href^="${removed}"]`)).toHaveCount(0);
          }
          await page.goto(`${base}/jotting?lang=${language}`);
          await expect(page.getByRole('heading', { name: english ? 'Journal' : '随笔', exact: true })).toBeVisible();
          assert.deepEqual(removedCalls, []);
          assert.deepEqual(errors, []);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          console.log(`${engine.name()} ${width}px ${language}: moderation retry, locale links, article identity, account, file pickers and removed pages passed`);
        } finally { await context.close(); }
      }
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
