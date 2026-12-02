import assert from 'node:assert/strict';
import { chromium, firefox, expect } from './dependencies.mjs';
import { articleRecovery } from './article-creation.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { article, fixtureImageBytes, mockApi, pageOf, summary } from './browser-fixtures.mjs';
import { paintedSurfaceColor } from './painted-surface.mjs';

const server = await preview();
const base = server.url.href;
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const failed = route => route.fulfill({ status: 503, json: { code: 'unavailable', retryable: true } });
const moderationPhoto = '/__test-admin-photo.svg';
const noteAuthor = 'W'.repeat(100);
const messageAuthor = `historical_${'w'.repeat(53)}`;
const linkRecord = { id: 42, classify: null, cover: null, url: null, introduction: null, link_type: 'favorites', status: 1, create_time: null };
const cases = [
  ['comments', 'comment_content', { id: 42, source: 0, comment_type: 'message', user_id: null, username: null, create_time: null }],
  ['resources', 'original_name', { id: 42, path: '/media/old.png', resource_type: 'image', size: 12, status: 1, create_time: null }],
  ['tree-hole', 'message', { id: 42, user_id: 42, username: messageAuthor, avatar: null, image_path: moderationPhoto, create_time: null }],
  ['notes', 'content', { id: 42, user_id: 1, username: noteAuthor, image_path: null, is_public: 1, create_time: null }],
  ['links', 'title', linkRecord],
];

async function checkPublishedArticleSave(page) {
  const writes = [];
  let pending;
  await page.route('**/api/v1/content/labels', route => route.fulfill({ json: [
    { id: 1, sort_id: 1, label_name: 'Existing tag', label_description: null },
  ] }));
  await page.route('**/api/v1/content/articles/1', route => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const input = route.request().postDataJSON();
    writes.push(input);
    if (writes.length === 1) { pending = route; return; }
    const { article_title, article_content } = input;
    return route.fulfill({ json: { ...article, article_title, article_content } });
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`${base}admin?lang=en#edit/1`);
  const title = page.getByLabel('Title', { exact: true });
  const content = page.getByLabel('Markdown content', { exact: true });
  const save = page.getByRole('button', { name: /^(Save article|Saving…)$/ });
  await expect(page.getByRole('combobox', { name: 'Tags', exact: true })).toContainText('Existing tag');
  await title.click();
  await title.fill('Revised published title');
  await content.click();
  await content.fill('Revised published text');
  const lastField = page.getByRole('checkbox', { name: 'Allow comments', exact: true });
  await lastField.scrollIntoViewIfNeeded();
  await lastField.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => Boolean(pending)).toBe(true);
  await expect(save).toBeDisabled();
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await settle(page);
  assert.equal(writes.length, 1);
  await failed(pending);
  await expect(page.getByRole('alert').filter({ hasText: 'The service is temporarily unavailable.' }))
    .toBeInViewport({ ratio: 1 });
  await expect(save).toBeFocused();
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(title).toHaveValue('Revised published title');
  await expect(content).toHaveValue('Revised published text');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Articles', exact: true })).toBeVisible();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], writes[0]);
}

