import assert from 'node:assert/strict';
import { chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { article, fixtureImage, fixtureImageBytes, fixtureVideo, mockApi, waitForApplication } from './browser-fixtures.mjs';
import { expectSvgCorner } from './painted-surface.mjs';

const server = await preview();
const base = server.url.href;

async function checkVideoUrlValidation(page) {
  await page.setViewportSize({ width: 320, height: 568 });
  const input = page.getByRole('textbox', { name: 'Content video URL', exact: true });
  const body = page.getByRole('textbox', { name: 'Markdown content', exact: true });
  const message = 'Enter an MP4, WebM, YouTube or Bilibili video URL.';
  const alert = page.getByRole('alert').filter({ hasText: message });
  await body.fill('Keep this draft');
  await input.fill('not-a-video');
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveAccessibleDescription(message);
  await expect(body).toHaveValue('Keep this draft');
  await input.fill(fixtureVideo);
  await expect(alert).toHaveCount(0);
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Enter');
  await expect(body).toHaveValue(['Keep this draft', '', '```video', fixtureVideo, '```', '', ''].join('\n'));
  await expect(body).toBeFocused();
}


async function checkLinkedImagePreview(page) {
  const editor = new URL('admin?lang=en#edit/1', base).href;
  const href = '/article/1?lang=en&from_preview=1';
  const target = new URL(href, base).href;
  await page.context().route(target, route => route.fulfill({
    contentType: 'text/html',
    body: '<h1>Published article</h1>',
  }));
  await page.goto(editor);
  const markdown = alt => '[![' + alt + '](' + fixtureImage + ')](' + href + ')';
  const body = page.getByRole('textbox', { name: 'Markdown content', exact: true });
  await body.fill(markdown('Bridge'));
  await page.getByRole('button', { name: 'Preview content', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Content preview', exact: true });
  await expect(preview.getByRole('img', { name: 'Bridge', exact: true })).toBeVisible();
  const alt = 'Sunrise at the northern bridge', draft = markdown(alt);
  await body.fill(draft);
  const link = preview.getByRole('link', { name: alt, exact: true });
  await expect(link).toHaveAttribute('href', href);
  await page.getByRole('button', { name: 'Hide preview', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Choose file: Insert content image', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  const [tab] = await Promise.all([
    page.waitForEvent('popup', { timeout: 5_000 }),
    page.keyboard.press('Enter'),
  ]);
  try {
    await expect(tab).toHaveURL(target);
    await expect(tab.getByRole('heading', { name: 'Published article', exact: true })).toBeVisible();
    assert.equal(await tab.evaluate(() => window.opener), null);
  } finally { await tab.close(); }
  await expect(page).toHaveURL(editor);
  await expect(body).toHaveValue(draft);
  await expect(link).toBeFocused();
}

try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ locale: 'en' }), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await mockApi(page, { authenticated: true });
      await page.goto(`${base}admin?lang=en#new`);
      await waitForApplication(page);
      await expect(page).toHaveTitle('Add article · blog');
      await checkVideoUrlValidation(page);
      await page.setViewportSize({ width: 320, height: 640 });
      const title = page.getByRole('textbox', { name: 'Title', exact: true });
      await title.fill('W'.repeat(120));
      const body = page.getByRole('textbox', { name: 'Markdown content', exact: true });
      await body.fill('# Initial preview\n\n[Preview link](/article/1)\n\n' + 'Paragraph.\n\n'.repeat(80));
      await page.keyboard.press('Tab');
      const showPreview = page.getByRole('button', { name: 'Preview content', exact: true });
      await expect(showPreview).toBeFocused();
      await expect(showPreview).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('Enter');
      const hidePreview = page.getByRole('button', { name: 'Hide preview', exact: true });
      const rendered = page.getByRole('region', { name: 'Content preview', exact: true });
      await expect(hidePreview).toBeFocused();
      const toggleBox = await hidePreview.boundingBox();
      assert.ok(toggleBox?.y >= 4, 'The focused toggle leaves room for its outline above a long preview');
      await expect(hidePreview).toHaveAttribute('aria-expanded', 'true');
      const previewId = await rendered.getAttribute('id');
      assert.ok(previewId);
      await expect(hidePreview).toHaveAttribute('aria-controls', previewId);
      await expect(rendered.getByRole('heading', { name: 'Initial preview', exact: true })).toBeInViewport({ ratio: 1 });
      await expectSvgCorner(rendered, 'paint');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: 'Choose file: Insert content image', exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(rendered.getByRole('link', { name: 'Preview link', exact: true })).toBeFocused();
      await page.getByRole('button', { name: 'Choose file: Upload article video', exact: true }).focus();
      await page.keyboard.press('Tab');
      const publicAccess = page.getByRole('checkbox', { name: /^Public access/ });
      await expect(publicAccess).toBeFocused();
      await expect(publicAccess).toHaveCSS('outline-style', 'solid');
      await expect(publicAccess).toHaveCSS('outline-width', '3px');
      await page.keyboard.press('Space');
      await expect(publicAccess).not.toBeChecked();
      await expect(publicAccess).toBeFocused();
      await expect(publicAccess).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Tab');
      await expect(page.getByRole('checkbox', { name: 'Recommended', exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('checkbox', { name: 'Allow comments', exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByLabel('Article access password', { exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByLabel(/^Password hint/)).toBeFocused();
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
      await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
      await rendered.evaluate(node => {
        window.previewUpdates = 0;
        // Measure the fixture's rendered heading, independently of decorative
        // SVG nodes that the corner controller restores after an HTML update.
        window.previewObserver = new MutationObserver(records => {
          if (records.some(record => [...record.addedNodes, ...record.removedNodes]
            .some(node => node.nodeName === 'H1'))) window.previewUpdates++;
        });
        window.previewObserver.observe(node, { childList: true, subtree: true });
      });
      for (let index = 0; index < 10; index++) {
        await body.fill(`# Latest draft ${index}`);
        await page.clock.runFor(20);
        await expect(rendered).toContainText('Initial preview');
      }
      await page.clock.runFor(179);
      await expect(rendered).toContainText('Initial preview');
      await page.clock.runFor(2);
      await expect(rendered).toContainText('Latest draft 9');
      assert.equal(await page.evaluate(() => window.previewUpdates), 1, 'The input burst updates the visible preview once');
      await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Metadata edit');
      await page.clock.runFor(250);
      assert.equal(await page.evaluate(() => window.previewUpdates), 1, 'Metadata edits leave rendered Markdown intact');
      await body.fill('# Hidden draft');
      await page.getByRole('button', { name: 'Hide preview', exact: true }).click();
      await page.clock.runFor(250);
      await expect(rendered).toHaveCount(0);
      await page.getByRole('button', { name: 'Preview content', exact: true }).click();
      await expect(rendered).toContainText('Hidden draft');
      await body.fill('# Unmounted draft');
      await page.evaluate(() => { location.hash = 'articles'; });
      await expect(rendered).toHaveCount(0);
      await page.clock.runFor(1_000);
      await expect(page).toHaveTitle('Articles · blog');
      await page.clock.resume();
      await checkLinkedImagePreview(page);
      let imageRequests = 0;
      await page.route('**/api/v1/articles/1', route => route.fulfill({ json: {
        ...article, article_content: 'Paragraph\n\n'.repeat(150) + '![Below fold](/__test-lazy.png)',
      } }));
      await page.route('**/__test-lazy.png', route => {
        imageRequests++;
        return route.fulfill({ contentType: 'image/png', body: fixtureImageBytes });
      });
      await page.goto(`${base}article/1?lang=en`);
      await waitForApplication(page);
      await expect(page).toHaveTitle(`${article.article_title} · BLOG`);
      const image = page.locator('.article-markdown img');
      await expect(image).toHaveAttribute('loading', 'lazy');
      await expect(image).toHaveAttribute('decoding', 'async');
      await page.waitForLoadState('networkidle');
      assert.equal(imageRequests, 0, 'An offscreen article image stays unfetched, including during markup decoration');
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => imageRequests).toBe(1);
      await expect.poll(() => image.evaluate(node => node.complete && node.naturalWidth > 0)).toBe(true);
      await page.goto(`${base}?lang=en`);
      await waitForApplication(page);
      await expect(page).toHaveTitle('BLOG');
      assert.deepEqual(errors, []);
      console.log(`${engine.name()}: 10 input edits/200 ms produce one preview update; hide/unmount cancel timers; linked previews keep the draft; document titles follow pages; offscreen images load on scroll`);
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
