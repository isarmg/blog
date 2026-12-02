import assert from 'node:assert/strict';
import { chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { article, mockApi, pageOf, site, session, summary } from './browser-fixtures.mjs';

const server = await preview();
const base = server.url.origin;
const image = { name: 'note.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') };
const fileName = '新文件.png';

async function selectImageWithoutMimeType(input, name) {
  // The chooser fixture supplies a MIME type; construct a File without one.
  await input.evaluate((element, fixture) => {
    const selection = new DataTransfer();
    selection.items.add(new File([Uint8Array.from(fixture.bytes)], fixture.name));
    element.files = selection.files;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, { name, bytes: [...image.buffer] });
}

async function checkArticleListReturn(page) {
  const rows = Array.from({ length: 17 }, (_, index) => ({
    ...summary, id: 17 - index, article_title: 'Field notes ' + (17 - index),
  }));
  const edited = rows.at(-2);
  await page.route('**/api/v1/content/articles?*', route => route.fulfill({
    json: pageOf(rows, new URL(route.request().url())),
  }));
  await page.route('**/api/v1/content/articles/2', route => {
    const request = route.request();
    if (request.method() === 'PUT') edited.article_title = request.postDataJSON().article_title;
    return route.fulfill({ json: { ...article, id: edited.id, article_title: edited.article_title } });
  });
  await page.goto(base + '/admin?lang=en#edit/invalid');
  const table = page.getByRole('table', { name: 'Article list', exact: true });
  const title = page.getByRole('textbox', { name: 'Title', exact: true });
  const pageNumber = number => page.getByText('Page ' + number + ' · 17 articles', { exact: true });
  const editSecondPage = async () => {
    await expect(pageNumber(1)).toBeVisible();
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(pageNumber(2)).toBeVisible();
    await table.getByRole('row').filter({ has: page.getByText('Field notes 2', { exact: true }) })
      .getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(title).toHaveValue('Field notes 2');
  };
  await editSecondPage();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editSecondPage();
  await title.fill('Revised field notes');
  await page.getByRole('button', { name: 'Save article', exact: true }).click();
  await expect(page).toHaveURL(base + '/admin?lang=en#articles');
  await expect(pageNumber(2)).toBeVisible();
  await expect(table.getByText('Revised field notes', { exact: true })).toBeVisible();
  assert.equal(edited.article_title, 'Revised field notes');
}

try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 } }), errors = [], mutations = [];
      page.on('pageerror', error => errors.push(error.message)); page.on('dialog', dialog => dialog.accept());
      await mockApi(page, { authenticated: true });
      let author = 'Original author', letter = { recipient: '', sender: '', content: '', is_public: false }, media = [];
      let fileUploadAttempts = 0, fileListReads = 0;
      let family = {
        id: 1, bg_cover: '/__test-media/old-family-background.png', man_cover: null, woman_cover: null, man_name: 'Reader', woman_name: 'Writer',
        timing: '2024-01-01', countdown_title: null, countdown_time: null, family_info: 'Original introduction', status: 1,
      };
      let notes = [{ id: 1, user_id: 1, username: author, content: 'Existing note', image_path: null, is_public: 1, create_time: '2026-10-12 04:05:06' }];
      let news = Array.from({ length: 101 }, (_, index) => ({ id: 101-index, content: `Update ${101-index}`, create_time: '2026-10-12 04:05:06' }));
      let adminArticle = { ...article, username: author, view_status: 0, password_required: 1, tips: 'Old hint' }, failNewsPage = 0, failLetterRead = false;
      let pendingSiteSave, pendingLetterSave, pendingFamilySave;
      let delayLetterSave = true;
      let delayNewsPage = 0, delayedNews;
      const sendNews = route => route.fulfill({ json: pageOf(news, new URL(route.request().url())) });
      await page.route('**/media/**', route => route.fulfill({ contentType: 'image/png', body: image.buffer }));
      await page.route('**/api/v1/**', async route => {
        const request = route.request(), url = new URL(request.url()), pathname = url.pathname, method = request.method();
        if (method !== 'GET') { assert.equal(request.headers()['x-csrf-token'], session.csrf_token); mutations.push({ path: pathname, method, body: method === 'POST' && pathname.endsWith('/upload') ? null : request.postDataJSON() }); }
        // Axum Json(null) sends application/json; Playwright omits it for json:null.
        const json = value => route.fulfill({ json: value, contentType: 'application/json' });
        if (pathname === '/api/v1/content/site') {
          if (method === 'PUT') {
            const input = request.postDataJSON();
            assert.ok(!Object.hasOwn(input, 'footer'));
            author = input.author_name;
            pendingSiteSave = route;
            return;
          }
          return json({ ...site, author_name: author });
        }
        if (pathname === '/api/v1/content/labels') return json([{ id: 1, sort_id: 1, label_name: 'Tag', label_description: null }]);
        if (pathname === '/api/v1/content/upload') {
          const filename = decodeURIComponent(request.headers()['x-file-name']);
          const noteImage = filename === image.name;
          assert.ok(noteImage || filename === fileName);
          assert.equal(request.headers()['x-file-name'], encodeURIComponent(filename));
          assert.equal(request.headers()['content-type'], 'application/octet-stream');
          assert.deepEqual(request.postDataBuffer(), image.buffer);
          if (!noteImage && ++fileUploadAttempts === 1) {
            return route.fulfill({ status: 503, json: { code: 'unavailable', message: 'SECRET', retryable: true, request_id: 'private-id' } });
          }
          const resource = { id: noteImage ? 1 : 2, original_name: filename, path: `/media/${'a'.repeat(64)}.png`, resource_type: 'image', size: image.buffer.length, status: 1, create_time: null };
          media = [resource, ...media.filter(item => item.id !== resource.id)];
          return json({ id: resource.id, path: resource.path, mime_type: image.mimeType, size: resource.size });
        }
        if (pathname === '/api/v1/content/notes') return json(pageOf(notes.map(note => ({ ...note, username: author })), url));
        if (pathname === '/api/v1/content/notes/1/visibility') {
          assert.equal(method, 'PUT'); const input = request.postDataJSON();
          assert.deepEqual(input, { is_public: true });
          notes[0] = { ...notes[0], is_public: Number(input.is_public) }; return json(notes[0]);
        }
        if (pathname === '/api/v1/content/notes/1') {
          assert.equal(method, 'PUT'); const input = request.postDataJSON(); assert.equal(typeof input.is_public, 'boolean');
          notes[0] = { ...notes[0], ...input, username: author, is_public: Number(input.is_public) }; return json(notes[0]);
        }
        if (pathname === '/api/v1/notes/page') return json({ ...pageOf(notes.filter(note => note.is_public).map(note => ({ ...note, username: author, like_count: 0 })), url) });
        if (pathname === '/api/v1/content/resources') { fileListReads++; return json(pageOf(media, url)); }
        const resourceId = /^\/api\/v1\/content\/resources\/(\d+)$/.exec(pathname)?.[1];
        if (resourceId) {
          const resource = media.find(item => item.id === Number(resourceId));
          assert.ok(resource);
          assert.equal(method, 'DELETE');
          assert.deepEqual(request.postDataJSON(), { path: resource.path });
          if (notes.some(note => note.image_path === resource.path)) return route.fulfill({ status: 409, json: { code: 'content.in_use', message: 'SECRET internal data', retryable: false, request_id: 'private-id' } });
          media = media.filter(item => item !== resource);
          return json({ deleted: true });
        }
        if (pathname === '/api/v1/content/articles/1') {
          if (method === 'PUT') { const input = request.postDataJSON(); adminArticle = { ...adminArticle, ...input, view_status: Number(input.view_status), recommend_status: Number(input.recommend_status), comment_status: Number(input.comment_status) }; }
          return json(adminArticle);
        }
        if (pathname === '/api/v1/content/articles/1/news') {
          assert.equal(url.searchParams.get('size'), '20');
          const number = Number(url.searchParams.get('page'));
          if (failNewsPage === number) { failNewsPage = 0; return route.fulfill({ status: 500, json: { code: 'unavailable', message: 'SECRET', retryable: true, request_id: 'private-id' } }); }
          if (delayNewsPage === number) { delayNewsPage = 0; delayedNews = route; return; }
          return sendNews(route);
        }
        if (pathname === '/api/v1/content/articles/1/news/1') {
          assert.equal(method, 'PUT'); const input = request.postDataJSON(); assert.equal(input.create_time, '2026-10-12T06:07:08.000Z');
          const saved = { id: 1, content: input.content, create_time: input.create_time.slice(0,19).replace('T',' ') };
          news = [saved, ...news.filter(item => item.id !== 1)]; return json(saved);
        }
        if (pathname === '/api/v1/content/family') return json([family]);
        if (pathname === '/api/v1/content/family/1') {
          assert.equal(method, 'PUT');
          if (!pendingFamilySave) { pendingFamilySave = route; return; }
          const input = request.postDataJSON();
          family = { ...family, ...input, status: Number(input.status) };
          return json(family);
        }
        if (pathname === '/api/v1/content/letter') {
          if (method === 'PUT') {
            if (delayLetterSave) { delayLetterSave = false; pendingLetterSave = route; return; }
            letter = request.postDataJSON();
          }
          return json(letter);
        }
        if (pathname === '/api/v1/letter') {
          if (failLetterRead) { failLetterRead = false; return route.fulfill({ status: 503, json: { code: 'unavailable', message: 'SECRET', retryable: true, request_id: 'private-id' } }); }
          return json(letter.is_public ? { recipient: letter.recipient, sender: letter.sender, content: letter.content } : null);
        }
        return route.fallback();
      });

      const longTitle = 'W'.repeat(120);
      await page.route('**/api/v1/content/articles?*', route => route.fulfill({
        json: pageOf([{ ...summary, article_title: longTitle }], new URL(route.request().url())),
      }));
      await page.setViewportSize({ width: 320, height: 900 });
      await page.goto(`${base}/admin?lang=en#articles`);
      await expect(page.getByText('Titles of password-protected articles remain visible to readers.', { exact: true })).toBeVisible();
      const articleTable = page.getByRole('region', { name: 'Article list', exact: true });
      const title = articleTable.getByText(longTitle, { exact: true });
      await expect.poll(() => title.evaluate(node => node.getClientRects().length)).toBeGreaterThan(1);
      await articleTable.focus();
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => articleTable.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
      await page.keyboard.press('Tab');
      const editArticle = articleTable.getByRole('button', { name: 'Edit', exact: true });
      await expect(editArticle).toBeFocused();
      await expect(editArticle).toBeInViewport();
      await page.setViewportSize({ width: 1280, height: 900 });
      await expect.poll(() => articleTable.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);

      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`${base}/admin?lang=en#site`);
      const authorName = page.getByLabel('Site owner display name', { exact: true });
      const saveSettings = page.getByRole('button', { name: 'Save settings', exact: true });
      const lastMediaPicker = page.getByRole('button', { name: 'Choose file: Upload Toolbox background video', exact: true });
      const authorMessage = 'The site owner display name must contain 1–100 characters';
      const authorError = page.getByRole('alert').filter({ hasText: authorMessage });
      for (const [invalid, rapid] of [['   ', false], ['😀'.repeat(99) + 'ab', false], ['   ', true]]) {
        if (rapid) {
          await authorName.fill('Original author');
          await expect(authorError).toHaveCount(0);
        }
        await authorName.fill(invalid);
        if (rapid) {
          await saveSettings.evaluate(button => button.addEventListener('keydown', event => {
            window.rapidAuthorSave = event.key === 'Enter' && event.isTrusted && document.activeElement === button;
          }, { once: true }));
          // Start the native focus just after a frame, then Tab and Enter without a round trip.
          await lastMediaPicker.evaluate(node => new Promise(resolve => requestAnimationFrame(() => {
            setTimeout(() => { node.focus(); resolve(); }, 0);
          })));
          await page.keyboard.press('Tab+Enter');
          assert.equal(await page.evaluate(() => window.rapidAuthorSave), true, 'Trusted rapid Enter activates focused Save');
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        } else {
          await lastMediaPicker.focus();
          await page.keyboard.press('Tab');
          await expect(saveSettings).toBeFocused();
          await page.keyboard.press('Enter');
        }
        await expect(authorName).toBeFocused();
        try {
          await expect(authorName).toBeInViewport({ ratio: 1 });
          await expect(authorError).toBeInViewport({ ratio: 1 });
        } catch (error) {
          try {
            const geometry = await page.evaluate(() => {
              const field = document.querySelector('input[aria-describedby="site-author-error"]');
              const alert = document.getElementById('site-author-error');
              const root = document.scrollingElement;
              const box = node => {
                const rect = node?.getBoundingClientRect();
                return rect ? [rect.x, rect.y, rect.width, rect.height] : null;
              };
              return {
                field: box(field), alert: box(alert), group: box(alert?.parentElement ?? field?.closest('label')?.parentElement),
                viewport: [document.documentElement.clientWidth, document.documentElement.clientHeight],
                root: root && {
                  tag: root.tagName, offset: [root.scrollLeft, root.scrollTop],
                  client: [root.clientWidth, root.clientHeight], extent: [root.scrollWidth, root.scrollHeight],
                },
              };
            });
            console.error('Author viewport at assertion failure:', JSON.stringify(geometry));
          } catch {
            // An unavailable diagnostic must not replace the failed assertion.
          }
          throw error;
        }
        await expect(authorName).toHaveAccessibleDescription(authorMessage);
        await expect(authorName).toHaveAttribute('aria-invalid', 'true');
        await expect(authorName).toHaveValue(invalid);
        assert.equal(mutations.length, 0);
      }
      // Submit from an author field that keeps focus after scrolling.
      await authorName.press('Control+a');
      await page.keyboard.type('Keyboard author');
      await expect(authorName).toHaveValue('Keyboard author');
      await expect(authorError).toHaveCount(0);
      await page.keyboard.press('Control+a');
      await page.keyboard.type('   ');
      await expect(authorName).toHaveValue('   ');
      await expect(saveSettings).toBeEnabled();
      assert.equal(await authorName.evaluate(node => node.validity.valid), true,
        'Spaces must pass native required validation to reach the author check');
      await authorName.evaluate(node => {
        window.scrollBy({ top: node.getBoundingClientRect().bottom - 12, behavior: 'instant' });
      });
      await expect.poll(() => authorName.evaluate(node => {
        const { top, bottom } = node.getBoundingClientRect();
        return top < 0 && bottom >= 10 && bottom <= 14;
      }), { message: 'Only about 12px of the author field are visible at the top of the viewport' }).toBe(true);
      await expect(authorName).toBeFocused();

      await page.keyboard.press('Enter');
      await expect(authorError, 'Enter on the focused author field must show fresh validation').toHaveCount(1);
      await expect(authorName).toBeFocused();
      await expect(authorName).toHaveValue('   ');
      await expect(authorName).toHaveAttribute('aria-invalid', 'true');
      await expect(authorName).toHaveAccessibleDescription(authorMessage);
      assert.equal(mutations.length, 0);
      await expect(authorName).toBeInViewport({ ratio: 1 });
      await expect(authorError).toBeInViewport({ ratio: 1 });

      await page.setViewportSize({ width: 320, height: 640 });
      const fullLengthName = '😀'.repeat(100);
      await authorName.fill(fullLengthName);
      await expect(authorError).toHaveCount(0);
      await expect(authorName).not.toHaveAttribute('aria-invalid', 'true');
      await lastMediaPicker.focus();
      await page.keyboard.press('Tab');
      await expect(saveSettings).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(pendingSiteSave)).toBe(true);
      const savingSettings = page.getByRole('button', { name: 'Saving…', exact: true });
      await expect(savingSettings).toBeFocused();
      await expect(savingSettings).toBeDisabled();
      await expect(savingSettings).toHaveAttribute('tabindex', '-1');
      await expect(savingSettings).toBeInViewport({ ratio: 1 });
      await expect(authorName).toBeDisabled();
      await page.keyboard.press('Enter');
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(mutations.length, 1);
      await pendingSiteSave.fulfill({ json: { ...site, author_name: author } });
      await expect(page.getByText('Site settings saved', { exact: true })).toBeVisible();
      await expect(saveSettings).toBeFocused();
      await expect(saveSettings).toBeEnabled();
      await expect(saveSettings).toBeInViewport({ ratio: 1 });
      assert.equal(author, fullLengthName);
      assert.equal(mutations.some(item => item.path.startsWith('/api/v1/platform/administrators')), false);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`${base}/admin?lang=en#notes`);
      let noteRow = page.getByRole('row').filter({ hasText: 'Existing note' }); await noteRow.getByRole('button', { name: 'Edit', exact: true }).click();
      await page.getByLabel('Note content', { exact: true }).fill('Edited note');
      await selectImageWithoutMimeType(page.getByLabel('Note image', { exact: true }), image.name);
      await expect(page.getByRole('button', { name: 'Remove image', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled();
      await page.getByRole('checkbox', { name: 'Publicly visible', exact: true }).uncheck();
      await page.getByRole('button', { name: 'Save changes', exact: true }).click();
      noteRow = page.getByRole('row').filter({ hasText: 'Edited note' }); await expect(noteRow).toContainText('Private');
      await page.goto(`${base}/jotting?lang=en`); await expect(page.getByText('Edited note', { exact: true })).toHaveCount(0);
      await page.goto(`${base}/admin?lang=en#notes`); noteRow = page.getByRole('row').filter({ hasText: 'Edited note' }); await noteRow.getByRole('button', { name: 'Publish', exact: true }).click(); await expect(noteRow).toContainText('Public');
      await page.goto(`${base}/jotting?lang=en`); await expect(page.getByText('Edited note', { exact: true })).toBeVisible();
      await page.goto(`${base}/admin?lang=en#resources`); const fileRow = page.getByRole('row').filter({ hasText: image.name });
      await fileRow.getByRole('button', { name: 'Delete', exact: true }).click(); await expect(page.getByRole('alert').first()).toContainText('referenced'); await expect(fileRow).toBeVisible();
      await expect(page.locator('body')).not.toContainText('SECRET');
      await page.getByRole('button', { name: 'Try again', exact: true }).click();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(fileRow).toBeVisible();
      await page.goto(`${base}/admin?lang=en#notes`); noteRow = page.getByRole('row').filter({ hasText: 'Edited note' }); await noteRow.getByRole('button', { name: 'Edit', exact: true }).click();
      await page.getByRole('button', { name: 'Remove image', exact: true }).click(); await page.getByRole('button', { name: 'Save changes', exact: true }).click(); await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0); assert.equal(notes[0].image_path, null);
      await page.goto(`${base}/admin?lang=en#resources`); await fileRow.getByRole('button', { name: 'Delete', exact: true }).click(); await expect(fileRow).toHaveCount(0); assert.deepEqual(media, []);
      await page.setViewportSize({ width: 320, height: 568 });
      await expect(page.getByText('No files yet', { exact: true })).toBeVisible();
      const readsAfterDelete = fileListReads;
      const other = { id: 1, original_name: 'Existing photo.png', path: `/media/${'b'.repeat(64)}.png`,
        resource_type: 'image', size: 8, status: 1, create_time: null };
      media.push(other);
      await selectImageWithoutMimeType(page.locator('input[type=file]'), fileName);
      const filePicker = page.getByRole('button', { name: 'Choose file: Image (PNG/JPEG/GIF/WebP)', exact: true });
      const uploadFile = page.getByRole('button', { name: 'Upload', exact: true });
      await filePicker.focus();
      await page.keyboard.press('Tab');
      await expect(uploadFile).toBeFocused();
      await page.keyboard.press('Enter');
      const uploadFailure = page.getByRole('alert').filter({ hasText: 'The service is temporarily unavailable.' });
      await expect(uploadFailure).toBeVisible();
      await expect(uploadFailure.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
      await expect(filePicker).toHaveAccessibleDescription(fileName);
      assert.equal(fileUploadAttempts, 1);
      assert.equal(fileListReads, readsAfterDelete);

      await filePicker.focus();
      await page.keyboard.press('Tab');
      await expect(uploadFile).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('table', { name: 'File list', exact: true })).toContainText(fileName);
      const latestPath = media[0].path;
      const latestNotice = page.getByText(latestPath, { exact: true });
      await expect(latestNotice).toBeVisible();
      await expect(uploadFailure).toHaveCount(0);
      assert.equal(fileUploadAttempts, 2);
      assert.equal(fileListReads, readsAfterDelete + 1);

      const deleteFile = name => page.getByRole('row').filter({ hasText: name })
        .getByRole('button', { name: 'Delete', exact: true }).click();
      await deleteFile(other.original_name);
      await expect(page.getByRole('row').filter({ hasText: other.original_name })).toHaveCount(0);
      await expect(latestNotice).toBeVisible();
      notes[0].image_path = latestPath;
      await deleteFile(fileName);
      await expect(page.getByRole('alert').filter({ hasText: 'This file is referenced' })).toBeVisible();
      await expect(latestNotice).toBeVisible();
      notes[0].image_path = null;
      await deleteFile(fileName);
      await expect(page.getByText('No files yet', { exact: true })).toBeVisible();
      await expect(latestNotice).toHaveCount(0);

      await page.goto(`${base}/admin?lang=en#edit/1`);
      const password = page.getByLabel('Article access password', { exact: true });
      const retentionHelp = 'Leave empty to keep the current password';
      await page.getByRole('checkbox', { name: 'Allow comments', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(password).toBeFocused();
      await expect(password).toHaveValue('');
      await expect(password).toHaveAccessibleDescription(retentionHelp);
      await expect(page.getByText(retentionHelp, { exact: true })).toBeInViewport({ ratio: 1 });
      await page.getByRole('textbox', { name: /^Password hint\b/ }).fill('A useful hint');
      await page.getByRole('button', { name: 'Save article', exact: true }).click();
      await expect(page.getByRole('region', { name: 'Articles', exact: true })).toBeVisible();
      assert.equal(adminArticle.tips, 'A useful hint');
      const articleWrite = mutations.findLast(item => item.path === '/api/v1/content/articles/1' && item.method === 'PUT');
      assert.equal(articleWrite.body.view_status, false);
      assert.equal(articleWrite.body.password, null);
      await page.setViewportSize({ width: 320, height: 900 });
      await page.goto(`${base}/admin?lang=en#edit/1`);
      const updates = page.getByRole('table', { name: 'Article updates', exact: true });
      const pager = page.getByRole('navigation', { name: 'Update pages', exact: true });
      const next = pager.getByRole('button', { name: 'Next page', exact: true });
      const previous = pager.getByRole('button', { name: 'Previous page', exact: true });
      await expect(updates.getByText('Update 101', { exact: true })).toBeVisible();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
      const updatesRegion = page.getByRole('region', { name: 'Article updates', exact: true });
      assert.ok(await updatesRegion.evaluate(node => node.scrollWidth > node.clientWidth));
      await updates.getByRole('button', { name: 'Delete', exact: true }).last().focus();
      await page.keyboard.press('Tab');
      await expect(next).toBeFocused();
      delayNewsPage = 2;
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(delayedNews)).toBe(true);
      await expect(updates).toHaveCount(0);
      await expect(next).toBeFocused();
      await expect(next).toBeDisabled();
      await page.keyboard.press('Shift+Tab');
      await expect(previous).toBeFocused();
      await expect(previous).toBeEnabled();
      await page.keyboard.press('Enter');
      await expect(updates.getByText('Update 101', { exact: true })).toBeVisible();
      await expect(previous).toBeFocused();
      await expect(previous).toBeDisabled();
      await expect(previous).toBeInViewport({ ratio: 1 });
      await sendNews(delayedNews).catch(error => assert.match(error.message, /closed|aborted|already|intercept|invalid/i));
      await expect(pager).toContainText('Page 1');
      await page.keyboard.press('Tab');
      await expect(next).toBeFocused();
      for (let number = 2; number <= 6; number++) {
        await page.keyboard.press('Enter');
        await expect(updates.getByText(`Update ${101 - (number - 1) * 20}`, { exact: true })).toBeVisible();
        await expect(pager).toContainText(`Page ${number}`);
        await expect(next).toBeFocused();
        await expect(next).toBeInViewport({ ratio: 1 });
      }
      await page.setViewportSize({ width: 320, height: 568 });
      const editUpdate = updates.getByRole('row').filter({ hasText: 'Update 1' }).getByRole('button', { name: 'Edit', exact: true });
      await updatesRegion.focus();
      await page.keyboard.press('Tab');
      await expect(editUpdate).toBeFocused();
      await page.keyboard.press('Enter');
      const updateForm = page.getByRole('form', { name: 'Article update form', exact: true });
      const content = page.getByLabel('Update content', { exact: true });
      await expect(updateForm).toBeFocused();
      await expect(updateForm.getByRole('heading', { name: 'Edit update', exact: true })).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Tab');
      await expect(content).toBeFocused();
      await expect(content).toHaveValue('Update 1');
      await page.setViewportSize({ width: 320, height: 900 });
      await content.fill('Edited oldest update');
      const updateTime = page.getByLabel('Update time (UTC)', { exact: true });
      const saveUpdate = page.getByRole('button', { name: 'Save changes', exact: true });
      await updateTime.evaluate(input => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, '10000-01-01T00:00:00');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await saveUpdate.click();
      await expect(page.getByRole('alert')).toContainText('Enter a valid UTC date and time.');
      assert.ok(!mutations.some(item => item.path === '/api/v1/content/articles/1/news/1'));
      await updateTime.fill('2026-10-12T06:07:08');
      failNewsPage = 5; await previous.click(); await expect(page.getByRole('alert').first()).toContainText('Unable to load article updates');
      await expect(previous).toBeEnabled();
      await expect(content).toHaveValue('Edited oldest update'); await page.getByRole('button', { name: 'Try again', exact: true }).click(); await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled();
      await page.getByRole('button', { name: 'Save changes', exact: true }).click(); await expect(page.getByRole('table', { name: 'Article updates', exact: true })).toContainText('Edited oldest update');
      await page.setViewportSize({ width: 1280, height: 900 });

      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`${base}/admin?lang=en#family`);
      const introduction = page.getByLabel('Introduction', { exact: true });
      const familySave = page.getByRole('button', { name: /^(Save|Saving…)$/ });
      await introduction.fill('Keep the edited introduction');
      await page.getByRole('checkbox', { name: 'Show publicly', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(familySave).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(pendingFamilySave)).toBe(true);
      await expect(familySave).toBeFocused();
      await expect(familySave).toBeDisabled();
      await expect(introduction).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Delete home details', exact: true })).toBeDisabled();
      await page.keyboard.press('Enter');
      await pendingFamilySave.fulfill({ status: 503, json: { code: 'unavailable', retryable: true } });
      const familyError = page.getByRole('alert').filter({ hasText: 'The service is temporarily unavailable' });
      await expect(familyError).toBeInViewport({ ratio: 1 });
      await expect(familySave).toBeFocused();
      await expect(familySave).toBeInViewport({ ratio: 1 });
      await expect(introduction).toHaveValue('Keep the edited introduction');
      await page.keyboard.press('Enter');
      await expect(page.getByText('Home details saved', { exact: true })).toBeVisible();
      const familyWrites = mutations.filter(item => item.path === '/api/v1/content/family/1');
      assert.equal(familyWrites.length, 2);
      assert.deepEqual(familyWrites[1], familyWrites[0]);
      assert.equal(family.bg_cover, '/__test-media/old-family-background.png');
      const clearOldFamilyCover = page.getByRole('button', { name: 'Clear old background image on save', exact: true });
      await clearOldFamilyCover.click();
      await expect(clearOldFamilyCover).toHaveAttribute('aria-pressed', 'true');
      await familySave.click();
      await expect(clearOldFamilyCover).toHaveCount(0);
      assert.equal(family.bg_cover, null);

      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(`${base}/admin?lang=en#letter`); await page.getByLabel('Recipient', { exact: true }).fill('Reading friend'); await page.getByLabel('Sender', { exact: true }).fill('Named author');
      const letterText = '<img src=x onerror="alert(1)">\nLiteral letter content';
      const letterContent = page.getByLabel('Letter content', { exact: true });
      const showLetter = page.getByRole('checkbox', { name: 'Show publicly', exact: true });
      const saveLetter = page.getByRole('button', { name: 'Save letter', exact: true });
      await letterContent.fill(letterText);
      await showLetter.check();
      await showLetter.focus();
      await page.keyboard.press('Tab');
      await expect(saveLetter).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(pendingLetterSave)).toBe(true);
      const savingLetter = page.getByRole('button', { name: 'Saving…', exact: true });
      await expect(savingLetter).toBeFocused();
      await expect(savingLetter).toBeDisabled();
      await expect(letterContent).toBeDisabled();
      await page.keyboard.press('Enter');
      await pendingLetterSave.fulfill({ status: 503, json: { code: 'unavailable', retryable: true } });
      await expect(page.getByRole('alert')).toContainText('The service is temporarily unavailable');
      await expect(letterContent).toHaveValue(letterText);
      await expect(saveLetter).toBeFocused();
      await expect(saveLetter).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Enter');
      await expect(page.getByText('Letter saved', { exact: true })).toBeVisible();
      assert.equal(letter.is_public, true);
      const letterWrites = mutations.filter(({ path }) => path === '/api/v1/content/letter');
      assert.equal(letterWrites.length, 2);
      assert.deepEqual(letterWrites[1], letterWrites[0]);
      await page.setViewportSize({ width: 1280, height: 900 });
      failLetterRead = true; await page.goto(`${base}/letter?lang=en`); await expect(page.getByRole('alert')).toContainText('The service is temporarily unavailable');
      await expect(page.getByRole('button', { name: 'Open letter', exact: true })).toHaveCount(0); await expect(page.locator('body')).not.toContainText('SECRET');
      await page.getByRole('button', { name: 'Try again', exact: true }).click(); await page.getByRole('button', { name: 'Open letter', exact: true }).click();
      await expect(page.locator('.letter-content')).toHaveText(letterText);
      await expect(page.locator('.letter-paper img, .letter-paper script')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'To Reading friend', exact: true })).toBeFocused();
      await page.getByRole('button', { name: 'Close letter', exact: true }).click(); await expect(page.getByRole('button', { name: 'Open letter', exact: true })).toBeFocused();
      await page.goto(`${base}/admin?lang=en#letter`); await page.getByRole('checkbox', { name: 'Show publicly', exact: true }).uncheck(); await page.getByRole('button', { name: 'Save letter', exact: true }).click(); await expect(page.getByText('Letter saved', { exact: true })).toBeVisible(); assert.equal(letter.is_public, false);
      await page.goto(`${base}/letter?lang=en`); await expect(page.getByRole('heading', { name: 'No letter is published yet', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Open letter', exact: true })).toHaveCount(0);
      await checkArticleListReturn(page);
      assert.deepEqual(errors, []); console.log(`${engine.name()}: site author, notes edit/image/visibility, bound file delete, article tips, saved list position, 101 updates/edit/UTC/draft retry and managed escaped letter passed`);
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