async function checkModerationLightbox(page) {
  await page.setViewportSize({ width: 320, height: 640 });
  const list = page.getByRole('region', { name: 'Message list', exact: true });
  const opener = list.getByRole('button', { name: 'View message image', exact: true });
  await list.focus();
  await page.keyboard.press('Tab');
  await expect(opener).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'View image', exact: true });
  const close = dialog.getByRole('button', { name: 'Close image', exact: true });
  const photo = dialog.getByRole('img', { name: 'Enlarged image', exact: true });
  await expect(close).toBeFocused();
  await expect.poll(() => photo.evaluate(node => node.naturalWidth)).toBe(640);
  await expect(close).toHaveCSS('clip-path', 'none');
  await expect(close).toHaveCSS('border-top-left-radius', '8px');
  await expect(close).toHaveCSS('outline-width', '1px');
  await expect(close).toHaveCSS('color', 'rgb(31, 31, 31)');
  assert.equal(await paintedSurfaceColor(close), 'rgb(242, 242, 242)');
  const buttonBox = await close.boundingBox();
  const photoBox = await photo.boundingBox();
  assert.deepEqual([buttonBox.width, buttonBox.height], [44, 44]);
  assert.ok(photoBox.y >= buttonBox.y + buttonBox.height);
  await expect(photo).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function checkAuthorLayout(page, tableName, username) {
  await page.setViewportSize({ width: 320, height: 568 });
  const list = page.getByRole('table', { name: tableName, exact: true });
  const bounds = await list.getByRole('cell', { name: username, exact: true }).evaluate(cell => {
    const range = document.createRange();
    range.selectNodeContents(cell.firstElementChild ?? cell);
    const lines = [...range.getClientRects()];
    range.selectNodeContents(cell.nextElementSibling);
    return {
      lines: lines.length, authorRight: Math.max(...lines.map(line => line.right)),
      contentLeft: range.getBoundingClientRect().left, listRight: cell.closest('.blog-table-scroll').getBoundingClientRect().right,
    };
  });
  assert.ok(bounds.lines > 1 && bounds.authorRight <= bounds.listRight, 'The long author is readable before scrolling');
  assert.ok(bounds.contentLeft < bounds.listRight, 'The content starts in the initial table viewport');
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function checkResourceEditor(page) {
  const pattern = '**/api/v1/content/links?*';
  const links = Array.from({ length: 20 }, (_, index) => ({
    ...linkRecord, id: index + 1, title: `Keyboard resource ${index + 1}`,
  }));
  await page.route(pattern, route => route.fulfill({ json: pageOf(links, new URL(route.request().url())) }));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${base}admin?lang=en#links`);
  const table = page.getByRole('table', { name: 'Content resource list', exact: true });
  const previousRow = table.getByRole('row').filter({ hasText: 'Keyboard resource 19' });
  const edit = table.getByRole('row').filter({ hasText: 'Keyboard resource 20' })
    .getByRole('button', { name: 'Edit', exact: true });
  await previousRow.getByRole('button', { name: 'Delete', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(edit).toBeFocused();
  await page.keyboard.press('Enter');
  const heading = page.getByRole('heading', { name: 'Edit resource', exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Keyboard resource 20');
  await page.keyboard.press('Tab');
  await expect(page.locator('.editor-form').getByRole('combobox', { name: 'Type', exact: true })).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.unroute(pattern);
}

async function checkFileUploadDeparture(page) {
  const listPath = '**/api/v1/content/resources?*';
  const uploadPath = '**/api/v1/content/upload';
  const notesModule = /\/assets\/NotesPage-[^/]+\.js$/;
  const files = Array.from({ length: 21 }, (_, index) => ({
    id: index + 1, original_name: `Existing file ${index + 1}`, path: `/media/existing-${index + 1}.png`,
    resource_type: 'image', size: 12, status: 1, create_time: null,
  }));
  const reads = [], uploads = [];
  let pendingNotesModule;
  await page.route(notesModule, route => { pendingNotesModule = route; });
  await page.route(listPath, route => {
    const url = new URL(route.request().url());
    reads.push(url.search);
    return route.fulfill({ json: pageOf(files, url) });
  });
  await page.route(uploadPath, route => {
    const request = route.request();
    const name = decodeURIComponent(request.headers()['x-file-name']);
    assert.equal(request.method(), 'POST');
    assert.equal(request.headers()['content-type'], 'image/png');
    assert.deepEqual(request.postDataBuffer(), fixtureImageBytes);
    uploads.push(name);
    const id = files.length + 1, path = `/media/${String(id).padStart(64, '0')}.png`;
    const size = fixtureImageBytes.length;
    files.unshift({ id, original_name: name, path, resource_type: 'image', size, status: 1, create_time: null });
    return route.fulfill({ json: { id, path, mime_type: 'image/png', size } });
  });
  try {
    await page.goto(`${base}admin?lang=en&scenario=upload#resources`);
    const nav = page.getByRole('navigation', { name: 'Administration navigation', exact: true });
    const list = page.getByRole('table', { name: 'File list', exact: true });
    await expect(list).toContainText('Existing file 1');
    assert.equal(pendingNotesModule, undefined);
    await page.evaluate(() => { window.asyncHold = { path: '/api/v1/content/upload', method: 'POST' }; window.asyncHeld = null; });
    async function upload(name) {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByRole('button', { name: 'Choose file: Image (PNG/JPEG/GIF/WebP)', exact: true }).click(),
      ]);
      await chooser.setFiles({ name, mimeType: 'image/png', buffer: fixtureImageBytes });
      await page.getByRole('button', { name: 'Upload', exact: true }).click();
    }
    await upload('accepted-file.png');
    await expect.poll(() => page.evaluate(() => Boolean(window.asyncHeld))).toBe(true);
    await expect(page.getByRole('button', { name: 'Uploading…', exact: true })).toBeDisabled();
    await expect(list.getByRole('button', { name: 'Delete', exact: true }).first()).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled();
    await nav.getByRole('button', { name: 'Notes', exact: true }).press('Enter');
    const notes = page.getByRole('region', { name: 'Notes', exact: true });
    await expect(notes).toBeFocused();
    await expect(notes.getByRole('status')).toBeVisible();
    await expect.poll(() => Boolean(pendingNotesModule)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.asyncHeld.signal?.aborted)).toBe(true);
    await page.evaluate(() => window.asyncHeld.release());
    await settle(page);
    await expect(page.getByText('Image uploaded', { exact: true })).toHaveCount(0);
    assert.equal(reads.length, 1);
    await pendingNotesModule.continue();
    await expect(notes.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();

    await nav.getByRole('button', { name: 'Files', exact: true }).click();
    await expect(list).toContainText('accepted-file.png');
    await upload('fresh-file.png');
    await expect(list).toContainText('fresh-file.png');
    await expect(page.getByText('Image uploaded', { exact: true })).toBeVisible();
    assert.deepEqual(uploads, ['accepted-file.png', 'fresh-file.png']);
    assert.deepEqual(reads, Array(3).fill('?page=1&size=20'));
  } finally {
    await page.unroute(listPath);
    await page.unroute(uploadPath);
    await page.unroute(notesModule);
  }
}

async function checkImagePickerKeyboard(page) {
  const uploadPath = '**/api/v1/content/upload';
  const uploaded = `/media/${'b'.repeat(64)}.png`;
  let pending, opened = 0;
  const onChooser = () => opened++;
  page.on('filechooser', onChooser);
  await page.route(uploadPath, route => { pending = route; });
  try {
    await page.goto(`${base}admin?lang=en&scenario=image-picker#new`);
    const content = page.getByRole('textbox', { name: 'Markdown content', exact: true });
    const preview = page.getByRole('button', { name: 'Preview content', exact: true });
    const picker = page.getByRole('button', { name: 'Choose file: Insert content image', exact: true });
    await content.fill('Article draft');
    await preview.focus();
    await page.keyboard.press('Tab');
    await expect(picker).toBeFocused();
    async function choose() {
      pending = null;
      const chooser = page.waitForEvent('filechooser');
      await page.keyboard.press('Enter');
      await (await chooser).setFiles({ name: 'chart.png', mimeType: 'image/png', buffer: fixtureImageBytes });
      await expect.poll(() => Boolean(pending)).toBe(true);
      await expect(picker).toBeDisabled();
      await expect(page.getByLabel('Insert content image', { exact: true })).toBeDisabled();
      await expect(picker).toBeFocused();
    }

    await choose();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    const box = await picker.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await settle(page);
    assert.equal(opened, 1, 'A pending upload ignores Enter, Space and clicks');
    await failed(pending);
    await expect(page.getByRole('alert')).toContainText('temporarily unavailable');
    await expect(picker).toBeFocused();
    await expect(picker).toBeEnabled();
    await expect(content).toHaveValue('Article draft');

    await choose();
    await page.keyboard.press('Shift+Tab');
    await expect(preview).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(content).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' with newer text');
    await pending.fulfill({ json: { id: 71, path: uploaded, mime_type: 'image/png', size: fixtureImageBytes.length } });
    await expect(content).toHaveValue(`Article draft with newer text\n\n![chart.png](${uploaded})\n`);
    await expect(content).toBeFocused();
    assert.equal(opened, 2);
  } finally {
    page.off('filechooser', onChooser);
    await page.unroute(uploadPath);
  }
}

async function checkFriendApproval(page) {
  const listPath = '**/api/v1/content/links?*';
  const statusPath = '**/api/v1/content/links/*/status';
  const deletePath = '**/api/v1/content/links/1';
  const friends = [1, 2].map(id => ({ ...linkRecord, id, title: `Friend ${id}`, link_type: 'friendUrl', status: 0 }));
  const writes = [], reads = [];
  const held = new Map();
  await page.route(listPath, route => {
    const url = new URL(route.request().url());
    reads.push(url.search);
    return route.fulfill({ json: pageOf(friends, url) });
  });
  await page.route(statusPath, route => {
    const request = route.request();
    const id = Number(new URL(request.url()).pathname.split('/').at(-2));
    writes.push({ id, method: request.method(), body: request.postDataJSON() });
    held.set(id, route);
  });
  await page.route(deletePath, route => {
    assert.equal(route.request().method(), 'DELETE');
    friends.shift();
    return route.fulfill({ json: { deleted: true } });
  });
  try {
    await page.goto(`${base}admin?lang=en&scenario=approval#links`);
    const table = page.getByRole('table', { name: 'Content resource list', exact: true });
    const row = id => table.getByRole('row', { name: new RegExp(`Friend ${id}\\b`) });
    const approve = id => row(id).getByRole('button', { name: 'Approve', exact: true });
    const expected = id => ({ id, method: 'PUT', body: { active: true } });
    const edit = row(1).getByRole('button', { name: 'Edit', exact: true });
    const title = page.getByRole('textbox', { name: 'Title', exact: true });
    const visibility = page.getByRole('checkbox', { name: 'Show publicly', exact: true });
    await edit.click();
    await title.fill('Unsaved friend title');
    await expect(visibility).not.toBeChecked();
    await edit.focus();
    await page.keyboard.press('Tab');
    await expect(approve(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => writes).toEqual([expected(1)]);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await approve(2).press('Enter');
    await expect.poll(() => writes).toEqual([expected(1), expected(2)]);

    await failed(held.get(1));
    await expect(page.getByRole('alert')).toContainText('temporarily unavailable');
    await expect(approve(1)).toBeVisible();
    await approve(1).press('Enter');
    await expect.poll(() => writes).toEqual([expected(1), expected(2), expected(1)]);

    for (const friend of friends) {
      friend.status = 1;
      await held.get(friend.id).fulfill({ json: friend });
      await expect(row(friend.id).getByRole('cell', { name: 'Public', exact: true })).toBeVisible();
    }
    await expect(title).toHaveValue('Unsaved friend title');
    await expect(visibility).toBeChecked();
    await expect(page.getByRole('alert')).toHaveCount(0);
    assert.deepEqual(reads, Array(3).fill('?page=1&size=20'));
    await row(1).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(row(1)).toHaveCount(0);
    await expect(title).toHaveValue('');
    await expect(page.getByRole('heading', { name: 'Add resource', exact: true })).toBeVisible();
  } finally {
    await page.unroute(listPath);
    await page.unroute(statusPath);
    await page.unroute(deletePath);
  }
}

async function checkModerationDeleteLifecycle(page, kind) {
  const [, field, record] = cases.find(([name]) => name === kind);
  const isComment = kind === 'comments';
  const apiPath = `/api/v1/content/${kind}`;
  const listPath = `**${apiPath}?*`;
  const deletePath = new RegExp(`${apiPath}/[123]$`);
  const records = [1, 2, 3, 4].map(id => ({ ...record, id, [field]: `Moderation target ${id}` }));
  const deletes = [], confirms = [], reads = [];
  const held = new Map();
  const observeDialog = dialog => confirms.push(dialog.type());
  page.on('dialog', observeDialog);
  await page.route(listPath, route => {
    const url = new URL(route.request().url());
    reads.push(url.search);
    return route.fulfill({ json: pageOf(records, url) });
  });
  function removeRecord(id) {
    const index = records.findIndex(record => record.id === id);
    assert.notEqual(index, -1);
    records.splice(index, 1);
  }
  await page.route(deletePath, route => {
    const request = route.request(), id = Number(new URL(request.url()).pathname.split('/').at(-1));
    assert.equal(request.method(), 'DELETE');
    deletes.push(id);
    if (id !== 3) {
      held.set(id, route);
      return;
    }
    removeRecord(id);
    return route.fulfill({ json: { deleted: true } });
  });
  try {
    const url = `${base}admin?lang=en`;
    await page.goto(`${url}&scenario=delete#${kind}`);
    const table = page.getByRole('table', { name: isComment ? 'Comment list' : 'Message list', exact: true });
    const row = id => table.getByRole('row', { name: new RegExp(`Moderation target ${id}\\b`) });
    const remove = id => row(id).getByRole('button', { name: 'Delete', exact: true });
    await remove(1).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => deletes).toEqual([1]);
    await page.keyboard.press('Enter');
    await remove(2).press('Enter');
    await expect.poll(() => deletes).toEqual([1, 2]);
    assert.deepEqual(confirms, ['confirm', 'confirm']);

    await failed(held.get(1));
    await expect(page.getByRole('alert')).toHaveText(isComment ? 'Unable to delete comment' : 'Unable to delete message');
    await expect(row(1)).toBeVisible();
    await remove(1).press('Enter');
    await expect.poll(() => deletes).toEqual([1, 2, 1]);
    for (const id of [1, 2]) {
      removeRecord(id);
      await held.get(id).fulfill({ json: { deleted: true } });
      await expect(row(id)).toHaveCount(0);
      await expect(row(3)).toBeVisible();
    }
    await expect(page.getByRole('alert')).toHaveCount(0);

    await page.goto(`${url}&scenario=departure#${kind}`);
    await page.evaluate(path => { window.asyncHold = { path, method: 'DELETE' }; window.asyncHeld = null; }, `${apiPath}/3`);
    await remove(3).press('Enter');
    await expect.poll(() => page.evaluate(() => Boolean(window.asyncHeld))).toBe(true);
    const nav = page.getByRole('navigation', { name: 'Administration navigation', exact: true });
    await nav.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.asyncHeld.signal?.aborted)).toBe(true);
    await page.evaluate(() => window.asyncHeld.release());
    await settle(page);
    await expect(page.getByText(isComment ? 'Comment deleted' : 'Message deleted', { exact: true })).toHaveCount(0);

    await nav.getByRole('button', { name: isComment ? 'Comments' : 'Message board', exact: true }).click();
    await expect(row(4)).toBeVisible();
    await expect(row(3)).toHaveCount(0);
    assert.deepEqual(deletes, [1, 2, 1, 3]);
    assert.deepEqual(reads, Array(5).fill('?page=1&size=20'));
  } finally {
    page.off('dialog', observeDialog);
    await page.unroute(listPath);
    await page.unroute(deletePath);
  }
}

async function checkHomeSectionSaveFocus(page) {
  const pattern = '**/api/v1/content/home-sections';
  const section = { id: 1, title: 'Original section', kind: 'latest', sort_id: null, priority: 0, enabled: true };
  const draft = 'Unsaved section title';
  const writes = [];
  let reads = 0, pending;
  await page.route(pattern, route => {
    const request = route.request();
    if (request.method() === 'GET') {
      reads++;
      return route.fulfill({ json: [section] });
    }
    assert.equal(request.method(), 'PUT');
    writes.push(request.postDataJSON());
    pending = route;
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`${base}admin?lang=en#home`);
  const title = page.getByLabel('Section 1 title', { exact: true });
  const save = page.getByRole('button', { name: 'Save sections', exact: true });
  const saving = page.getByRole('button', { name: 'Saving…', exact: true });
  await title.fill(draft);
  await save.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => writes.length).toBe(1);
  await expect(saving).toBeFocused();
  await expect(saving).toBeDisabled();
  await expect(saving).toBeInViewport({ ratio: 1 });
  await expect(title).toBeDisabled();
  await page.keyboard.press('Enter');
  await settle(page);
  assert.equal(writes.length, 1, 'a pending save ignores another keyboard activation');
  await failed(pending);
  const error = page.getByRole('alert');
  const retry = error.getByRole('button', { name: 'Try again', exact: true });
  await expect(error).toContainText('The service is temporarily unavailable.');
  await expect(save).toBeFocused();
  await expect(title).toHaveValue(draft);
  await page.keyboard.press('Tab');
  await expect(retry).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => writes.length).toBe(2);
  await expect(saving).toBeFocused();
  await expect(saving).toBeInViewport({ ratio: 1 });
  assert.deepEqual(writes[1], writes[0]);
  await pending.fulfill({ json: [{ ...section, title: draft }] });
  await expect(page.getByText('Home sections saved', { exact: true })).toBeVisible();
  await expect(save).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Add category section', exact: true })).toBeFocused();
  assert.equal(reads, 1);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.unroute(pattern);
}

async function articlePaginationFocus(page) {
  const pattern = '**/api/v1/content/articles?*';
  const articles = Array.from({ length: 31 }, (_, index) => ({
    ...summary, id: index + 1, article_title: `Keyboard row ${index + 1}`,
  }));
  const requests = [];
  const pending = [];
  const fulfill = route => route.fulfill({ json: pageOf(articles, new URL(route.request().url())) });
  await page.route(pattern, route => {
    const number = Number(new URL(route.request().url()).searchParams.get('page'));
    requests.push(number);
    if (number === 1) return fulfill(route);
    pending.push(route);
  });

  await page.goto(`${base}admin?lang=en#articles`);
  const table = page.getByRole('table', { name: 'Article list', exact: true });
  const pager = page.getByRole('navigation', { name: 'Pagination', exact: true });
  const previous = pager.getByRole('button', { name: 'Previous page', exact: true });
  const next = pager.getByRole('button', { name: 'Next page', exact: true });
  await expect(table).toContainText('Keyboard row 1');
  await expect(previous).toHaveAttribute('tabindex', '-1');
  await table.getByRole('button', { name: 'Delete', exact: true }).last().focus();
  await page.keyboard.press('Tab');
  await expect(next).toBeFocused();
  await expect.poll(() => next.evaluate(node => node.matches(':focus-visible'))).toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(() => pending.length).toBe(1);
  await expect(table).toHaveCount(0);
  await expect(next).toBeFocused();
  await expect(next).toBeDisabled();
  await page.keyboard.press('Enter');
  await settle(page);
  assert.deepEqual(requests, [1, 2]);
  await fulfill(pending.shift());
  await expect(table).toContainText('Keyboard row 16');
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect(next).toBeEnabled();

  await page.keyboard.press('Enter');
  await expect.poll(() => pending.length).toBe(1);
  await fulfill(pending.shift());
  await expect(table).toContainText('Keyboard row 31');
  await expect(pager).toContainText('Page 3 · 31 articles');
  await expect(next).toBeDisabled();
  await expect(next).toHaveAttribute('tabindex', '-1');
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Shift+Tab');
  await expect(previous).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => pending.length).toBe(1);
  await expect(previous).toBeFocused();
  const addArticle = page.getByRole('button', { name: 'Add article', exact: true });
  await addArticle.focus();
  await fulfill(pending.shift());
  await expect(table).toContainText('Keyboard row 16');
  await expect(addArticle).toBeFocused();
  await expect(addArticle).toBeInViewport({ ratio: 1 });
  assert.deepEqual(requests, [1, 2, 3, 2]);
  await page.unroute(pattern);
}

async function noteCreationRecovery(page) {
  const notes = [];
  const creations = [];
  const path = '/api/v1/content/notes';
  await page.route(`**${path}?*`, route => {
    return route.fulfill({ json: pageOf(notes, new URL(route.request().url())) });
  });
  await page.route(`**${path}`, route => {
    const request = route.request(), input = request.postDataJSON(), key = request.headers()['idempotency-key'];
    assert.equal(request.method(), 'POST');
    assert.ok(key);
    creations.push({ key, body: request.postData() });
    if (input.content === 'Rejected draft') {
      return route.fulfill({ status: 400, json: {
        code: 'invalid_input', message: 'Invalid note', retryable: false,
      } });
    }
    if (!notes.length) {
      notes.push({ id: 7, user_id: 1, username: 'Owner', ...input, is_public: Number(input.is_public), create_time: null });
      return route.abort('failed');
    }
    notes[0].content = 'Original note edited in another tab';
    return route.fulfill({ json: notes[0] });
  });
  await page.route(`**${path}/7`, route => {
    const request = route.request(), input = request.postDataJSON();
    assert.equal(request.method(), 'PUT');
    assert.equal(request.headers()['idempotency-key'], undefined);
    notes[0] = { ...notes[0], ...input, is_public: Number(input.is_public) };
    return route.fulfill({ json: notes[0] });
  });
  await page.goto(`${base}admin?lang=en#notes`);
  const input = page.getByLabel('Note content', { exact: true });
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  const confirm = page.getByRole('button', { name: 'Confirm original note', exact: true });
  const validation = 'Note content must contain 1–1024 characters';
  const validationAlert = page.getByRole('alert').filter({ hasText: validation });
  await page.setViewportSize({ width: 320, height: 640 });
  const tooLong = 'W'.repeat(1025);
  await input.fill(tooLong);
  await page.getByRole('checkbox', { name: 'Publicly visible', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(publish).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue(tooLong);
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveAccessibleDescription(validation);
  await expect(input).toBeInViewport({ ratio: 1 });
  await expect(validationAlert).toBeInViewport({ ratio: 1 });
  assert.equal(creations.length, 0);
  await input.fill('Rejected draft');
  await expect(validationAlert).toHaveCount(0);
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await page.setViewportSize({ width: 1280, height: 900 });
  await publish.click();
  await expect(page.getByRole('alert')).toContainText('Check the input');
  await expect(confirm).toHaveCount(0);
  await input.fill('Original note');
  await publish.click();
  await expect(confirm).toBeEnabled();
  await expect(publish).toBeDisabled();
  await input.fill('');
  await confirm.click();
  const saveChanges = page.getByRole('button', { name: 'Save changes', exact: true });
  await expect(saveChanges).toBeEnabled();
  await expect(input).toHaveValue('');
  await expect(confirm).toHaveCount(0);
  assert.equal(notes.length, 1);
  assert.equal(creations.length, 3);
  assert.notEqual(creations[0].key, creations[1].key);
  assert.deepEqual(creations[2], creations[1]);
  await input.fill('Newer note draft');
  await saveChanges.click();
  await expect(page.getByRole('table', { name: 'Note list', exact: true })).toContainText('Newer note draft');
  await expect(input).toHaveValue('');
  assert.equal(notes[0].content, 'Newer note draft');
}

async function updateCreationRecovery(page) {
  const updates = [];
  const requests = [];
  await page.route('**/api/v1/content/articles/1', route => route.fulfill({ json: article }));
  await page.route(/\/api\/v1\/content\/articles\/1\/news(?:\/9)?(?:\?.*)?$/, route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if (method === 'GET') return route.fulfill({ json: pageOf(updates, url) });
    const input = request.postDataJSON(), key = request.headers()['idempotency-key'];
    requests.push({ method, path: url.pathname, body: request.postData(), key });
    if (method === 'PUT') {
      assert.equal(url.pathname, '/api/v1/content/articles/1/news/9');
      assert.equal(key, undefined);
      updates[0] = { ...updates[0], content: input.content, create_time: input.create_time };
      return route.fulfill({ json: updates[0] });
    }
    assert.equal(method, 'POST');
    assert.ok(key);
    if (!updates.length) {
      updates.push({ id: 9, content: input.content, create_time: input.create_time });
      return route.abort('failed');
    }
    updates[0].content = 'Original update edited in another tab';
    return route.fulfill({ json: updates[0] });
  });
  await page.goto(`${base}admin?lang=en#edit/1`);
  const input = page.getByLabel('Update content', { exact: true });
  const date = page.getByLabel('Update time (UTC)', { exact: true });
  const publish = page.getByRole('button', { name: 'Publish update', exact: true });
  await input.fill('Original update');
  await date.fill('2026-10-08T12:00');
  await publish.click();
  const confirm = page.getByRole('button', { name: 'Confirm original update', exact: true });
  await expect(confirm).toBeEnabled();
  await input.fill('Revised update');
  await date.fill('2026-10-09T14:00');
  await expect(publish).toBeDisabled();
  await confirm.click();
  await expect(confirm).toHaveCount(0);
  const saveChanges = page.getByRole('button', { name: 'Save changes', exact: true });
  await expect(saveChanges).toBeEnabled();
  assert.deepEqual(requests[1], requests[0]);
  assert.deepEqual(JSON.parse(requests[0].body), { content: 'Original update', create_time: '2026-10-08T12:00:00.000Z' });
  await expect(input).toHaveValue('Revised update');
  await expect(date).toHaveValue(/^2026-10-09T14:00/);
  await saveChanges.click();
  await expect(page.getByRole('table', { name: 'Article updates', exact: true })).toContainText('Revised update');
  await expect(input).toHaveValue('');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].create_time, '2026-10-09T14:00:00.000Z');
}

try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      const editor = await browser.newPage({ locale: 'en' });
      try {
        const errors = [];
        editor.on('pageerror', error => errors.push(error.message));
        await mockApi(editor, { authenticated: true });
        await articleRecovery(editor, base);
        await checkPublishedArticleSave(editor);
        assert.deepEqual(errors, []);
      } finally { await editor.close(); }
      const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 } });
      const errors = [], modules = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (new URL(request.url()).pathname.endsWith('.js')) modules.push(request.url()); });
      page.on('dialog', dialog => dialog.accept());
      await page.addInitScript(() => {
        const nativeFetch = window.fetch.bind(window);
        window.asyncNotices = [];
        window.addEventListener('blog-notify', event => window.asyncNotices.push(event.detail));
        // Delay a response after native fetch has succeeded and before the
        // application can read and validate it.
        window.fetch = async (input, options = {}) => {
          const response = await nativeFetch(input, options);
          const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
          if (window.asyncHold?.path === path && window.asyncHold.method === (options.method ?? 'GET')) {
            window.asyncHold = null;
            await new Promise(resolve => { window.asyncHeld = { release: resolve, signal: options.signal }; });
          }
          return response;
        };
      });
      await mockApi(page, { authenticated: true });
      await page.route(`**${moderationPhoto}`, route => route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="1344"><rect width="640" height="1344" fill="white"/></svg>',
      }));

      await checkResourceEditor(page);
      await checkFileUploadDeparture(page);
      await checkImagePickerKeyboard(page);
      await checkFriendApproval(page);
      await checkModerationDeleteLifecycle(page, 'comments');
      await checkModerationDeleteLifecycle(page, 'tree-hole');
      await checkHomeSectionSaveFocus(page);
      for (const [kind, field, record] of cases) {
        const reads = [], pending = [];
        const pattern = `**/api/v1/content/${kind}?*`;
        await page.route(pattern, route => {
          const request = route.request(), url = new URL(request.url());
          assert.equal(request.method(), 'GET'); reads.push(url.pathname + url.search);
          const number = Number(url.searchParams.get('page'));
          if (number === 2) { pending.push(route); return; }
          return route.fulfill({ json: { items: [{ ...record, [field]: `Old ${kind} row` }], total: 21, page: number, size: 20 } });
        });
        const commentsHeading = kind === 'comments' ? page.getByRole('heading', { name: 'Comments', exact: true }) : null;
        if (commentsHeading) await page.setViewportSize({ width: 320, height: 568 });
        await page.goto(`${base}admin?lang=en#${kind}`);
        await expect(page.locator('html')).toHaveAttribute('data-blog-runtime', 'react');
        await expect(page.getByRole('table')).toContainText(`Old ${kind} row`);
        if (kind === 'tree-hole') {
          await checkAuthorLayout(page, 'Message list', messageAuthor);
          await checkModerationLightbox(page);
        }
        if (kind === 'notes') {
          await checkAuthorLayout(page, 'Note list', noteAuthor);
          await page.getByLabel('Note content', { exact: true }).fill('Unsaved note');
        }
        const next = page.getByRole('button', { name: 'Next page', exact: true });
        await next.click();
        await expect.poll(() => pending.length).toBe(1);
        await expect(page.getByRole('table')).toHaveCount(0);
        await expect(page.getByRole('button', { name: /^(Delete|Approve|Disable|Edit)$/, exact: true })).toHaveCount(0);
        await failed(pending.shift());
        await expect(page.getByRole('alert')).toBeVisible();
        await expect(page.locator('body')).not.toContainText(`Old ${kind} row`);
        const retry = page.getByRole('button', { name: 'Try again', exact: true });
        if (commentsHeading) {
          await next.focus();
          await page.keyboard.press('Shift+Tab');
          await expect(retry).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(commentsHeading).toBeFocused();
        } else {
          await retry.click();
        }
        await expect.poll(() => pending.length).toBe(1);
        assert.deepEqual(reads, [`/api/v1/content/${kind}?page=1&size=20`, `/api/v1/content/${kind}?page=2&size=20`, `/api/v1/content/${kind}?page=2&size=20`]);
        await pending.shift().fulfill({ json: { items: [{ ...record, [field]: `Current ${kind} row` }], total: 21, page: 2, size: 20 } });
        await expect(page.getByRole('table')).toContainText(`Current ${kind} row`);
        await expect(page.getByRole('navigation', { name: 'Pagination', exact: true })).toContainText('Page 2');
        if (commentsHeading) {
          await expect(commentsHeading).toBeFocused();
          await expect(commentsHeading).toBeInViewport({ ratio: 1 });
          const list = page.getByRole('region', { name: 'Comment list', exact: true });
          await page.keyboard.press('Tab');
          await expect(list).toBeFocused();
          await page.keyboard.press('Tab');
          await expect(list.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
          await page.setViewportSize({ width: 1280, height: 900 });
        }
        if (kind === 'notes') await expect(page.getByLabel('Note content', { exact: true })).toHaveValue('Unsaved note');
        await page.unroute(pattern);
      }

      await articlePaginationFocus(page);

      const categoryPath = '**/api/v1/categories';
      const categoryDelete = '**/api/v1/content/categories/42';
      const remainingCategory = { id: 1, sort_name: 'Retained category', sort_description: null, priority: 0, article_count: 0 };
      let deletedCategory = false;
      let failCategoryRefresh = true;
      let heldCategoryDelete;
      await page.route(categoryPath, route => {
        if (!deletedCategory) {
          return route.fulfill({ json: [remainingCategory, { ...remainingCategory, id: 42, sort_name: 'Deleted category' }] });
        }
        return failCategoryRefresh ? failed(route) : route.fulfill({ json: [remainingCategory] });
      });
      await page.route(categoryDelete, route => {
        assert.equal(route.request().method(), 'DELETE');
        assert.equal(heldCategoryDelete, undefined);
        heldCategoryDelete = route;
      });
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`${base}admin?lang=en#categories`);
      const categoryTable = page.getByRole('table', { name: 'Category list', exact: true });
      const removedRow = categoryTable.getByRole('row', { name: /Deleted category/ });
      const removeCategory = removedRow.getByRole('button', { name: 'Delete', exact: true });
      await removedRow.getByRole('button', { name: 'Edit', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(removeCategory).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(heldCategoryDelete)).toBe(true);
      await expect(removeCategory).toBeFocused();
      await expect(removeCategory).toBeDisabled();
      await page.keyboard.press('Enter');
      deletedCategory = true;
      await heldCategoryDelete.fulfill({ json: { deleted: true } });
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(categoryTable).toContainText('Retained category');
      await expect(categoryTable).not.toContainText('Deleted category');
      await expect(categoryTable.getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
      failCategoryRefresh = false;
      await page.getByRole('button', { name: 'Try again', exact: true }).click();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(categoryTable).toContainText('Retained category');
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.unroute(categoryPath);
      await page.unroute(categoryDelete);

      const articles = Array.from({ length: 16 }, (_, index) => ({ ...summary, id: index + 1, article_title: `Deletion row ${index + 1}` }));
      const articleReads = [], deletes = [];
      let pendingDelete, immediateDelete = false;
      await page.route('**/api/v1/content/articles?*', route => {
        const url = new URL(route.request().url()); articleReads.push(Number(url.searchParams.get('page')));
        return route.fulfill({ json: pageOf(articles, url) });
      });
      await page.route(/\/api\/v1\/content\/articles\/\d+$/, route => {
        assert.equal(route.request().method(), 'DELETE'); deletes.push(new URL(route.request().url()).pathname);
        if (immediateDelete) return route.fulfill({ json: { deleted: true } });
        pendingDelete = route;
      });
      await page.goto(`${base}admin?lang=en#articles`);
      await page.getByRole('button', { name: 'Next page', exact: true }).click();
      let deletion = page.getByRole('row').filter({ hasText: 'Deletion row 16' }).getByRole('button', { name: 'Delete', exact: true });
      await deletion.click(); await expect.poll(() => Boolean(pendingDelete)).toBe(true);
      await expect(deletion).toBeDisabled();
      await deletion.evaluate(button => { for (let index = 0; index < 2; index += 1) button.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await settle(page); assert.equal(deletes.length, 1, 'pending DELETE ignores duplicate events');
      await failed(pendingDelete); pendingDelete = null;
      await expect(deletion).toBeEnabled();
      await deletion.click(); await expect.poll(() => Boolean(pendingDelete)).toBe(true);
      articles.pop(); await pendingDelete.fulfill({ json: { deleted: true } }); pendingDelete = null;
      await expect(page.getByRole('table', { name: 'Article list', exact: true }).locator('tbody tr')).toHaveCount(15);
      assert.deepEqual(articleReads, [1, 2, 2, 1], 'deleting a sole last-page row reloads the clamped first page');
      assert.equal(deletes.length, 2);

      immediateDelete = true;
      await page.evaluate(() => { window.asyncHold = { path: '/api/v1/content/articles/1', method: 'DELETE' }; window.asyncHeld = null; });
      await page.getByRole('row')
        .filter({ has: page.getByRole('cell', { name: 'Deletion row 1', exact: true }) })
        .getByRole('button', { name: 'Delete', exact: true }).click();
      await expect.poll(() => page.evaluate(() => Boolean(window.asyncHeld))).toBe(true);
      await page.evaluate(() => { window.asyncNotices = []; location.hash = 'notes'; });
      await expect(page.getByRole('region', { name: 'Notes', exact: true })).toBeVisible();
      await page.getByLabel('Note content', { exact: true }).fill('New page draft');
      assert.equal(await page.evaluate(() => window.asyncHeld.signal.aborted), true);
      await page.evaluate(() => window.asyncHeld.release()); await settle(page);
      await expect(page.getByLabel('Note content', { exact: true })).toHaveValue('New page draft');
      assert.deepEqual(await page.evaluate(() => window.asyncNotices), [], 'late deletion cannot notify or reload the departed page');

      await page.route('**/api/v1/content/upload', route => route.fulfill({ json: { id: 1, path: `/media/${'a'.repeat(64)}.png`, mime_type: 'image/png', size: 1 } }));
      await page.goto(`${base}admin?lang=en#new`);
      await page.getByLabel('Title', { exact: true }).fill('Departed article');
      await page.evaluate(() => { window.asyncHold = { path: '/api/v1/content/upload', method: 'POST' }; window.asyncHeld = null; });
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Choose file: Upload cover image', exact: true }).click();
      await (await chooser).setFiles({ name: 'late.png', mimeType: 'image/png', buffer: Buffer.from([1]) });
      await expect.poll(() => page.evaluate(() => Boolean(window.asyncHeld))).toBe(true);
      await expect(page.getByRole('button', { name: 'Uploading…', exact: true })).toBeDisabled();
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByRole('button', { name: 'Add article', exact: true }).click();
      await page.getByLabel('Title', { exact: true }).fill('Fresh article draft');
      assert.equal(await page.evaluate(() => window.asyncHeld.signal.aborted), true);
      await page.evaluate(() => { window.asyncNotices = []; window.asyncHeld.release(); }); await settle(page);
      await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Fresh article draft');
      await expect(page.getByLabel('Cover image URL', { exact: true })).toHaveValue('');
      assert.deepEqual(await page.evaluate(() => window.asyncNotices), [], 'a cancelled upload cannot mutate or notify the new editor');

      await noteCreationRecovery(page);
      await updateCreationRecovery(page);

      const comments = Array.from({ length: 11 }, (_, index) => ({ id: index + 1, user_id: null, username: null, avatar: null, comment_content: `Recovery comment ${index + 1}`, create_time: null, parent_username: null, reply_count: 0 }));
      const postBodies = [], commentReads = [];
      let failRead = true;
      await page.route('**/api/v1/message-comments?*', route => {
        const url = new URL(route.request().url()); commentReads.push(url.pathname + url.search);
        if (url.searchParams.get('page') === '2' && failRead) { failRead = false; return failed(route); }
        return route.fulfill({ json: pageOf(comments, url) });
      });
      await page.route('**/api/v1/message-comments', route => {
        postBodies.push(route.request().postDataJSON());
        if (postBodies.length === 1) return route.abort('failed');
        const saved = { ...comments[0], id: 99, comment_content: postBodies.at(-1).content };
        comments.unshift(saved); return route.fulfill({ json: saved });
      });
      await page.goto(`${base}message?lang=en`);
      await expect(page.locator('.public-comment')).toHaveCount(10);
      const input = page.getByRole('textbox', { name: 'Write your thoughts', exact: true });
      await input.fill('Unknown write survives read recovery');
      await page.getByRole('button', { name: 'Post anonymous comment', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('not yet confirmed');
      await page.getByRole('button', { name: 'Next page', exact: true }).click();
      await page.getByRole('button', { name: 'Try again', exact: true }).click();
      await expect(page.locator('.public-comment')).toHaveCount(1);
      assert.equal(commentReads[1], commentReads[2], 'read recovery retries the selected page');
      assert.equal(postBodies.length, 1, 'GET recovery cannot repeat an unknown POST');
      await expect(page.getByRole('alert')).toContainText('not yet confirmed');
      await expect(input).toHaveValue('Unknown write survives read recovery'); await expect(input).toBeDisabled();
      await page.getByRole('button', { name: 'Confirm original submission', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Your comment has been posted.' })).toBeVisible();
      assert.equal(postBodies.length, 2); assert.deepEqual(postBodies[1], postBodies[0]);
      assert.ok(modules.length >= 1); assert.deepEqual(errors, []);
      console.log(`${engine.name()}: page retry, home section save focus, retained taxonomy, DELETE serialization/clamping/cancellation, upload cancellation and unknown-write recovery passed`);
      await page.close();
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
