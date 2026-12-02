import assert from 'node:assert/strict';
import { chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { article, fixtureImage, fixtureImageBytes, mockApi, pageOf, site, summary, waitForApplication } from './browser-fixtures.mjs';

const server = await preview();
const base = server.url.origin;
const unavailable = route => route.fulfill({ status: 503, json: { code: 'service_unavailable', retryable: true } });
const absent = route => route.fulfill({ status: 404, json: { code: 'not_found', retryable: false } });
const rounded = /^[1-9]\d*(?:\.\d+)?(?:px|%)$/;
const curvedSurface = /^path\(evenodd, "M.+Z"\)$/i;

async function expectCurvedBorderedSurface(surface) {
  await expect(surface).toHaveAttribute('data-public-corner-border', 'shaped');
  const supportsContour = await surface.evaluate(() => CSS.supports(
    'border-shape', 'path("M0 0H1V1Z") border-box path("M0 0H1V1Z") border-box'));
  if (supportsContour) await expect(surface).toHaveCSS('border-shape', /path\("M.+Z"\)/i);
  else await expect(surface).toHaveCSS('border-top-left-radius', rounded);
}

async function homeCoverLayout(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 900 } });
  const items = [summary, { ...summary, id: 2, article_cover: fixtureImage }];
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/articles?*', route =>
    route.fulfill({ json: pageOf(items, new URL(route.request().url())) }));
  try {
    await page.goto(`${base}/?lang=en`);
    const cards = page.locator('.article-card');
    await expect(cards).toHaveCount(2);
    const placeholder = cards.first();
    const photo = cards.last();
    await expect(cards.locator('.article-card-cover h3')).toHaveText([summary.article_title, summary.article_title]);
    await expect(cards).toHaveText([summary.article_title, summary.article_title]);
    await expect(placeholder.locator('img')).toHaveCount(0);
    await expect(photo.locator('img')).toHaveAttribute('src', `${base}${fixtureImage}`);
    const aspectRatioError = card => card.evaluate(node => {
      const { width, height } = node.getBoundingClientRect();
      return Math.abs(width / height - 16 / 10);
    });
    await expect.poll(() => aspectRatioError(placeholder)).toBeLessThan(.01);

    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    for (const width of [320, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => cards.evaluateAll(nodes => nodes.every(node => {
        const frame = node.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node.querySelector('h3'));
        const text = range.getBoundingClientRect();
        return text.left >= frame.left && text.right <= frame.right
          && text.top >= frame.top && text.bottom <= frame.bottom;
      }))).toBe(true);
      await expect.poll(() => aspectRatioError(photo)).toBeLessThan(.01);
      await expect(cards.first()).toHaveCSS('clip-path', /^path\(/);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  } finally { await page.close(); }
}

async function articleRecovery(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: false });
  const passwordHint = 'UseThePrivateJournalArchiveKeyFromTheSharedFieldRecordingNotes';
  let scenario = 'loading', detailReads = 0, accessReads = 0;
  const unlocks = [];
  let pendingDetail, rejectedUnlock;
  await page.route('**/api/v1/articles/1', route => {
    detailReads++;
    if (scenario === 'loading') { pendingDetail = route; return; }
    if (scenario === 'unavailable') return unavailable(route);
    if (scenario === 'invalid') return route.fulfill({ json: { article_title: 'Incomplete detail' } });
    if (scenario === 'malformed') return route.fulfill({ contentType: 'application/json', body: 'PRIVATE invalid JSON' });
    if (scenario === 'available') return route.fulfill({ json: article });
    return absent(route);
  });
  await page.route('**/api/v1/articles/1/access', route => {
    accessReads++;
    if (scenario === 'access-unavailable') return unavailable(route);
    if (scenario === 'missing') return absent(route);
    return route.fulfill({ json: { password_required: scenario === 'restricted' ? 1 : 0, tips: passwordHint } });
  });
  await page.route('**/api/v1/articles/1/unlock', route => {
    const request = route.request().postDataJSON();
    unlocks.push(request);
    if (request.password === 'incorrect password') {
      rejectedUnlock = route;
      return;
    }
    return route.fulfill({ json: { ...article, article_title: 'Protected story', password_required: 1, view_status: 0 } });
  });
  try {
    for (const [width, height] of [[320, 640], [1280, 900]]) {
      pendingDetail = null;
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/article/1?lang=en`);
      const loading = page.getByRole('status').filter({ hasText: 'Loading article…' });
      await expect(loading).toBeVisible();
      await expect.poll(() => Boolean(pendingDetail)).toBe(true);
      await page.evaluate(() => document.fonts.ready);
      const mainTop = () => page.locator('#public-content').evaluate(node => node.getBoundingClientRect().top + scrollY);
      const before = await mainTop();
      await pendingDetail.fulfill({ json: article });
      await expect(page.locator('.article-markdown')).toBeVisible();
      await expect(loading).toHaveCount(0);
      assert.ok(Math.abs(await mainTop() - before) < 1, 'The reading area stays in place when the article arrives');
    }

    for (const failure of ['unavailable', 'invalid', 'malformed']) {
      scenario = failure;
      detailReads = 0; accessReads = 0;
      await page.goto(`${base}/article/1?lang=en`);
      await expect(page.getByRole('alert')).toBeVisible();
      if (failure !== 'unavailable') await expect(page.getByRole('alert')).toContainText('The server response was invalid');
      await expect(page.locator('body')).not.toContainText('PRIVATE invalid JSON');
      await waitForApplication(page);
      await expect(page.getByText('Loading article…', { exact: true })).toHaveCount(0);
      assert.equal(accessReads, 0, 'Transport/contract failures must not probe article visibility');
      scenario = 'available';
      await page.getByRole('button', { name: 'Try again', exact: true }).click();
      await expect(page.locator('.article-markdown')).toContainText('中文正文');
      await expect(page.getByRole('alert')).toHaveCount(0);
      assert.equal(detailReads, 2, 'Retry repeats the failed detail read');
    }

    await page.setViewportSize({ width: 320, height: 640 });
    scenario = 'access-unavailable'; accessReads = 0;
    await page.goto(`${base}/article/1?lang=en`);
    await expect(page.getByRole('alert')).toContainText('temporarily unavailable');
    await expect(page.getByText('Article not found', { exact: true })).toHaveCount(0);
    scenario = 'restricted';
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'This article requires an access password', exact: true })).toBeVisible();
    assert.equal(accessReads, 2, 'Access recovery repeats the probe rather than the detail');
    const form = page.locator('.password-form');
    await expect(form.locator('p')).toHaveText(passwordHint);
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => form.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(node.querySelector('p'));
      const content = [range, ...node.querySelectorAll('input, button')];
      return content.every(element => {
        const { left, right } = element.getBoundingClientRect();
        return left >= bounds.left && right <= bounds.right;
      });
    })).toBe(true);
    const password = page.getByLabel('Access password', { exact: true });
    await page.setViewportSize({ width: 320, height: 320 });
    await password.fill('incorrect password');
    await page.keyboard.press('Tab');
    await expect(form.getByRole('button', { name: 'Read article', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => Boolean(rejectedUnlock)).toBe(true);
    await rejectedUnlock.fulfill({ status: 403, json: { code: 'forbidden', retryable: false } });
    const issue = 'Incorrect password or article unavailable';
    await expect(form.getByRole('alert')).toHaveText(issue);
    await expect(form.getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect(password).toHaveAccessibleDescription(issue);
    await expect(password).toBeFocused();
    await expect(password).toBeInViewport({ ratio: 1 });
    await password.fill('correct password');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Protected story', exact: true })).toBeVisible();
    await expect(page.locator('.article-markdown')).toContainText('中文正文');
    await expect(form).toHaveCount(0);
    const reading = page.locator('.reading-article');
    await expect(reading).toBeFocused();
    await expect(reading).toBeInViewport();
    await expect(reading).toHaveAccessibleName('Protected story');
    await page.keyboard.press('Tab');
    await expect(reading.getByRole('link', { name: '← Back to articles', exact: true })).toBeFocused();
    assert.deepEqual(unlocks, [{ password: 'incorrect password' }, { password: 'correct password' }]);

    await page.setViewportSize({ width: 1280, height: 900 });
    scenario = 'public-after-404';
    await page.goto(`${base}/article/1?lang=en`);
    await expect(page.getByRole('alert')).toContainText('Unable to load the article');
    await expect(page.getByText('Loading article…', { exact: true })).toHaveCount(0);
    scenario = 'available';
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.locator('.article-markdown')).toBeVisible();

    scenario = 'missing';
    await page.goto(`${base}/article/1?lang=en`);
    await expect(page.getByRole('alert')).toContainText('Article not found');
    scenario = 'available';
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.locator('.article-markdown')).toBeVisible();
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function invalidArticleRoute(browser) {
  const page = await browser.newPage({ locale: 'en' });
  try {
    await mockApi(page, { authenticated: false });
    await page.goto(`${base}/article/not-an-id?lang=en`);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to home', exact: true })).toHaveAttribute('href', '/?lang=en');
  } finally { await page.close(); }
}

async function articleUpdatesRetry(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 } });
  let articleReads = 0, updateReads = 0;
  try {
    await mockApi(page, { authenticated: false });
    await page.route('**/api/v1/articles/1', route => {
      articleReads++;
      return route.fulfill({ json: article });
    });
    await page.route('**/api/v1/articles/1/news', route => {
      if (++updateReads === 1) return unavailable(route);
      return route.fulfill({ json: [{ id: 7, content: 'The recovered update', create_time: '2026-10-12 12:34:56' }] });
    });
    await page.goto(base + '/article/1?lang=en');
    const section = page.locator('.article-updates');
    const editor = page.getByRole('textbox', { name: 'Write your thoughts', exact: true });
    await expect(section.getByRole('alert')).toBeVisible();
    await editor.fill('An unsent comment');
    assert.equal(updateReads, 1);
    await section.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
    await expect(section.getByText('The recovered update', { exact: true })).toBeVisible();
    await expect(section.getByRole('alert')).toHaveCount(0);
    await expect(editor).toHaveValue('An unsent comment');
    assert.equal(updateReads, 2);
    assert.equal(articleReads, 1, 'Retry must not reload the article');
  } finally { await page.close(); }
}

async function readingDetailsLayout(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 } });
  const details = {
    ...article,
    article_title: 'IndependentCoastalObservatoryFieldRecordings'.repeat(2),
    username: 'IndependentCoastalFieldRecordingArchivesCoordinator',
    sort_name: 'InternationalFieldRecordingObservatory',
    label_name: 'CoastalMarineResearchDocumentation',
    article_cover: fixtureImage,
    video_url: '/__test-media/unsupported-video.mov',
  };
  const update = 'https://example.test/' + 'FjordObservatoryFieldRecording'.repeat(4);
  try {
    await mockApi(page, { authenticated: false });
    await page.route('**/api/v1/articles/1', route => route.fulfill({ json: details }));
    await page.route('**/api/v1/articles/1/news', route => route.fulfill({ json: [
      { id: 1, content: update, create_time: '2026-10-08 00:00:00' },
    ] }));
    await page.goto(`${base}/article/1?lang=en`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(details.article_title);
    await expect(page.locator('.hero-article-meta')).toContainText(details.username);
    await expect(page.locator('.article-end-info blockquote')).toContainText(details.username);
    await expect(page.locator('.article-end-info > a')).toContainText(details.label_name);
    await expect(page.locator('.article-updates li p')).toHaveText(update);
    await expect(page.locator('.article-cover-photo')).toHaveAttribute('src', `${base}${fixtureImage}`);
    await expect(page.locator('.article-featured-media')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    const regions = [
      ['.hero-article-info', 'h1, .hero-article-meta'],
      ['.article-end-info', 'blockquote, a'],
      ['.article-updates', 'li p'],
    ];
    for (const fontSize of ['16px', '32px']) {
      await page.evaluate(size => document.documentElement.style.setProperty('font-size', size, 'important'), fontSize);
      await expect(page.locator('html')).toHaveCSS('font-size', fontSize);
      for (const [region, text] of regions) {
        await expect.poll(() => page.locator(region).evaluate((element, selector) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          return left >= 0 && right <= innerWidth && [...element.querySelectorAll(selector)].every(node => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return [...range.getClientRects()].every(line =>
              line.left >= left - 1 && line.right <= right + 1 && line.top >= top - 1 && line.bottom <= bottom + 1);
          });
        }, text), { message: `${region} should contain its visible text at ${fontSize}` }).toBe(true);
      }
      await expect.poll(() => page.getByRole('heading', { level: 1 }).evaluate(heading => {
        const header = document.querySelector('.public-header').getBoundingClientRect();
        return heading.getBoundingClientRect().top >= header.bottom;
      })).toBe(true);
    }
  } finally { await page.close(); }
}

async function readingLayout(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 750 }, reducedMotion: 'reduce' });
  const columns = Array.from({ length: 8 }, (_, index) => `Station ${index + 1}`);
  const table = [columns, columns.map(() => '---'), columns.map((_, index) => index === 7 ? 'Final reading' : '18 °C')]
    .map(row => `| ${row.join(' | ')} |`).join('\n');
  const code = '  const report = "This report combines field notes with instrument readings from the independent weather observatory";\n';
  const sections = Array.from({ length: 6 }, (_, index) =>
    `## Section ${index + 1}\n\n${'A paragraph for the reading view. '.repeat(45)}\n\n`).join('') +
    'Use `build-config` when writing posts.\n\n[Station index](https://example.test/)\n\n' + table + '\n\n```js\n' + code + '```' +
    ('\n\n' + 'The article continues below the code block. '.repeat(65)).repeat(4);
  let content = sections;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => {
        if (window.denyArticleClipboard) throw new Error('Clipboard unavailable');
        window.copiedArticleCode = text;
      },
    } });
  });
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/articles/1', route => route.fulfill({ json: { ...article, article_content: content } }));
  const reading = page.locator('.reading-article');
  const toc = page.getByRole('complementary', { name: 'Article contents', exact: true });
  const progress = page.getByRole('progressbar', { name: 'Reading progress', exact: true });
  const articleUrl = `${base}/article/1?lang=en`;
  const heading = page.getByRole('heading', { name: 'Section 4', exact: true });
  async function expectBelowHeader(locator) {
    const headerBottom = await page.locator('.public-header').evaluate(
      element => parseFloat(getComputedStyle(element).top) + element.offsetHeight,
    );
    await expect.poll(async () => {
      const { y } = await locator.boundingBox();
      return y >= headerBottom && y < headerBottom + 32;
    }).toBe(true);
  }
  try {
    for (const width of [320, 950, 1280]) {
      await page.setViewportSize({ width, height: 750 });
      await page.goto(articleUrl);
      await waitForApplication(page);
      await page.evaluate(() => document.fonts.ready);
      if (width === 320) {
        await page.getByRole('button', { name: 'Switch to dark mode', exact: true }).press('Enter');
        const inlineCode = reading.locator('.article-markdown p code');
        await expect(inlineCode).toHaveText('build-config');
        await expect(inlineCode).toHaveCSS('color', 'rgb(237, 244, 244)');
        await expect(inlineCode).toHaveCSS('border-top-left-radius', rounded);
        await expect(inlineCode).toHaveCSS('background-color', 'rgb(24, 38, 48)');
        const tableScroll = reading.getByRole('region', { name: 'Article table', exact: true });
        await expect(tableScroll.getByRole('table').getByRole('columnheader')).toHaveCount(columns.length);
        await reading.getByRole('link', { name: 'Station index', exact: true }).press('Tab');
        await expect(tableScroll).toBeFocused();
        await expect(tableScroll).toHaveCSS('outline-style', 'solid');
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => tableScroll.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
        const codePanel = reading.locator('.article-code-panel');
        const copy = codePanel.getByRole('button', { name: 'Copy code', exact: true });
        const codeScroll = codePanel.getByRole('region', { name: 'Code block', exact: true });
        await expect(codePanel).toHaveCSS('clip-path', curvedSurface);
        await expect(codePanel).toHaveCSS('background-color', 'rgb(39, 43, 51)');
        await page.keyboard.press('Tab');
        await expect(copy).toBeFocused();
        const copyX = await copy.evaluate(button => button.getBoundingClientRect().x);
        await page.keyboard.press('Tab');
        await expect(codeScroll).toBeFocused();
        await expect(codeScroll).toHaveCSS('outline-style', 'solid');
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => codeScroll.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
        await expect(copy).toBeInViewport({ ratio: 1 });
        assert.equal(await copy.evaluate(button => button.getBoundingClientRect().x), copyX);
        await page.keyboard.press('Shift+Tab');
        await expect(copy).toBeFocused();
        await page.keyboard.press('Enter');
        const copied = codePanel.getByRole('status');
        await expect(copied).toHaveText('Code copied');
        await expect(copied).toBeInViewport({ ratio: 1 });
        await expect(copy).toBeFocused();
        assert.equal(await page.evaluate(() => window.copiedArticleCode), code);
        await page.evaluate(() => { window.denyArticleClipboard = true; });
        await page.keyboard.press('Enter');
        await expect(copied).toHaveText('Copy failed. Select the code manually.');
        await expect(copied).toBeInViewport({ ratio: 1 });
        await expect(copy).toBeFocused();
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
      const desktop = width > 900;
      const nav = toc.locator('nav');
      const details = toc.locator('details');
      await expect(desktop ? nav : details).toBeVisible();
      await expect(desktop ? details : nav).toBeHidden();
      const bodyBox = await reading.boundingBox();
      const tocBox = await toc.boundingBox();
      if (desktop) {
        assert.ok(bodyBox.width > tocBox.width && bodyBox.x + bodyBox.width < tocBox.x);
      } else {
        assert.ok(tocBox.y + tocBox.height < bodyBox.y);
        await details.locator('summary').press('Enter');
        await page.keyboard.press('Tab');
        await expect(details.getByRole('link', { name: 'Section 1', exact: true })).toBeFocused();
      }
      const outline = desktop ? nav : details;
      const section = outline.getByRole('link', { name: 'Section 4', exact: true });
      await section.hover();
      await expect(section).toHaveCSS('color', 'rgb(145, 221, 204)');
      await outline.getByRole('link', { name: 'Section 3', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(section).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#section-4$/);
      await expect(heading).toBeFocused();
      assert.ok(await heading.evaluate(node => node.matches(':focus-visible')));
      await expect(section).toHaveCSS('color', 'rgb(38, 55, 66)');
      await expect.poll(async () => Number(await progress.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
      await expectBelowHeader(heading);
      if (desktop) await expectBelowHeader(nav);
      await page.keyboard.press('Tab');
      await expect(reading.getByRole('link', { name: 'Station index', exact: true })).toBeFocused();
      if (width === 1280) {
        const active = outline.locator('a.active');
        for (const id of ['section-5', 'section-2']) {
          await reading.locator(`#${id}`).evaluate(node =>
            window.scrollBy({ top: node.getBoundingClientRect().top - 120, behavior: 'instant' }));
          await expect(active).toHaveAttribute('href', `#${id}`);
        }
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await expect(active).toHaveCount(0);

        await section.press('Enter');
        await expect(active).toHaveAttribute('href', '#section-4');
        await expectBelowHeader(heading);
        const anchorHistory = await page.evaluate(() => history.length);
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(details).toBeVisible();
        await expect(page).toHaveURL(/#section-4$/);
        await expectBelowHeader(heading);
        await expect(heading).toBeFocused();
        await page.evaluate(() => window.scrollBy({ top: 450, behavior: 'instant' }));
        await expect.poll(async () => (await heading.boundingBox()).y).toBeLessThan(0);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await page.setViewportSize({ width: 1280, height: 900 });
        await expect(nav).toBeVisible();
        await expect.poll(async () => (await heading.boundingBox()).y).toBeLessThan(0);
        assert.equal(await page.evaluate(() => history.length), anchorHistory);
      }
    }

    content = 'An article without section headings.';
    await page.goto(articleUrl);
    await expect(reading).toContainText(content);
    await expect(toc).toHaveCount(0);
    const panel = await reading.boundingBox();
    const layout = await page.locator('.reading-layout').boundingBox();
    assert.equal(panel.width, layout.width);

    let delayedArticle;
    await page.route('**/api/v1/articles/1', route => { delayedArticle = route; }, { times: 1 });
    await page.goto('about:blank');
    await page.goto(`${articleUrl}#%73ection-4`, { waitUntil: 'load' });
    await expect.poll(() => Boolean(delayedArticle)).toBe(true);
    await expect(heading).toHaveCount(0);
    await delayedArticle.fulfill({ json: { ...article, article_content: sections } });
    await expect(heading).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expectBelowHeader(heading);
    await expect(heading).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(reading.getByRole('link', { name: 'Station index', exact: true })).toBeFocused();
  } finally { await page.close(); }
}

async function readingProgressAfterLateImage(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 750 }, reducedMotion: 'reduce' });
  const imagePath = '/__test-media/reading-progress-delayed.svg';
  const paragraphs = count => Array.from({ length: count }, (_, i) =>
    'Field note ' + (i + 1) + '. Reading continues with a measured walk past the quiet banks and the tall trees. '.repeat(3));
  const content = ['## Before the illustration', ...paragraphs(26), '![Delayed reading illustration](' + imagePath + ')',
    '## After the illustration', ...paragraphs(11)].join('\n\n');
  try {
    await page.addInitScript(() => {
      const events = window.readingViewportEvents = { scroll: 0, resize: 0 };
      window.addEventListener('scroll', () => events.scroll++, { passive: true });
      window.addEventListener('resize', () => events.resize++, { passive: true });
    });
    await mockApi(page, { authenticated: false });
    await page.route('**/api/v1/articles/1', route => route.fulfill({
      json: { ...article, comment_status: 0, article_content: content },
    }));
    let heldImage;
    await page.route('**' + imagePath, route => { heldImage = route; });
    await page.goto(base + '/article/1?lang=en');
    await waitForApplication(page);
    const reading = page.locator('.reading-article');
    const image = reading.locator('img[alt="Delayed reading illustration"]');
    const progress = page.getByRole('progressbar', { name: 'Reading progress', exact: true });
    await expect(image).toHaveAttribute('loading', 'lazy');
    await page.evaluate(() => document.fonts.ready);

    const placeImage = offset => image.evaluate((img, offset) => {
      const target = offset === 0 ? innerHeight / 2 : innerHeight + offset;
      window.scrollBy({ top: img.getBoundingClientRect().top - target, behavior: 'instant' });
    }, offset);
    // Start native lazy loading in view, then move above the held image.
    await placeImage(0);
    await expect.poll(() => Boolean(heldImage)).toBe(true);
    await placeImage(64);
    await expect.poll(() => image.evaluate(img => {
      const distance = img.getBoundingClientRect().top - innerHeight;
      return distance >= 60 && distance <= 68;
    })).toBe(true);

    const measure = () => reading.evaluate(card => {
      const height = card.offsetHeight, top = card.getBoundingClientRect().top;
      return { height, top, viewport: [innerWidth, innerHeight, scrollX, scrollY], events: window.readingViewportEvents,
        expected: Math.round(100 * Math.min(1, Math.max(0, -top / Math.max(1, height - innerHeight)))) };
    });
    const framePair = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect.poll(async () => (await measure()).expected).toBeGreaterThanOrEqual(5);
    const initial = await measure();
    assert.ok(initial.expected <= 95, 'Initial progress is between the endpoints');
    await expect(progress).toHaveAttribute('aria-valuenow', String(initial.expected));
    await framePair();
    const before = await measure();
    assert.equal(before.expected, initial.expected);
    assert.equal(await progress.getAttribute('aria-valuenow'), String(before.expected));
    assert.equal(await image.evaluate(img => img.naturalHeight), 0);

    await heldImage.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="1600"><rect width="640" height="1600" fill="#517967"/></svg>' });
    await image.evaluate(img => img.decode());
    await expect.poll(() => reading.evaluate(card => card.offsetHeight)).toBeGreaterThan(before.height + 500);
    await framePair();
    const after = await measure();
    const viewportState = ({ top, viewport, events }) => ({ top, viewport, events });
    assert.deepEqual(viewportState(after), viewportState(before), 'Image load must not scroll or resize the viewport');
    assert.ok(after.expected <= before.expected - 5, 'Article growth materially lowers measured progress');
    try {
      await expect(progress).toHaveAttribute('aria-valuenow', String(after.expected));
    } finally {
      const settled = await measure();
      assert.deepEqual(viewportState(settled), viewportState(before));
      assert.equal(settled.expected, after.expected);
    }
  } finally { await page.close(); }
}

async function commentReplyRecovery(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const comment = (id, comment_content, reply_count = 0) => ({
    id, comment_content, reply_count, user_id: null, username: null,
    avatar: null, create_time: null, parent_username: null,
  });
  const root = comment(1, 'Original comment', 6);
  const replies = Array.from({ length: 6 }, (_, index) => comment(index + 2, `Earlier reply ${index + 1}`));
  const other = comment(20, 'Unrelated comment', 6);
  const otherReplies = Array.from({ length: 6 }, (_, index) => comment(index + 21, `Separate reply ${index + 1}`));
  const { promise: delayedSubmission, resolve: releaseSubmission } = Promise.withResolvers();
  const { promise: delayedRefresh, resolve: releaseRefresh } = Promise.withResolvers();
  const replyReads = [], otherReads = [], submissions = [];
  const commentsUrl = '**/api/v1/message-comments?*';
  let posted = false, failReplyPage = true, rootRefreshFailed = false;
  await mockApi(page, { authenticated: false });
  await page.route(commentsUrl, async route => {
    if (posted && !rootRefreshFailed) {
      await delayedRefresh;
      rootRefreshFailed = true;
      return unavailable(route);
    }
    return route.fulfill({ json: pageOf([root, other], new URL(route.request().url())) });
  });
  await page.route('**/api/v1/message-comments/1/replies?*', route => {
    const response = pageOf(replies, new URL(route.request().url()));
    replyReads.push(response.page);
    if (posted && response.page === 2) response.total += 20;
    return failReplyPage && response.page === 2 ? unavailable(route) : route.fulfill({ json: response });
  });
  await page.route('**/api/v1/message-comments/20/replies?*', route => {
    const result = pageOf(otherReplies, new URL(route.request().url()));
    otherReads.push(result.page);
    return route.fulfill({ json: result });
  });
  await page.route('**/api/v1/message-comments', async route => {
    const submission = route.request().postDataJSON();
    assert.equal(submission.parent_comment_id, root.id);
    submissions.push(submission);
    if (submissions.length === 1) {
      await delayedSubmission;
      return unavailable(route);
    }
    const reply = comment(8, 'Newest reply');
    replies.push(reply);
    root.reply_count++;
    posted = true;
    return route.fulfill({ json: reply });
  });
  const floor = page.locator('.comment-floor').filter({ hasText: 'Original comment' });
  const otherFloor = page.locator('.comment-floor').filter({ hasText: 'Unrelated comment' });
  const rows = floor.locator('.comment-replies .public-comment');
  const otherRows = otherFloor.locator('.comment-replies .public-comment');
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  try {
    await page.goto(`${base}/message?lang=en`);
    const messageInput = page.getByRole('textbox', { name: 'Send a message', exact: true });
    await messageInput.focus();
    await expect(messageInput).toHaveCSS('outline-width', '3px');
    await expect(rows).toHaveCount(5);
    await floor.getByRole('button', { name: 'Show 1 more replies', exact: true }).click();
    await expect(retry).toBeVisible();
    await expect(rows).toHaveCount(5);
    failReplyPage = false;
    await retry.click();
    await expect(rows).toHaveCount(6);
    assert.deepEqual(replyReads, [1, 2, 2]);
    await otherFloor.getByRole('button', { name: 'Show 1 more replies', exact: true }).click();
    await expect(otherRows).toHaveCount(6);

    replyReads.length = 0;
    await page.setViewportSize({ width: 320, height: 640 });
    await floor.locator(':scope > .public-comment').getByRole('button', { name: 'Reply', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Write your thoughts', exact: true });
    await editor.fill('Newest reply');
    await page.getByRole('button', { name: 'Post anonymous comment', exact: true }).press('Enter');
    await expect.poll(() => submissions.length).toBe(1);
    const posting = page.getByRole('button', { name: 'Posting…', exact: true });
    await expect(posting).toBeDisabled();
    await expect(posting).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    releaseSubmission();
    await expect(page.getByRole('alert')).toContainText('Your comment submission is not yet confirmed.');
    const confirmSubmission = page.getByRole('button', { name: 'Confirm original submission', exact: true });
    await expect(confirmSubmission).toBeEnabled();
    await expect(confirmSubmission).toBeFocused();
    await expect(confirmSubmission).toBeInViewport();
    await expect(editor).toBeDisabled();
    await expect(editor).toHaveValue('Newest reply');
    assert.equal(submissions.length, 1, 'The disabled submit button blocks repeated keys while waiting');
    const pendingRefresh = page.waitForRequest(commentsUrl);
    await page.keyboard.press('Enter');
    await pendingRefresh;
    assert.deepEqual(submissions, [submissions[0], submissions[0]], 'Keyboard confirmation replays only the original submission');
    await expect(page.getByText('Your comment has been posted.', { exact: true })).toBeVisible();
    releaseRefresh();
    await expect(retry).toBeVisible();
    await waitForApplication(page);
    const retainedReplies = await rows.count();
    await retry.click();
    await expect(floor.getByRole('button', { name: 'Show 2 more replies', exact: true })).toBeVisible();
    await waitForApplication(page);
    assert.deepEqual(replyReads, [1], 'Read reply page 1 once for the refreshed floor');
    assert.deepEqual(otherReads, [1, 2], 'An unrelated floor keeps its loaded replies');
    await expect(otherRows).toHaveCount(6);
    assert.equal(retainedReplies, 6, 'Keep the previous replies while the floor refresh fails');
    await floor.getByRole('button', { name: 'Show 2 more replies', exact: true }).click();
    await expect(rows).toHaveCount(7);
    await expect(rows.last()).toContainText('Newest reply');
    await expect(floor.locator('.comment-more')).toHaveCount(0);
  } finally {
    releaseSubmission();
    releaseRefresh();
    await page.close();
  }
}

async function guestbookMessageRecovery(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 480 }, reducedMotion: 'reduce' });
  const { promise: rejectedSubmission, resolve: rejectSubmission } = Promise.withResolvers();
  const { promise: pendingWall, resolve: releaseWall } = Promise.withResolvers();
  const draft = '🦉'.repeat(60);
  const earlier = 'An earlier guestbook note';
  const post = (id, message) => ({ id, user_id: null, username: null, avatar: null, message, image_path: null, create_time: null });
  const submissions = [];
  let wallReads = 0;
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/tree-hole', async route => {
    if (++wallReads === 1) {
      await pendingWall;
      return unavailable(route);
    }
    return route.fulfill({ json: [post(1, 'Stale copy of the new post'), post(2, earlier)] });
  });
  await page.route('**/api/v1/tree-hole/guest', async route => {
    const { message } = route.request().postDataJSON();
    submissions.push(message);
    if (submissions.length === 1) {
      await rejectedSubmission;
      return route.fulfill({ status: 429, json: { code: 'too_many_requests', retryable: true } });
    }
    return route.fulfill({ json: post(1, message) });
  });
  try {
    await page.goto(`${base}/message?lang=en`);
    const form = page.locator('.message-form-wrap');
    const editor = form.getByRole('textbox', { name: 'Send a message', exact: true });
    const send = form.getByRole('button', { name: 'Send', exact: true });
    await expect(send).toBeDisabled();
    await editor.fill('a'.repeat(61));
    await expect(editor).toHaveAccessibleDescription('Messages can be at most 60 characters.');
    await expect(send).toBeDisabled();
    await editor.fill(draft);
    await expect(editor).toHaveValue(draft);
    await page.keyboard.press('Tab');
    await expect(send).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => submissions.length).toBe(1);
    const sending = form.getByRole('button', { name: 'Sending…', exact: true });
    await expect(sending).toBeDisabled();
    await expect(sending).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    rejectSubmission();
    const alert = form.getByRole('alert').filter({ hasText: 'Too many requests' });
    await expect(alert).toHaveText('Too many requests. Please try again later.');
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(editor).toHaveValue(draft);
    await expect(send).toBeEnabled();
    await expect(send).toBeFocused();
    await expect(send).toBeInViewport({ ratio: 1 });
    assert.deepEqual(submissions, [draft]);
    releaseWall();
    const wallAlert = form.getByRole('alert').filter({ hasText: 'Unable to load messages' });
    await expect(wallAlert).toBeVisible();
    await expect(alert).toBeVisible();

    await page.keyboard.press('Enter');
    await expect(page.locator('.message-barrage-item')).toHaveText(draft);
    await expect(editor).toHaveValue('');
    await expect(editor).toBeFocused();
    await expect(send).toBeDisabled();
    await expect(alert).toHaveCount(0);
    await expect(wallAlert).toBeVisible();
    assert.deepEqual(submissions, [draft, draft]);
    await wallAlert.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.locator('.message-barrage-item')).toHaveText([draft, earlier]);
    await expect(wallAlert).toHaveCount(0);
    assert.equal(wallReads, 2);
  } finally {
    rejectSubmission();
    releaseWall();
    await page.close();
  }
}

async function commentCharacterLimit(browser) {
  const page = await browser.newPage({ locale: 'en' });
  const submissions = [];
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/message-comments', route => {
    const { content } = route.request().postDataJSON();
    submissions.push(content);
    return route.fulfill({ json: {
      id: 1, user_id: null, username: null, avatar: null, comment_content: content,
      create_time: null, parent_username: null, reply_count: 0,
    } });
  });
  try {
    await page.goto(`${base}/message?lang=en`);
    const editor = page.getByRole('textbox', { name: 'Write your thoughts', exact: true });
    const submit = page.getByRole('button', { name: 'Post anonymous comment', exact: true });
    await editor.fill('a'.repeat(1025));
    await expect(editor).toHaveAccessibleDescription('Comments can be at most 1024 characters.');
    await expect(submit).toBeDisabled();

    const withinLimit = '🦉'.repeat(1024);
    await editor.fill(withinLimit);
    await expect(editor).toHaveValue(withinLimit);
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByText('Your comment has been posted.', { exact: true })).toBeVisible();
    assert.deepEqual(submissions, [withinLimit]);
  } finally { await page.close(); }
}

async function guestbookReducedMotion(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
  const messages = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1, message: `Guestbook note ${index + 1} from a reader enjoying the album.`,
    user_id: null, username: null, avatar: null, image_path: null, create_time: null,
  }));
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/tree-hole', route => route.fulfill({ json: messages }));
  try {
    await page.goto(`${base}/message?lang=en`);
    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    const wall = page.locator('.message-barrage');
    const items = wall.locator('.message-barrage-item');
    await expect(items).toHaveText(messages.map(item => item.message));
    await expect(items.last()).toHaveCSS('border-top-left-radius', rounded);
    await expect.poll(() => wall.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const composer = document.querySelector('.message-form-wrap').getBoundingClientRect();
      const comments = document.querySelector('.message-comment-wrap').getBoundingClientRect();
      return bounds.top >= composer.bottom && bounds.bottom <= comments.top
        && [...node.querySelectorAll('.message-barrage-item > span')].every(text => {
          const range = document.createRange();
          range.selectNodeContents(text);
          const content = range.getBoundingClientRect();
          return content.top >= bounds.top && content.bottom <= bounds.bottom
            && content.left >= bounds.left && content.right <= bounds.right;
        });
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(items.first()).toHaveCSS('animation-name', 'message-float');
    await expect(wall).toHaveCSS('position', 'absolute');
  } finally { await page.close(); }
}

async function photoRecovery(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 } });
  const errors = [], reads = [];
  let failSecond = true, shortPage = false, releaseSecond;
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/links/classes?*', route => route.fulfill({ json: [] }));
  const photo = id => ({ id, title: `Photo ${id}`, classify: null, cover: null, url: null, introduction: null, link_type: 'lovePhoto', create_time: null });
  await page.route('**/api/v1/links/page?*', route => {
    const params = new URL(route.request().url()).searchParams;
    assert.equal(params.get('kind'), 'lovePhoto');
    const number = Number(params.get('page')), size = Number(params.get('size'));
    reads.push(number);
    function send() {
      if (number === 2 && failSecond) return unavailable(route);
      // A new leading photo shifts page 2 after page 1 has already loaded.
      const ids = number === 1 ? Array.from({ length: 12 }, (_, index) => 14 - index)
        : shortPage ? [] : [3, 2, 1];
      return route.fulfill({ json: { items: ids.map(photo), total: shortPage ? 100 : number === 1 ? 14 : 15, page: number, size } });
    }
    if (number === 2) { releaseSecond = send; return; }
    return send();
  });
  try {
    await page.goto(`${base}/travel?lang=en`);
    const next = page.getByRole('button', { name: 'Next page', exact: true });
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    const end = page.locator('.travel-end');
    await expect(page.locator('.travel-photo-card')).toHaveCount(12);
    await next.press('Enter');
    await expect.poll(() => Boolean(releaseSecond)).toBe(true);
    await expect(next).toBeFocused();
    await expect(next).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(reads, [1, 2]);
    await releaseSecond();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('.travel-photo-card')).toHaveCount(12);
    await expect(retry).toBeFocused();
    await expect(retry).toBeEnabled();
    releaseSecond = null;
    failSecond = false;
    await retry.press('Enter');
    await expect.poll(() => Boolean(releaseSecond)).toBe(true);
    await expect(retry).toBeFocused();
    await expect(retry).toBeDisabled();
    await releaseSecond();
    await expect(page.locator('.travel-photo-card')).toHaveCount(14);
    await expect(next).toHaveCount(0);
    await expect(end).toBeFocused();
    await expect(end).toBeInViewport();
    assert.deepEqual(reads, [1, 2, 2]);

    shortPage = true;
    releaseSecond = null;
    reads.length = 0;
    await page.reload();
    await expect(page.locator('.travel-photo-card')).toHaveCount(12);
    await next.press('Enter');
    await expect.poll(() => Boolean(releaseSecond)).toBe(true);
    const back = page.getByRole('button', { name: 'Back to top', exact: true });
    await back.focus();
    await expect(back).toBeFocused();
    await releaseSecond();
    await expect(end).toBeVisible();
    await expect(next).toHaveCount(0);
    await expect(back).toBeFocused();
    assert.deepEqual(reads, [1, 2], 'An empty acknowledged page ends browsing even with a stale larger total');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function verifyPhotoThumbnail(card) {
  const frame = card.locator('.travel-photo-image');
  const image = frame.locator('img');
  await expect(card).toHaveCSS('clip-path', /^path\("M.+Z"\)$/i);
  await expect(card).toHaveCSS('overflow', 'hidden');
  await expect(frame).toHaveCSS('clip-path', 'none');
  await expect.poll(() => card.evaluate(node => {
    const { width, height } = node.getBoundingClientRect();
    return Math.abs(width / height - 16 / 10);
  })).toBeLessThan(.01);
  await card.page().mouse.move(0, 0);
  await image.scrollIntoViewIfNeeded();
  await image.evaluate(node => node.decode());
  await expect(image).toHaveCSS('object-fit', 'cover');
  await expect(image).toHaveCSS('object-position', '50% 50%');
  await expect.poll(() => image.evaluate(node => {
    const photo = node.getBoundingClientRect();
    const frame = node.parentElement.getBoundingClientRect();
    return Math.max(...['top', 'right', 'bottom', 'left'].map(edge => Math.abs(photo[edge] - frame[edge])));
  }), { message: 'The photo fills the thumbnail frame to crop from the center' }).toBeLessThan(1);
}

async function initialPhotoCollection(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 } });
  const firstClass = 'Beach & sea';
  const longClass = 'TheArchiveOfIndependentSounds';
  const widePhoto = '/__test-media/album-landscape.svg';
  const tallPhoto = '/__test-media/album-portrait.svg';
  const photoDate = '2026-10-08';
  const photos = Array.from({ length: 14 }, (_, index) => ({
    id: index + 1, title: `Photo ${index + 1}`, classify: index < 2 ? firstClass : longClass,
    cover: [widePhoto, tallPhoto][index] ?? null, url: null, introduction: null, link_type: 'lovePhoto', create_time: photoDate,
  }));
  const classes = [{ classify: firstClass, count: 2 }, { classify: longClass, count: 12 }];
  const classUrl = '**/api/v1/links/classes?kind=lovePhoto';
  const { promise: initialClasses, resolve: releaseClasses } = Promise.withResolvers();
  const photoReads = [];
  let failClasses = false;
  await mockApi(page, { authenticated: false });
  await page.route(`**${widePhoto}`, route => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="570"><rect width="100%" height="100%" fill="#181818"/></svg>' }));
  // The full portrait is mostly dark; only its visible center crop is bright.
  await page.route(`**${tallPhoto}`, route => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="1200"><rect width="100%" height="100%" fill="#000"/><rect y="505" width="240" height="190" fill="#fff"/></svg>' }));
  await page.route(classUrl, async route => {
    await initialClasses;
    return failClasses ? unavailable(route) : route.fulfill({ json: classes });
  });
  await page.route('**/api/v1/links/page?kind=lovePhoto&*', route => {
    const url = new URL(route.request().url());
    const classify = url.searchParams.get('classify');
    const result = pageOf(photos.filter(photo => !classify || photo.classify === classify), url);
    photoReads.push([classify, result.page]);
    return route.fulfill({ json: result });
  });
  const gallery = page.locator('.travel-photo-card');
  const loading = page.getByRole('status').filter({ hasText: 'Loading photos…' });
  const heading = page.locator('.travel-content > h2');
  try {
    const requestedClasses = page.waitForRequest(classUrl);
    await page.goto(`${base}/travel?lang=en`);
    await requestedClasses;
    const waitingForClasses = await loading.count();
    releaseClasses();
    await expect(heading).toHaveText(firstClass);
    await expect(gallery).toHaveCount(2);
    await expect(page.locator('.travel-banner')).toHaveCount(0);
    await expect(page.locator('.travel-end')).toHaveCount(0);
    const filters = page.locator('.travel-filters');
    await expect(filters).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    for (const button of await filters.getByRole('button').all()) {
      await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    await waitForApplication(page);
    assert.deepEqual(photoReads, [[firstClass, 1]]);
    assert.equal(waitingForClasses, 1, 'The initial loading state is visible while categories are pending');
    await expect(loading).toHaveCount(0);

    await page.getByRole('button', { name: 'All photos', exact: true }).click();
    await expect(heading).toHaveText('All photos');
    await expect(gallery).toHaveCount(12);
    assert.deepEqual(photoReads, [[firstClass, 1], [null, 1]]);

    failClasses = true;
    photoReads.length = 0;
    await page.reload();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Unable to load photo categories');
    await expect(heading).toHaveText('All photos');
    await expect(gallery).toHaveCount(12);
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(gallery).toHaveCount(14);

    failClasses = false;
    await page.getByRole('button', { name: 'Retry categories', exact: true }).click();
    await expect(heading).toHaveText(firstClass);
    await expect(gallery).toHaveCount(2);
    await expect(alert).toHaveCount(0);
    await waitForApplication(page);
    assert.deepEqual(photoReads, [[null, 1], [null, 2], [firstClass, 1]]);
    for (const [index, tone, color] of [[0, 'dark', 'rgb(255, 255, 255)'], [1, 'light', 'rgb(0, 0, 0)']]) {
      const card = gallery.nth(index);
      await verifyPhotoThumbnail(card);
      await expect(card).toHaveAttribute('data-photo-tone', tone);
      await expect(card.locator('.travel-photo-body strong')).toHaveCSS('color', color);
      const date = card.locator('time');
      await expect(date).toHaveAttribute('datetime', photoDate);
      await expect(date).toHaveCSS('color', color);
    }

    await page.setViewportSize({ width: 568, height: 320 });
    const opener = page.getByRole('button', { name: 'View photo: Photo 1', exact: true });
    await opener.press('Enter');
    const lightbox = page.getByRole('dialog', { name: 'View image', exact: true });
    const close = lightbox.getByRole('button', { name: 'Close image', exact: true });
    const image = lightbox.getByRole('img');
    await expect(close).toBeFocused();
    await expect(image).toHaveAccessibleName('Photo 1');
    await image.evaluate(node => node.decode());
    const closeBox = await close.boundingBox();
    const photoBox = await image.boundingBox();
    assert.ok(closeBox.width >= 44 && closeBox.height >= 44, 'The close button has a 44px touch target');
    assert.ok(photoBox.y >= closeBox.y + closeBox.height && photoBox.y + photoBox.height <= 320,
      'The photo fits on screen below the close button');
    await image.hover();
    const position = await page.evaluate(() => scrollY);
    assert.ok(await page.evaluate(() => document.scrollingElement.scrollHeight > scrollY + innerHeight),
      'The page behind the lightbox has room to scroll');
    await page.mouse.wheel(0, 600);
    await page.keyboard.press('PageDown');
    await waitForApplication(page);
    assert.equal(await page.evaluate(() => scrollY), position, 'Scrolling the lightbox keeps the album in place');
    await page.keyboard.press('Escape');
    await expect(lightbox).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(opener).toBeInViewport();
    assert.equal(await page.evaluate(() => scrollY), position, 'Closing with the opener still in view preserves the page position');

    await page.setViewportSize({ width: 800, height: 320 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const shortViewport = { width: 800, height: Math.floor((await opener.boundingBox()).y) - 1 };
    await page.setViewportSize(shortViewport);
    await opener.evaluate(node => {
      node.focus({ preventScroll: true });
    });
    await expect(opener).not.toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(close).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    assert.equal(await page.evaluate(() => scrollY), 0, 'Closing preserves the position when the opener already started outside the viewport');
    await expect(opener).not.toBeInViewport();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(opener).toBeInViewport({ ratio: 1 });
    await opener.press('Enter');
    await expect(close).toBeFocused();
    await page.setViewportSize(shortViewport);
    await expect(gallery.first()).not.toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await expect(opener).toBeInViewport();

    await page.setViewportSize({ width: 320, height: 640 });
    await verifyPhotoThumbnail(gallery.nth(1));
    await page.getByRole('button', { name: `${longClass} 12`, exact: true }).press('Enter');
    await expect(heading).toHaveText(longClass);
    await expect(gallery).toHaveCount(12);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    await expect(page.getByRole('heading', { name: 'Photo album', exact: true })).toHaveCount(1);
    await expect.poll(() => filters.getByRole('button').evaluateAll(buttons =>
      buttons.every(button => {
        const bounds = button.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(button);
        const text = range.getBoundingClientRect();
        return text.left >= bounds.left && text.right <= bounds.right;
      }))).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  } finally {
    releaseClasses();
    await page.close();
  }
}

async function photoCategoryRetryFocus(browser) {
  for (const classes of [[{ classify: 'Coast', count: 2 }], []]) {
    const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
    try {
      let reads = 0, respond;
      await mockApi(page, { authenticated: false });
      await page.route('**/api/v1/links/classes?kind=lovePhoto', route => {
        if (++reads === 1) return unavailable(route);
        respond = fail => fail ? unavailable(route) : route.fulfill({ json: classes });
      });
      await page.goto(`${base}/travel?lang=en`);
      const retry = page.getByRole('button', { name: /^Retry(?:ing)? categories/ });
      const heading = page.locator('.travel-content > h2');
      await expect(retry).toBeVisible();
      await expect(heading).toHaveText('All photos');
      await page.getByRole('button', { name: 'Open navigation', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(retry).toBeFocused();

      for (const fail of [true, false]) {
        respond = null;
        await page.keyboard.press('Enter');
        await expect.poll(() => Boolean(respond)).toBe(true);
        await expect(retry).toHaveText('Retrying categories…');
        await expect(retry).toBeDisabled();
        await expect(retry).toBeFocused();
        await expect(retry).toBeInViewport({ ratio: 1 });
        await expect(heading).toHaveText('All photos');
        await page.keyboard.press('Enter');
        await respond(fail);
        if (fail) {
          await expect(retry).toBeEnabled();
          await expect(retry).toBeFocused();
        }
      }

      await expect(retry).toHaveCount(0);
      const destination = classes.length ? page.getByRole('button', { name: 'Coast 2', exact: true }) : heading;
      if (classes.length) await expect(destination).toHaveAttribute('aria-pressed', 'true');
      await expect(destination).toBeFocused();
      await expect(destination).toBeInViewport({ ratio: 1 });
      assert.equal(reads, 3, 'Pressing Enter again while waiting does not request categories again');
    } finally { await page.close(); }
  }
}

async function loveTabLayout(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 601, height: 900 }, reducedMotion: 'reduce' });
  const withCovers = { ...site, media: {
    ...site.media, love_moments_cover: fixtureImage, love_photos_cover: fixtureImage, love_wishes_cover: fixtureImage,
  } };
  const state = { authenticated: false, site };
  await mockApi(page, state);
  try {
    const tabs = page.getByRole('navigation', { name: 'Love journal content', exact: true });
    const cards = tabs.getByRole('button');
    for (const [width, configuredSite] of [[601, site], [768, withCovers]]) {
      state.site = configuredSite;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${base}/love?lang=en`);
      await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
      await expect(page.locator('html')).toHaveCSS('font-size', '32px');
      await expect(tabs.locator('strong')).toHaveText(['Moments', 'Photos', 'Wishes']);
      await expect(tabs.locator('img.love-tab-icon')).toHaveCount(configuredSite === withCovers ? 3 : 0);
      await expectCurvedBorderedSurface(cards.last());
      await expect.poll(() => cards.evaluateAll(nodes => nodes.every(card => {
        const bounds = card.getBoundingClientRect();
        return [...card.querySelectorAll('strong, small')].every(node => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const text = range.getBoundingClientRect();
          return text.left >= bounds.left && text.right <= bounds.right
            && text.top >= bounds.top && text.bottom <= bounds.bottom;
        });
      }))).toBe(true);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    const [moments, photos, wishes] = await cards.all();
    await moments.focus();
    await page.keyboard.press('Tab');
    await expect(photos).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(wishes).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(wishes).toHaveAttribute('aria-pressed', 'true');
  } finally { await page.close(); }
}

async function lovePhotoRecovery(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 } });
  const album = 'GoldenHourAroundTheAlpineValleys';
  let failClasses, failPhotos, classReads, shortPage = false;
  let heldPage, lastPhotoClass;
  const photoReads = [];
  const photo = id => ({
    id, title: id === 23 ? null : `Photo ${id}`, classify: album,
    cover: id >= 23 ? fixtureImage : null, url: null, introduction: null, link_type: 'lovePhoto', create_time: null,
  });
  let photos = Array.from({ length: 13 }, (_, index) => photo(index + 1));
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/links/classes?kind=lovePhoto', route => {
    classReads++;
    return failClasses
      ? route.fulfill({ status: 409, json: { code: 'conflict', retryable: false } })
      : route.fulfill({ json: [{ classify: album, count: photos.length }] });
  });
  await page.route('**/api/v1/links/page?kind=lovePhoto&*', async route => {
    const url = new URL(route.request().url());
    const result = pageOf(photos, url);
    lastPhotoClass = url.searchParams.get('classify');
    photoReads.push(result.page);
    if (heldPage && result.page === 2) {
      const hold = heldPage;
      heldPage = null;
      await hold;
      if (route.request().failure()) return;
    }
    if (shortPage && result.page === 2) return route.fulfill({ json: { ...result, items: [], total: 100 } });
    return failPhotos && result.page === 2 ? unavailable(route) : route.fulfill({ json: result });
  });
  const alert = page.getByRole('alert');
  const gallery = page.locator('.travel-photo-card');
  const category = page.getByRole('button', { name: `${album} 13`, exact: true });
  const more = page.getByRole('button', { name: 'Load more photos', exact: true });
  try {
    for (const [classFailure, photoFailure] of [[true, false], [false, true], [true, true]]) {
      failClasses = classFailure;
      failPhotos = photoFailure;
      classReads = 0;
      photoReads.length = 0;
      await page.goto(`${base}/love?lang=en`);
      await expect(gallery).toHaveCount(12);
      if (classFailure) await expect(alert).toContainText('The content or state has changed');
      else await expect(category).toBeVisible();
      if (photoFailure) {
        await more.click();
        await expect(alert).toContainText('The service is temporarily unavailable');
        await expect(gallery).toHaveCount(12);
      }

      failClasses = failPhotos = false;
      await page.getByRole('button', { name: 'Try again', exact: true }).click();
      await expect(category).toBeVisible();
      await expect(gallery).toHaveCount(photoFailure ? 13 : 12);
      await expect(alert).toHaveCount(0);
      assert.equal(classReads, classFailure ? 2 : 1);
      assert.deepEqual(photoReads, photoFailure ? [1, 2, 2] : [1]);
    }

    photoReads.length = 0;
    await page.goto(`${base}/love?lang=en`);
    await expect(gallery).toHaveCount(12);
    const { promise, resolve } = Promise.withResolvers();
    heldPage = promise;
    const pageTwo = page.waitForRequest('**/api/v1/links/page?kind=lovePhoto&page=2&size=12');
    const tabs = page.getByRole('navigation', { name: 'Love journal content', exact: true });
    try {
      await more.click();
      const pending = await pageTwo;
      const canceled = page.waitForEvent('requestfailed', (request) => request === pending);
      await tabs.getByRole('button', { name: /^Moments/ }).click();
      await canceled;
    } finally {
      resolve();
    }
    await tabs.getByRole('button', { name: /^Photos/ }).click();
    await expect(gallery).toHaveCount(13);
    assert.deepEqual(photoReads, [1, 2, 2], 'Returning to Photos resumes the interrupted page');
    await tabs.getByRole('button', { name: /^Moments/ }).click();
    await tabs.getByRole('button', { name: /^Photos/ }).click();
    await expect(gallery).toHaveCount(13);
    await waitForApplication(page);
    assert.deepEqual(photoReads, [1, 2, 2], 'Returning to Photos keeps the completed collection');

    photos = Array.from({ length: 23 }, (_, index) => photo(23 - index));
    photoReads.length = 0;
    await page.goto(`${base}/love?lang=en`);
    await expect(gallery).toHaveCount(12);
    const largerCategory = page.getByRole('button', { name: `${album} 23`, exact: true });
    await expect(largerCategory).toBeVisible();
    // A newly published first photo shifts the offset and repeats Photo 12 on page 2.
    photos.unshift(photo(24));
    await more.click();
    await expect(gallery).toHaveCount(23);
    await expect(more).toHaveCount(0);
    assert.deepEqual(photoReads, [1, 2]);

    const opener = page.getByRole('button', { name: `View photo: ${album}`, exact: true });
    await opener.press('Enter');
    const lightbox = page.getByRole('dialog', { name: 'View image', exact: true });
    await expect(lightbox.getByRole('img')).toHaveAccessibleName(album);
    await expect(lightbox.getByRole('button', { name: 'Close image', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(lightbox).toHaveCount(0);
    await expect(opener).toBeFocused();

    shortPage = true;
    photoReads.length = 0;
    await largerCategory.click();
    await expect(gallery).toHaveCount(12);
    await more.click();
    await expect(page.locator('#love-panel')).toHaveAttribute('aria-busy', 'false');
    await expect(more).toHaveCount(0);
    assert.deepEqual(photoReads, [1, 2], 'An empty category page ends browsing even with a stale larger total');
    assert.equal(lastPhotoClass, album);

    const all = page.getByRole('button', { name: /^All \d+$/ });
    await all.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(gallery).toHaveCount(12);
    assert.deepEqual(photoReads, [1, 2, 1]);
    assert.equal(lastPhotoClass, null);

    await page.setViewportSize({ width: 320, height: 700 });
    const filter = page.getByRole('button', { name: new RegExp(`^${album} `) });
    const heading = page.getByRole('heading', { name: album, exact: true });
    const image = gallery.first();
    const outline = () => filter.evaluate(node => getComputedStyle(node).outlineColor);
    for (const dark of [false, true]) {
      if (dark) {
        await page.evaluate(() => localStorage.setItem('xocs-theme', 'dark'));
        await page.reload();
        await expect(page.locator('.public-page')).toHaveClass(/theme-dark/);
      }
      await filter.click();
      await expect(filter).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => heading.evaluate(node => {
        const { left, right } = node.getBoundingClientRect();
        return left >= 0 && right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
      }), { message: 'The selected album heading stays within the viewport' }).toBe(true);
      const selectedOutline = await outline();
      await page.keyboard.press('Tab');
      await expect(image).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(filter).toBeFocused();
      assert.ok(await filter.evaluate(node => node.matches(':focus-visible')));
      assert.notEqual(await outline(), selectedOutline, 'Keyboard focus differs from selection');

      await page.keyboard.press('Tab');
      await verifyPhotoThumbnail(image);
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: 'Close image', exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(image).toBeFocused();
    }

    photos = [];
    await page.reload();
    await expect(page.getByRole('heading', { name: 'No photos in this collection yet', exact: true })).toBeVisible();
    await expect(more).toHaveCount(0);
  } finally { await page.close(); }
}

async function photoContinuationFocus(browser) {
  const photos = Array.from({ length: 25 }, (_, index) => ({
    id: index + 1, title: `Photo ${index + 1}`, classify: 'Scenes', cover: fixtureImage,
    url: null, introduction: null, link_type: 'lovePhoto', create_time: '2026-10-08',
  }));
  for (const [path, label, finished] of [
    ['/travel', 'Next page', '~~You have reached the end~~'],
    ['/love', 'Load more photos', 'End of this photo collection'],
  ]) {
    const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
    try {
      const reads = [];
      let respond;
      await mockApi(page, { authenticated: false });
      await page.route('**/api/v1/links/classes?*', route => route.fulfill({ json: [{ classify: 'Scenes', count: 25 }] }));
      await page.route('**/api/v1/links/page?*', route => {
        const result = pageOf(photos, new URL(route.request().url()));
        reads.push(result.page);
        if (result.page === 1) return route.fulfill({ json: result });
        respond = fail => fail ? unavailable(route) : route.fulfill({ json: result });
      });
      await page.goto(`${base}${path}?lang=en`);
      const action = page.locator('.travel-more');
      const cards = page.locator('.travel-photo-card');
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      await expect(action).toHaveText(label);
      await expect(action).toBeEnabled();
      await page.getByRole('button', { name: 'View photo: Photo 12', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(action).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
      await expect(action).toBeFocused();
      await expect(action).toBeDisabled();
      await expect(action).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Enter');
      await respond(true);
      respond = null;

      await expect(cards).toHaveCount(12);
      await expect(retry).toBeFocused();
      await expect(retry).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
      await expect(action).toBeFocused();
      await respond(false);
      respond = null;
      await expect(cards).toHaveCount(24);
      await expect(action).toHaveText(label);
      await expect(action).toBeEnabled();
      await expect(action).toBeFocused();
      await expect(action).toBeInViewport({ ratio: 1 });

      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
      await respond(false);
      await expect(cards).toHaveCount(25);
      const end = page.getByText(finished, { exact: true });
      await expect(end).toBeFocused();
      await expect(end).toBeInViewport({ ratio: 1 });
      assert.deepEqual(reads, [1, 2, 2, 3]);
    } finally { await page.close(); }
  }
}

async function loveNotesRecovery(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
  const entries = Array.from({ length: 11 }, (_, index) => ({
    id: index + 1, user_id: 1, username: 'Reader', content: `Entry ${index + 1}`,
    image_path: index === 10 ? fixtureImage : null, is_public: 1, create_time: '2026-10-08', like_count: 0,
  }));
  const reads = [];
  let respond, holdFirstPage = false;
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/notes/page?*', route => {
    const result = pageOf(entries, new URL(route.request().url()));
    reads.push(result.page);
    if (result.page === 1 && !holdFirstPage) return route.fulfill({ json: result });
    respond = fail => fail ? unavailable(route) : route.fulfill({ json: result });
  });
  try {
    await page.goto(`${base}/love?lang=en`);
    const moments = page.getByRole('button', { name: /^Moments/ });
    const photos = page.getByRole('button', { name: /^Photos/ });
    const results = page.getByRole('region', { name: 'Moment entries', exact: true });
    const cards = page.locator('.love-moment-card');
    const pager = page.getByRole('navigation', { name: 'Entry pages', exact: true });
    const next = pager.getByRole('button', { name: 'Next page', exact: true });
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    await moments.click();
    await expect(cards).toHaveCount(10);
    await page.getByRole('link', { name: /^Browse more entries/ }).focus();
    await page.keyboard.press('Tab');
    await expect(next).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => Boolean(respond)).toBe(true);
    await expect(next).toBeFocused();
    await expect(next).toBeDisabled();
    await expect(next).toBeInViewport({ ratio: 1 });
    await expect(cards).toHaveCount(0);
    await page.keyboard.press('Enter');
    await respond(true);
    respond = null;

    await expect(retry).toBeFocused();
    await expect(cards).toHaveCount(0);
    await expect(pager).toContainText('Page 2');
    await retry.press('Enter');
    await expect.poll(() => Boolean(respond)).toBe(true);
    await expect(results).toBeFocused();
    await respond(false);
    const image = results.getByRole('button', { name: 'Enlarge image', exact: true });
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText('Entry 11');
    await page.keyboard.press('Tab');
    await expect(image).toBeFocused();
    await expect(next).toBeDisabled();
    await expect(image.locator('img')).toHaveAccessibleName('Note image');
    await page.keyboard.press('Enter');
    const preview = page.getByRole('dialog', { name: 'View image', exact: true });
    await expect(preview.getByRole('img')).toHaveAttribute('src', `${base}${fixtureImage}`);
    await expect(preview.getByRole('img')).toHaveAccessibleName('Note image');
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(image).toBeFocused();

    respond = null;
    await photos.click();
    await moments.click();
    await expect.poll(() => Boolean(respond)).toBe(true);
    await expect(cards).toHaveCount(0);
    await expect(results.getByRole('status')).toHaveText('Loading entries…');
    await respond(false);
    await expect(cards).toHaveCount(1);
    await expect(pager).toContainText('Page 2');
    assert.deepEqual(reads, [1, 2, 2, 2]);

    async function reopenMoments() {
      respond = null;
      await photos.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Shift+Tab');
      await expect(moments).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
    }

    entries.pop();
    holdFirstPage = true;
    await reopenMoments();
    const outOfRange = respond;
    respond = null;
    await outOfRange(false);
    await expect.poll(() => Boolean(respond)).toBe(true);
    await expect(results.getByRole('status')).toHaveText('Loading entries…');
    const empty = results.getByText('No entries yet.', { exact: true });
    await expect(empty).toHaveCount(0);
    await expect(moments).toBeFocused();
    await respond(false);
    await expect(cards).toHaveCount(10);
    await expect(pager).toHaveCount(0);

    entries.length = 0;
    await reopenMoments();
    await respond(false);
    await expect(empty).toBeVisible();
    await expect(moments).toBeFocused();
    assert.deepEqual(reads, [1, 2, 2, 2, 2, 1, 1]);
  } finally { await page.close(); }
}

async function loveTimerLayout(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 750 }, reducedMotion: 'reduce' });
  const countdownTitle = 'InternationalAnniversaryWeekend';
  await page.clock.setFixedTime(new Date('2026-10-08T21:43:57Z'));
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/family', route => route.fulfill({ json: [{
    id: 1, man_name: 'Lin', woman_name: 'Yu', timing: '2014-05-31T00:00:00Z',
    bg_cover: null, man_cover: null, woman_cover: null, family_info: null,
    countdown_title: countdownTitle, countdown_time: '2026-12-31T00:00:00Z',
  }] }));
  try {
    await page.goto(`${base}/love?lang=en`);
    const timer = page.locator('.love-timer');
    const clock = timer.locator('.love-clock');
    const countdown = timer.locator('.love-countdown');
    await expect(clock.locator('[data-unit]')).toHaveCount(6);
    await expect(clock.locator('[data-unit=months]')).toHaveText('4months');
    await expect(clock.locator('[data-unit=days]')).toHaveText('8days');
    await expect(clock.locator('[data-unit=hours]')).toHaveText('21hours');
    await expect(clock.locator('[data-unit=minutes]')).toHaveText('43minutes');
    await expect(clock.locator('[data-unit=seconds]')).toHaveText('57seconds');
    await expect(countdown.locator('span')).toHaveText(`${countdownTitle}：`);
    await expect(countdown.locator('strong')).toHaveText('84 days to go');
    await page.evaluate(() => document.fonts.ready);
    for (const size of ['16px', '32px']) {
      await page.evaluate(size => document.documentElement.style.setProperty('font-size', size, 'important'), size);
      await expect(page.locator('html')).toHaveCSS('font-size', size);
      await expect.poll(() => timer.evaluate(node => {
        const timerBounds = node.getBoundingClientRect();
        const parts = [...node.querySelectorAll('[data-unit], .love-countdown > *')];
        return document.documentElement.scrollWidth === innerWidth && parts.every(part => {
          const bounds = part.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(part);
          const text = range.getBoundingClientRect();
          return bounds.left >= timerBounds.left - 1 && bounds.right <= timerBounds.right + 1 &&
            text.left >= bounds.left - 1 && text.right <= bounds.right + 1;
        });
      })).toBe(true);
    }
    await page.clock.setFixedTime(new Date('2026-10-09T21:43:58Z'));
    await expect(clock.locator('[data-unit=seconds]')).toHaveText('58seconds');
    await expect(clock.locator('[data-unit=days]')).toHaveText('9days');
    await expect(countdown.locator('strong')).toHaveText('83 days to go');
    await page.clock.setFixedTime(new Date('2026-10-31T00:00:00Z'));
    await expect(clock.locator('[data-unit=months]')).toHaveText('5months');
    await expect(clock.locator('[data-unit=days]')).toHaveText('0days');
    await expect(clock.locator('[data-unit=hours]')).toHaveText('0hours');
  } finally { await page.close(); }
}

async function toolboxGroups(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 } });
  const errors = [], reads = [];
  page.on('pageerror', error => errors.push(error.message));
  const longTitle = 'TheInternationalIndependentSoundDesignCollective';
  const longGroup = 'TheArchiveOfIndependentSounds';
  const longIntroduction = 'Browse the IndependentFieldRecordingAndSoundDesignArchive for notes from small libraries and local archivists.';
  await mockApi(page, { authenticated: false, site: { ...site, web_title: longTitle } });
  const classes = ['10', 'constructor', '2', '__proto__', null];
  const audioPath = '/__test-media/toolbox.wav';
  // Two hundred milliseconds of silent PCM plays to its native ended event.
  const audio = Buffer.alloc(44 + 3_200);
  Buffer.from('UklGRjQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YRAAAAA=', 'base64').copy(audio);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.writeUInt32LE(audio.length - 44, 40);
  await page.route(`**${audioPath}`, route => route.fulfill({ contentType: 'audio/wav', body: audio }));
  await page.route('**/api/v1/links/page?*', route => {
    const url = new URL(route.request().url());
    const kind = url.searchParams.get('kind');
    reads.push([kind, Number(url.searchParams.get('page'))]);
    assert.equal(url.searchParams.get('size'), '24');
    const links = Array.from({ length: 25 }, (_, index) => ({
      id: index + 1, title: index === (kind === 'funny' ? 0 : 23) ? longTitle : `${kind} ${index + 1}`,
      classify: index === 23 ? longGroup : classes[index % classes.length],
      cover: (index === 23 && kind === 'favorites') || (index === 0 && kind === 'funny') ? fixtureImage : null,
      url: kind === 'funny' ? (index === 4 ? 'data:audio/wav,unsupported' : audioPath) : null,
      introduction: index === 23 ? longIntroduction : null,
      link_type: kind, create_time: null,
    }));
    return route.fulfill({ json: pageOf(links, url) });
  });
  const expectViewportWidth = () => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  async function expectCardCopyFits() {
    const card = page.locator('.favorite-link-card').filter({ hasText: longIntroduction });
    await expect(card.locator('strong')).toHaveText(longTitle);
    await expect(card.locator('small')).toHaveText(longIntroduction);
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => card.evaluate(node => {
      const cardBounds = node.getBoundingClientRect();
      return [...node.querySelectorAll('strong, small')].every(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const text = range.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        return text.left >= bounds.left - 1 && text.right <= bounds.right + 1 && text.bottom <= cardBounds.bottom;
      });
    })).toBe(true);
  }
  try {
    const toolbox = `${base}/favorite?lang=en&source=sidebar`;
    const fragment = '#retained-fragment';
    await page.goto(toolbox + fragment);
    const activeTab = page.locator('.favorite-feature-links').getByRole('button', { pressed: true });
    await expect(page.locator('.favorite-feature-links button > strong')).toHaveText(['Favorites', 'Music', 'Friends']);
    await expect(activeTab).toHaveAccessibleName("Favorites Browse this site’s saved links");
    const groups = page.locator('.favorite-link-group h2');
    const favorites = ['2', '10', 'constructor', '__proto__', 'My favorites', longGroup];
    await expect(groups).toHaveText(favorites);
    await expect(page.locator('.favorite-link-card')).toHaveCount(24);
    await expectViewportWidth();
    await expectCardCopyFits();
    await page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(page).toHaveURL(`${toolbox}&page=2${fragment}`);
    await expect(page.getByText('favorites 25', { exact: true })).toBeVisible();
    await expect(groups).toHaveText(['My favorites']);
    await page.reload();
    await expect(page.getByText('favorites 25', { exact: true })).toBeVisible();
    assert.deepEqual(reads, [['favorites', 1], ['favorites', 2], ['favorites', 2]]);

    await page.getByRole('button', { name: /^Friends\b/ }).click();
    await expect(page).toHaveURL(`${toolbox}&tab=friends${fragment}`);
    await expect(activeTab).toHaveAccessibleName(/^Friends\b/);
    await expect(groups).toHaveText(['♥️ Inspiration', '🥇 Friend links', '2', '10', 'constructor', '__proto__', longGroup]);
    await expect(page.locator('.friend-site-info')).toContainText(longTitle);
    await expect(page.locator('.favorite-link-card')).toHaveCount(24);
    await expectViewportWidth();
    await expectCardCopyFits();
    await page.goBack();
    await expect(page).toHaveURL(`${toolbox}&page=2${fragment}`);
    await expect(groups).toHaveText(['My favorites']);
    await expect(page.getByText('favorites 25', { exact: true })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(`${toolbox}&tab=friends${fragment}`);
    await expect(page.getByText('friendUrl 1', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: /^Music\b/ }).click();
    await expect(activeTab).toHaveAccessibleName(/^Music\b/);
    const nextTrack = page.getByRole('button', { name: 'funny 2 constructor', exact: true });
    await expect(nextTrack).toBeVisible();
    await expect(page.locator('.music-layout h2').first()).toHaveText(longTitle);
    const player = page.locator('audio');
    const trackCover = page.locator('.music-cover');
    await expect(trackCover).toHaveAttribute('src', `${base}${fixtureImage}`);
    await expect(page.getByRole('button', { name: 'funny 5', exact: true })).toHaveCount(0);
    await expect(player).toHaveAttribute('src', `${base}${audioPath}`);
    await expectViewportWidth();
    const playerBox = await player.boundingBox();
    assert.ok(playerBox && playerBox.x >= 0 && playerBox.x + playerBox.width <= 320,
      'The audio player fits within the viewport');
    await page.getByRole('button', { name: 'Switch to dark mode', exact: true }).press('Enter');
    await nextTrack.press('Enter');
    await expect(nextTrack).toBeFocused();
    await expect(page.locator('.music-layout h2').first()).toHaveText('funny 2');
    await expect(trackCover).toHaveCount(0);
    await expect(nextTrack).toHaveCSS('background-color', 'rgb(24, 38, 48)');
    await expect(nextTrack).toHaveCSS('color', 'rgb(145, 221, 204)');
    await expect(nextTrack.locator('small')).toHaveCSS('color', 'rgb(182, 201, 206)');
    await expect(groups).toHaveCount(0);

    await page.getByRole('button', { name: /^Friends\b/ }).focus();
    await page.keyboard.press('Tab');
    await expect(player).toBeFocused();
    const playTrack = () => player.evaluate(node => {
      node.muted = true;
      return node.play();
    });
    await playTrack();
    await expect(page.locator('.music-layout h2').first()).toHaveText('funny 3');
    await expect(player).toBeFocused();
    await expect(player).toHaveJSProperty('paused', true);
    await expect(player).toHaveJSProperty('ended', false);

    await nextTrack.focus();
    await playTrack();
    await expect(page.locator('.music-layout h2').first()).toHaveText('funny 4');
    await expect(nextTrack).toBeFocused();

    reads.length = 0;
    await page.goto(`${toolbox}&tab=friends&page=999999999${fragment}`);
    await expect(page).toHaveURL(`${toolbox}&tab=friends&page=2${fragment}`);
    await expect(page.getByText('friendUrl 25', { exact: true })).toBeVisible();
    assert.deepEqual(reads, [['friendUrl', 100_000], ['friendUrl', 2]]);

    const fallback = `${toolbox}&tab=unknown${fragment}`;
    await page.goto(fallback);
    await expect(groups).toHaveText(favorites);
    await expect(activeTab).toHaveAccessibleName(/^Favorites\b/);
    await activeTab.press('Enter');
    await expect(page).toHaveURL(fallback);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function toolboxPager(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
  const reads = [];
  const links = Array.from({ length: 25 }, (_, index) => ({
    id: index + 1, title: `Resource ${index + 1}`, classify: 'Resources', cover: null,
    url: '/menory', introduction: null, link_type: 'favorites', create_time: null,
  }));
  let holdNext = false, respond;
  await mockApi(page, { authenticated: false });
  await page.route('**/api/v1/links/page?*', route => {
    const url = new URL(route.request().url());
    reads.push(Number(url.searchParams.get('page')));
    const send = fail => fail ? unavailable(route) : route.fulfill({ json: pageOf(links, url) });
    if (holdNext) {
      holdNext = false;
      respond = send;
      return;
    }
    return send(false);
  });
  const toolbox = `${base}/favorite?lang=en`;
  const results = page.getByRole('region', { name: 'Toolbox results', exact: true });
  const previous = page.getByRole('button', { name: 'Previous page', exact: true });
  const next = page.getByRole('button', { name: 'Next page', exact: true });
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  async function requestPage(button) {
    respond = null;
    holdNext = true;
    await button.press('Enter');
    await expect.poll(() => Boolean(respond)).toBe(true);
    await expect(page.getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible();
  }
  async function expectVisibleFocus(button) {
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS('outline-style', 'solid');
    await expect(button).toBeInViewport({ ratio: 1 });
  }
  try {
    await page.goto(toolbox);
    await expect(page.getByRole('link', { name: 'Resource 24', exact: true })).toBeVisible();
    await requestPage(next);
    await expectVisibleFocus(next);
    await expect(next).toBeDisabled();
    await page.keyboard.press('Enter');
    await respond(true);

    for (const fail of [true, false]) {
      await expectVisibleFocus(retry);
      await requestPage(retry);
      await expect(results).toBeFocused();
      await respond(fail);
    }
    const lastLink = page.getByRole('link', { name: 'Resource 25', exact: true });
    await expect(lastLink).toBeVisible();
    await expect(results).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(lastLink).toBeFocused();

    await requestPage(previous);
    await expectVisibleFocus(previous);
    await expect(previous).toBeDisabled();
    await respond(false);
    await expect(page).toHaveURL(toolbox);
    await expect(page.getByRole('link', { name: 'Resource 24', exact: true })).toBeVisible();
    await expectVisibleFocus(previous);
    await expect(previous).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(next).toBeFocused();

    await requestPage(next);
    await expectVisibleFocus(next);
    await respond(false);
    await expect(page).toHaveURL(`${toolbox}&page=2`);
    await expect(lastLink).toBeVisible();
    await expectVisibleFocus(next);
    await expect(next).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift+Tab');
    await expect(previous).toBeFocused();
    assert.deepEqual(reads, [1, 2, 2, 2, 1, 2]);
  } finally { await page.close(); }
}

async function browsePageFallback(browser) {
  const articles = Array.from({ length: 13 }, (_, index) => ({
    ...summary, id: index + 1, article_title: `Story ${index + 1}`,
  }));
  for (const [path, label] of [
    ['/search?lang=en&q=story&source=header', 'Search result pages'],
    ['/sort?lang=en&sort_id=1&label_id=7', 'Article pages'],
  ]) {
    const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 480 }, reducedMotion: 'reduce' });
    const reads = [];
    await mockApi(page, { authenticated: false });
    await page.route('**/api/v1/articles?*', route => {
      const result = pageOf(articles, new URL(route.request().url()));
      reads.push(result.page);
      return result.page === 2 ? unavailable(route) : route.fulfill({ json: result });
    });
    try {
      const pager = page.getByRole('navigation', { name: label, exact: true });
      if (label === 'Search result pages') {
        await page.goto(`${base}/search?lang=en&page=2`);
        await expect(page.getByRole('link', { name: /^Browse all articles/ })).toBeVisible();
        await expect(pager).toHaveCount(0);
      } else {
        await page.route('**/api/v1/labels?*', route => route.fulfill({ json: [
          { id: 7, sort_id: 1, label_name: 'Weekend', label_description: null, article_count: 13 },
        ] }));
      }

      const firstPage = `${base}${path}`;
      await page.goto(firstPage);
      const last = page.getByRole('link', { name: /Story 12/ });
      await last.focus();
      await page.keyboard.press('Tab');
      await expect(pager.getByRole('button', { name: 'Next page', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(`${firstPage}&page=2`);
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      await expect(retry).toBeFocused();

      await page.keyboard.press('Tab');
      const previous = pager.getByRole('button', { name: 'Previous page', exact: true });
      await expect(previous).toBeFocused();
      await expect(previous).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(firstPage);
      await expect(last).toBeVisible();
      await expect(previous).toBeFocused();
      await expect(previous).toBeDisabled();
      await expect(retry).toHaveCount(0);
      assert.deepEqual(reads, [1, 2, 1]);
    } finally { await page.close(); }
  }
}

async function browsePagerRecovery(browser) {
  const articles = Array.from({ length: 21 }, (_, index) => ({
    ...summary, id: index + 1, article_title: `Story ${index + 1}`,
  }));
  const notes = Array.from({ length: 11 }, (_, index) => ({
    id: index + 1, user_id: 1, username: 'Reader', content: `Entry ${index + 1}`,
    image_path: index === 10 ? fixtureImage : null, is_public: 1, create_time: '2026-10-08', like_count: 0,
  }));
  const articleEndpoint = '**/api/v1/articles?*';
  for (const [path, name, endpoint, entries, role, control] of [
    ['/search?lang=en&q=story', 'Search results', articleEndpoint, articles, 'link', /Story 13/],
    ['/sort?lang=en', 'Article list', articleEndpoint, articles, 'link', /Story 13/],
    ['/menory?lang=en', 'Travel timeline', articleEndpoint, articles, 'link', /Story 21/],
    ['/jotting?lang=en', 'Journal entries', '**/api/v1/notes/page?*', notes, 'button', /^Enlarge image$/],
  ]) {
    const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
    try {
      await mockApi(page, { authenticated: false });
      const reads = [];
      let respond;
      await page.route(endpoint, route => {
        const result = pageOf(entries, new URL(route.request().url()));
        reads.push(result.page);
        if (result.page === 1) return route.fulfill({ json: result });
        respond = fail => fail ? unavailable(route) : route.fulfill({ json: result });
      });
      await page.goto(`${base}${path}`);
      const next = page.getByRole('button', { name: 'Next page', exact: true });
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      const results = page.getByRole('region', { name, exact: true });
      await expect(next).toBeEnabled();
      await next.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
      await expect(next).toBeFocused();
      await expect(next).toBeDisabled();
      await expect(next).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Enter');
      await respond(true);
      respond = null;

      await expect(retry).toBeFocused();
      await expect(retry).toBeInViewport({ ratio: 1 });
      await retry.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
      await expect(results).toBeFocused();
      await respond(false);
      const firstResultControl = results.getByRole(role, { name: control });
      await expect(firstResultControl).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(firstResultControl).toBeFocused();
      assert.deepEqual(reads, [1, 2, 2]);
    } finally { await page.close(); }
  }
}

async function searchStatus(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 } });
  try {
    await mockApi(page, { authenticated: false });
    const queries = [];
    let respond;
    await page.route('**/api/v1/articles?*', route => {
      const url = new URL(route.request().url());
      const query = url.searchParams.get('search');
      queries.push(query);
      respond = () => route.fulfill({ json: pageOf(query === 'story' ? [summary] : [], url) });
    });
    await page.goto(base + '/search?lang=en');
    const main = page.locator('#public-content');
    const input = main.getByRole('textbox', { name: 'Search titles or content', exact: true });
    const status = main.getByRole('status');
    await expect(status).toBeEmpty();
    await expect(status).toHaveAttribute('aria-atomic', 'true');
    const initial = await status.elementHandle();
    for (const [keyword, count] of [['story', 1], ['missing', 0]]) {
      respond = null;
      await input.click();
      await input.fill(keyword);
      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
      await expect(status).toHaveText('Searching…');
      await respond();
      await expect(status).toHaveText('“' + keyword + '” found ' + count + ' articles; title matches come first.');
      await expect(input).toBeFocused();
      assert.equal(await initial.evaluate(node => node.isConnected && node ===
        document.querySelector('#public-content [role=status]')), true);
    }
    assert.deepEqual(queries, ['story', 'missing']);
  } finally { await page.close(); }
}

async function filterRetryFocus(browser) {
  const categories = [
    { id: 1, sort_name: 'Coast', sort_description: null, priority: 1, article_count: 2 },
    { id: 2, sort_name: 'Archive', sort_description: null, priority: 2, article_count: 1 },
  ];
  const labels = [{ id: 7, sort_id: 1, label_name: 'Weekend', label_description: null, article_count: 2 }];
  for (const kind of ['categories', 'tags']) {
    const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
    try {
      await mockApi(page, { authenticated: false });
      let reads = 0;
      let respond;
      const read = (resource, rows) => route => {
        if (resource !== kind) return route.fulfill({ json: rows });
        if (++reads === 1) return unavailable(route);
        respond = fail => fail ? unavailable(route) : route.fulfill({ json: rows });
      };
      const categoryFailure = kind === 'categories';
      await page.route('**/api/v1/categories', read('categories', categories));
      await page.route('**/api/v1/labels?*', read('tags', categoryFailure ? [] : labels));
      const labelFilter = categoryFailure ? '' : '&label_id=7';
      await page.goto(`${base}/sort?lang=en&sort_id=1${labelFilter}`);
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      const waiting = page.locator('.original-category-panel');
      const selected = page.getByRole('button', { name: categoryFailure ? 'Coast 2' : 'Weekend 2', exact: true });
      await expect(retry).toBeVisible();
      await page.getByRole('button', { name: categoryFailure ? 'Recommended' : 'Archive 1', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(retry).toBeFocused();

      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
      await expect(retry).toHaveCount(0);
      await expect(waiting).toBeFocused();
      await expect(waiting).toHaveAccessibleName('Article categories');
      await expect(waiting).toHaveCSS('outline-style', 'solid');
      await expect(waiting).toBeInViewport();
      await respond(true);
      respond = null;
      await expect(retry).toBeFocused();
      await expect(retry).toBeInViewport();

      await page.keyboard.press('Enter');
      await expect.poll(() => Boolean(respond)).toBe(true);
      await expect(waiting).toBeFocused();
      await respond(false);
      await expect(selected).toBeFocused();
      await expect(selected).toHaveAttribute('aria-pressed', 'true');
      await expect(selected).toBeInViewport();
      await expect(retry).toHaveCount(0);
      assert.equal(reads, 3);
    } finally { await page.close(); }
  }
}

async function staleCategoryFilters(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 } });
  const index = `${base}/sort?lang=en`;
  const category = { id: 1, sort_name: 'Coast', sort_description: null, priority: 0, article_count: 1 };
  const label = { id: 7, sort_id: 1, label_name: 'Weekend', label_description: null, article_count: 0 };
  const reads = [];
  let holdLabels = false;
  let releaseLabels;
  try {
    await mockApi(page, { authenticated: false });
    await page.route('**/api/v1/categories', route => route.fulfill({ json: [category] }));
    await page.route('**/api/v1/labels?*', route => {
      const sort = new URL(route.request().url()).searchParams.get('sort_id');
      const send = () => route.fulfill({ json: sort === '1' ? [label] : [] });
      if (!holdLabels) return send();
      holdLabels = false;
      releaseLabels = send;
    });
    await page.route('**/api/v1/articles?*', route => {
      const url = new URL(route.request().url());
      const { searchParams } = url;
      const sort = searchParams.get('sort_id'), tag = searchParams.get('label_id');
      const items = sort === '99' || tag ? [] : [{ ...summary, article_title: 'Available story' }];
      const data = pageOf(items, url);
      reads.push([sort, tag, data.page]);
      return route.fulfill({ json: data });
    });

    const previous = `${base}/message?lang=en`;
    await page.goto(previous);
    const historyLength = await page.evaluate(() => history.length);
    await page.goto(`${index}&sort_id=99&label_id=7#public-content`);
    await expect(page).toHaveURL(`${index}#public-content`);
    const articleCard = page.locator('.original-list-card');
    await expect(articleCard).toContainText('Available story');
    await expect(page.getByRole('button', { name: 'All 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
    assert.equal(await page.evaluate(() => history.length), historyLength + 1);
    await page.goBack();
    await expect(page).toHaveURL(previous);
    await page.goForward();
    await expect(page).toHaveURL(`${index}#public-content`);
    await expect(articleCard).toContainText('Available story');

    holdLabels = true;
    const firstRead = reads.length;
    const stale = `${index}&sort_id=1&label_id=99&page=3#public-content`;
    const staleResponse = page.waitForResponse(response => {
      const { pathname, searchParams } = new URL(response.url());
      return pathname === '/api/v1/articles' && searchParams.get('page') === '3';
    });
    await page.goto(stale);
    await (await staleResponse).finished();
    await expect.poll(() => Boolean(releaseLabels)).toBe(true);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page).toHaveURL(stale);
    await expect(page.getByText('No articles yet', { exact: true })).toHaveCount(0);
    await releaseLabels();
    await expect(page).toHaveURL(`${index}&sort_id=1#public-content`);
    await expect(articleCard).toContainText('Available story');
    await expect(page.getByRole('button', { name: 'All tags 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
    assert.deepEqual(reads.slice(firstRead), [['1', '99', 3], ['1', null, 1]]);

    const validEmpty = `${index}&sort_id=1&label_id=7`;
    const empty = page.getByText('No articles yet', { exact: true });
    await page.goto(validEmpty);
    await expect(empty).toBeVisible();
    await expect(page).toHaveURL(validEmpty);
    await expect(page.getByRole('button', { name: 'Weekend 0', exact: true })).toHaveAttribute('aria-pressed', 'true');

    const failed = `${index}&sort_id=1&label_id=99`;
    await page.route('**/api/v1/labels?*', unavailable, { times: 1 });
    await page.goto(failed);
    await expect(page.getByRole('alert')).toContainText('Unable to load tags');
    await expect(page).toHaveURL(failed);
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page).toHaveURL(`${index}&sort_id=1`);
    await expect(articleCard).toContainText('Available story');
  } finally { await page.close(); }
}


async function searchBackRestoresOpenedResult(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 } });
  const rows = Array.from({ length: 25 }, (_, index) => ({
    ...summary, id: index + 1, article_title: 'Coastal chart ' + (index + 1),
  }));
  const opened = rows[19], next = rows[20];
  let hold = false, release;
  await mockApi(page, { authenticated: false });
  await page.route(url => url.pathname === '/search', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'cache-control': 'no-store, max-age=0' } });
  });
  await page.route('**/api/v1/articles?*', route => {
    const send = () => route.fulfill({ json: pageOf(rows, new URL(route.request().url())) });
    if (hold) { hold = false; release = send; return; }
    return send();
  });
  await page.route('**/api/v1/articles/20', route => route.fulfill({
    json: { ...article, id: opened.id, article_title: opened.article_title },
  }));
  const url = base + '/search?lang=en&q=coastal+chart&page=2';
  const input = page.getByRole('textbox', { name: 'Search titles or content', exact: true });
  const item = page.getByRole('link', { name: opened.article_title, exact: true });
  const heading = page.getByRole('heading', { name: opened.article_title, level: 1, exact: true });
  try {
    await page.goto(url);
    await expect(item).toBeVisible();
    await expect(item).not.toBeFocused();
    await page.evaluate(() => history.replaceState({ fixtureOwner: 'preserved' }, ''));
    await item.press('Enter');
    await expect(heading).toBeVisible();
    await page.goBack({ waitUntil: 'commit' });
    await expect(page).toHaveURL(url);
    await expect(input).toHaveValue('coastal chart');
    await expect(item).toBeFocused();
    await expect(item).toBeInViewport({ ratio: 0.99 });
    assert.equal(await page.evaluate(() => history.state.fixtureOwner), 'preserved');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: next.article_title, exact: true })).toBeFocused();

    await page.goForward({ waitUntil: 'commit' });
    await expect(heading).toBeVisible();
    hold = true;
    await page.goBack({ waitUntil: 'commit' });
    await expect.poll(() => Boolean(release)).toBe(true);
    await input.focus();
    await release();
    await expect(item).toBeVisible();
    await expect(input).toBeFocused();
  } finally { await page.close(); }
}

async function articleListReturn(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 } });
  const articles = Array.from({ length: 21 }, (_, index) => ({
    ...summary, id: index + 1, article_title: 'Coast story ' + (index + 1), sort_id: 1, label_id: 7,
  }));
  const last = articles.at(-1);
  const articleUrl = base + '/article/' + last.id + '?lang=en';
  const card = page.getByRole('link').filter({ has: page.getByText(last.article_title, { exact: true }) });
  const back = page.locator('.reading-article').getByRole('link', { name: '← Back to articles', exact: true });
  try {
    await mockApi(page, { authenticated: false });
    await page.route('**/api/v1/categories', route => route.fulfill({ json: [
      { id: 1, sort_name: 'Coast', sort_description: null, priority: 0, article_count: articles.length },
    ] }));
    await page.route('**/api/v1/labels?sort_id=1', route => route.fulfill({ json: [
      { id: 7, sort_id: 1, label_name: 'Weekend', label_description: null, article_count: articles.length },
    ] }));
    await page.route('**/api/v1/articles?*', route => route.fulfill({ json: pageOf(articles, new URL(route.request().url())) }));
    await page.route('**/api/v1/articles/' + last.id, route => route.fulfill({ json: {
      ...article, ...last,
    } }));
    for (const path of [
      '/search?lang=en&q=Coast+story&page=2',
      '/sort?lang=en&sort_id=1&label_id=7&page=2',
      '/menory?lang=en&page=2',
    ]) {
      await page.goto(base + path);
      await card.click();
      await expect(page).toHaveURL(articleUrl);
      await expect(back).toHaveAttribute('href', path);
      await page.goBack();
      await expect(page).toHaveURL(base + path);
      await expect(card).toBeVisible();
      await page.goForward();
      await expect(page).toHaveURL(articleUrl);
      await back.click();
      await expect(page).toHaveURL(base + path);
      await expect(card).toBeVisible();
    }
    await page.goto(articleUrl);
    await expect(back).toHaveAttribute('href', '/sort?lang=en');
  } finally { await page.close(); }
}

async function homeAnnouncementLayout(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 720 }, reducedMotion: 'reduce' });
  const normal = 'New field recordings.';
  const long = 'Listen at https://docs.example.org/s/7c67f0fb9a2c4480b706b38ede0984f5a48fe9c910808bfd4baba2e6319a68c99d30a810';
  const state = { authenticated: false, site: { ...site, notices: normal } };
  await mockApi(page, state);
  try {
    for (const notice of [normal, long]) {
      state.site.notices = notice;
      await page.goto(`${base}/?lang=en`);
      const card = page.locator('.announcement');
      await expect(card.locator('p')).toHaveText(notice);
      await page.evaluate(() => document.fonts.ready);
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 720 });
        await expect.poll(() => card.evaluate((node, singleLine) => {
          const cardBounds = node.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(node.querySelector('p'));
          const lines = [...range.getClientRects()];
          return document.documentElement.scrollWidth === innerWidth &&
            (!singleLine || lines.length === 1) && lines.every(line =>
              line.left >= cardBounds.left && line.right <= cardBounds.right && line.bottom <= cardBounds.bottom);
        }, notice === normal)).toBe(true);
      }
    }
  } finally { await page.close(); }
}

async function renderedLanguage(browser) {
  const context = await browser.newContext({ locale: 'en', viewport: { width: 1280, height: 900 } });
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await context.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
  // Context routes cover the new tab's first API requests as well as its opener.
  await mockApi({ route: context.route.bind(context) }, { authenticated: false });
  try {
    const page = await context.newPage();
    await page.goto(`${base}/?lang=zh-CN`);
    const articles = page.locator('.public-header nav > a').filter({ hasText: '记录' });
    await expect(articles).toHaveAttribute('href', '/sort?lang=zh-CN');
    await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '首页', exact: true })).toHaveAttribute('href', '/?lang=zh-CN');
    await expect(page.locator('.home-content .article-card').first()).toHaveAttribute('href', '/article/1?lang=zh-CN');
    assert.ok((await page.locator('.public-header nav > a').evaluateAll(nodes => nodes.map(node => new URL(node.href).searchParams.get('lang')))).every(locale => locale === 'zh-CN'));
    for (const modifiers of [['ControlOrMeta'], []]) {
      if (!modifiers.length) await articles.evaluate(node => { node.target = '_blank'; });
      const [opened] = await Promise.all([context.waitForEvent('page'), articles.click({ modifiers })]);
      await opened.bringToFront();
      await opened.waitForURL(`${base}/sort?lang=zh-CN`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await expect(opened.locator('html')).toHaveAttribute('lang', 'zh-CN');
      await expect(opened.getByRole('heading', { name: '文章分类', exact: true })).toBeVisible();
      await expect(page).toHaveURL(`${base}/?lang=zh-CN`);
      await opened.close();
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function correctedPage(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 900 } });
  const errors = [], reads = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: false });
  const excerptPrefix = `${'文'.repeat(139)}𠮷`;
  const articles = Array.from({ length: 13 }, (_, index) => ({
    ...summary, id: index + 1, article_title: `Recovery article ${index + 1}`,
    excerpt: index === 12 ? `${excerptPrefix}終` : summary.excerpt,
  }));
  const literalQuery = 'blog+(news)';
  const highlighted = {
    ...summary, article_title: 'İstanbul Blog+(News)',
    search_snippet: 'İlk: BLOG+(NEWS), also Blog+(News).',
  };
  const longTitle = 'W'.repeat(120);
  const longQuery = 'Q'.repeat(200);
  const longCategory = 'C'.repeat(64);
  const longArticles = [1, 2].map(id => ({
    ...summary, id, sort_id: 2, sort_name: longCategory, article_title: longTitle,
    article_cover: id === 2 ? fixtureImage : null, excerpt: 'E'.repeat(78), search_snippet: 'Q'.repeat(78),
  }));
  await page.route('**/api/v1/categories', route => route.fulfill({
    json: [{ id: 2, sort_name: longCategory, sort_description: null, priority: 0, article_count: 2 }],
  }));
  await page.route('**/api/v1/articles?*', route => {
    const url = new URL(route.request().url());
    reads.push(Number(url.searchParams.get('page')));
    const search = url.searchParams.get('search');
    const matches = search === 'missing' ? [] : search === literalQuery ? [highlighted]
      : search === longQuery || url.searchParams.get('sort_id') === '2' ? longArticles : articles;
    return route.fulfill({ json: pageOf(matches, url) });
  });
  try {
    await page.goto(`${base}/message?lang=en`);
    await expect(page.getByRole('heading', { name: 'Message wall', exact: true })).toBeVisible();
    const length = await page.evaluate(() => history.length);
    await page.goto(`${base}/sort?lang=en&page=100000`);
    await expect(page).toHaveURL(`${base}/sort?lang=en&page=2`);
    await expect(page.locator('.original-list-card')).toHaveCount(1);
    await expect(page.locator('.original-list-card')).toContainText('Recovery article 13');
    await expect(page.locator('.original-list-excerpt')).toHaveText(`${excerptPrefix}…`);
    assert.equal(await page.evaluate(() => history.length), length + 1, 'Correction replaces the bad entry');
    assert.deepEqual(reads, [100000, 2]);
    await page.goBack();
    await expect(page).toHaveURL(`${base}/message?lang=en`);
    await page.goForward();
    await expect(page).toHaveURL(`${base}/sort?lang=en&page=2`);
    await expect(page.locator('.original-list-card')).toContainText('Recovery article 13');
    assert.equal(reads.filter(number => number === 100000).length, 1, 'History never returns to the invalid page');

    await page.goto(`${base}/search?lang=en&q=missing&page=99`);
    await expect(page).toHaveURL(`${base}/search?lang=en&q=missing`);
    await expect(page.getByRole('heading', { name: 'No matching articles', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Previous page', exact: true })).toBeDisabled();

    await page.getByRole('textbox', { name: 'Search titles or content', exact: true }).fill(literalQuery);
    await page.getByRole('button', { name: 'Search', exact: true }).press('Enter');
    const card = page.locator('.original-list-card');
    await expect(card.locator('h3')).toHaveText(highlighted.article_title);
    await expect(card.locator('h3 mark')).toHaveText('Blog+(News)');
    await expect(card.locator('.search-snippet')).toHaveText(highlighted.search_snippet);
    await expect(card.locator('.search-snippet mark')).toHaveText(['BLOG+(NEWS)', 'Blog+(News)']);

    for (const path of ['/sort?lang=en&sort_id=2', `/search?lang=en&q=${longQuery}`]) {
      await page.setViewportSize({ width: 320, height: 720 });
      await page.goto(`${base}${path}`);
      await expect(card).toHaveCount(2);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      for (const entry of await card.all()) {
        await expect(entry).toHaveCSS('clip-path', /^path\(/);
        await expect(entry.locator('h3')).toHaveText(longTitle);
        await expect.poll(() => entry.evaluate(node => {
          const bounds = node.getBoundingClientRect();
          return [...node.querySelectorAll('h3, .original-list-tags span')].every(text => {
            const range = document.createRange();
            range.selectNodeContents(text);
            const lines = range.getBoundingClientRect();
            return lines.left >= bounds.left && lines.right <= bounds.right && lines.bottom <= bounds.bottom;
          });
        })).toBe(true);
      }

      const fallback = card.first().locator('.original-list-cover > span');
      const imageCover = card.nth(1).locator('.original-list-cover');
      const image = imageCover.locator('img');
      await expect(fallback).toHaveText('Let the spring breeze guide you');
      await expect(image).toHaveAttribute('src', `${base}${fixtureImage}`);
      await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
      await expect(page.locator('html')).toHaveCSS('font-size', '32px');
      await expect.poll(() => fallback.evaluate(node => {
        const cover = node.parentElement.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        return text.left >= cover.left - 1 && text.right <= cover.right + 1
          && text.top >= cover.top - 1 && text.bottom <= cover.bottom + 1;
      })).toBe(true);
      await expect.poll(() => imageCover.evaluate(node => {
        const { width, height } = node.getBoundingClientRect();
        return Math.abs(width / height - 16 / 10);
      }), { message: 'The stacked photo cover keeps its 16:10 ratio' }).toBeLessThan(.01);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

      await page.setViewportSize({ width: 640, height: 720 });
      await page.mouse.move(0, 0);
      await expect(image).toHaveCSS('object-fit', 'cover');
      await expect(image).toHaveCSS('object-position', '50% 50%');
      await expect.poll(() => card.evaluateAll(nodes => nodes.every(node => {
        const bounds = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        const cover = node.querySelector('.original-list-cover');
        const frame = cover.getBoundingClientRect();
        const body = node.querySelector('.original-list-body').getBoundingClientRect();
        const imageBounds = cover.querySelector('img')?.getBoundingClientRect();
        const close = (a, b) => Math.abs(a - b) < 1;
        const top = bounds.top + parseFloat(style.borderTopWidth);
        const bottom = bounds.bottom - parseFloat(style.borderBottomWidth);
        return bottom - top > frame.width * 10 / 16 + 1 &&
          close(frame.left, bounds.left + parseFloat(style.borderLeftWidth)) &&
          close(frame.right, body.left) && close(frame.top, top) && close(frame.bottom, bottom) &&
          (!imageBounds || ['left', 'right', 'top', 'bottom'].every(edge => close(imageBounds[edge], frame[edge])));
      })), { message: 'The left cover fills the card even when long text makes it taller than 16:10' }).toBe(true);
      await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function correctedTimelinePages(browser) {
  const timelines = [
    {
      path: '/jotting', api: '/api/v1/notes/page', item: '.wall-card', pager: 'Entry pages',
      empty: 'No entries yet.', last: 'Journal entry 11',
      rows: Array.from({ length: 11 }, (_, index) => ({
        id: index + 1, user_id: 1, username: 'Writer', content: `Journal entry ${index + 1}`,
        image_path: null, create_time: '2026-10-08', is_public: 1, like_count: 0,
      })),
    },
    {
      path: '/menory', api: '/api/v1/articles', item: '.journey-item', pager: 'Travel pages',
      empty: 'More stories are on their way.', last: 'Travel entry 21',
      rows: Array.from({ length: 21 }, (_, index) => ({
        ...summary, id: index + 1, article_title: `Travel entry ${index + 1}`,
      })),
    },
  ];
  for (const { path, api, item, pager, empty, last, rows } of timelines) {
    const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 } });
    try {
      await mockApi(page, { authenticated: false });
      let pendingLast, emptyTimeline = false;
      const reads = [];
      await page.route(`**${api}?*`, route => {
        const url = new URL(route.request().url());
        const data = pageOf(emptyTimeline ? [] : rows, url);
        reads.push(data.page);
        if (data.page === 2 && !pendingLast) {
          pendingLast = () => route.fulfill({ json: data });
          return;
        }
        return route.fulfill({ json: data });
      });
      const previous = `${base}/message?lang=en`;
      const timeline = `${base}${path}?lang=en`;
      const stale = `${timeline}&page=99#public-content`;
      const corrected = `${timeline}&page=2#public-content`;
      await page.goto(previous);
      const length = await page.evaluate(() => history.length);
      await page.goto(stale);
      await expect(page).toHaveURL(corrected);
      await expect.poll(() => Boolean(pendingLast)).toBe(true);
      await expect(page.getByText(empty, { exact: true })).toHaveCount(0);
      await pendingLast();
      const entry = page.locator(item);
      await expect(entry).toHaveCount(1);
      await expect(entry).toContainText(last);
      assert.deepEqual(reads, [99, 2]);
      assert.equal(await page.evaluate(() => history.length), length + 1, 'The corrected URL replaces the stale entry');
      await page.goBack();
      await expect(page).toHaveURL(previous);
      await page.goForward();
      await expect(page).toHaveURL(corrected);
      await expect(entry).toContainText(last);
      assert.equal(reads.filter(number => number === 99).length, 1);

      emptyTimeline = true;
      await page.goto(stale);
      await expect(page).toHaveURL(`${timeline}#public-content`);
      await expect(page.getByText(empty, { exact: true })).toBeVisible();
      await expect(page.getByRole('navigation', { name: pager })).toBeHidden();
    } finally { await page.close(); }
  }
}

async function journalMetadata(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 720 }, reducedMotion: 'reduce' });
  const author = 'InternationalArchiveOfFieldRecordingsAndSoundDesign';
  await mockApi(page, { authenticated: false });
  const note = {
    id: 1, user_id: 1, username: author, content: 'A public journal entry.', image_path: fixtureImage,
    is_public: 1, create_time: '2026-10-08T21:03:07Z', like_count: 0,
  };
  const entries = [note, { ...note, id: 2, image_path: 'data:image/png,unsupported' }];
  await page.route('**/api/v1/notes/page?*', route =>
    route.fulfill({ json: pageOf(entries, new URL(route.request().url())) }));
  try {
    await page.goto(`${base}/jotting?lang=en`);
    const cards = page.locator('.wall-reading-layout .wall-card');
    const card = cards.first();
    await expect(card.locator('small')).toHaveText(`${author} · 2026-10-08 21:03:07 UTC`);
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => card.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(node.querySelector('small'));
      const text = range.getBoundingClientRect();
      return text.left >= bounds.left && text.right <= bounds.right && text.bottom <= bounds.bottom &&
        document.documentElement.scrollWidth === innerWidth;
    })).toBe(true);
    const image = cards.getByRole('button', { name: 'Enlarge image', exact: true });
    await expect(image).toHaveCount(1);
    await expect(image.locator('img')).toHaveAccessibleName('Post image');
    await image.press('Enter');
    const preview = page.getByRole('dialog', { name: 'View image', exact: true });
    await expect(preview.getByRole('img')).toHaveAttribute('src', `${base}${fixtureImage}`);
    await expect(preview.getByRole('img')).toHaveAccessibleName('Post image');
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(image).toBeFocused();
  } finally { await page.close(); }
}

async function journeyMetadata(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 720 }, reducedMotion: 'reduce' });
  await mockApi(page, { authenticated: false });
  try {
    await page.goto(`${base}/menory?lang=en`);
    const item = page.locator('.journey-item').first();
    await expect(item.locator('time')).toHaveText('2026-10-08 00:00:00 UTC');
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 1001]) {
      await page.setViewportSize({ width, height: 720 });
      await expect.poll(() => item.evaluate(node => {
        const card = node.getBoundingClientRect();
        const photo = node.querySelector('.journey-picture').getBoundingClientRect();
        const photoFits = photo.left >= card.left && photo.right <= card.right;
        return photoFits && [...node.querySelectorAll('small > *')].every(part => {
          const range = document.createRange();
          range.selectNodeContents(part);
          const text = range.getBoundingClientRect();
          return text.left >= card.left && text.right <= card.right && text.bottom <= card.bottom;
        });
      })).toBe(true);
    }
  } finally { await page.close(); }
}

async function modalFocus(page, dialog, first, last) {
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate(node => node.matches(':modal'))).toBe(true);
  await expect.poll(() => dialog.evaluate(node => {
    const { left, right } = node.getBoundingClientRect();
    return left >= 0 && right <= innerWidth;
  })).toBe(true);
  await expect(first).toHaveCSS('border-top-left-radius', rounded);
  await expect(first).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Tab');
  assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true);
  await page.keyboard.press('Shift+Tab');
  await expect(first).toBeFocused();
}

async function enlargedModalLayout(page, dialog, close) {
  const viewport = page.viewportSize();
  const root = page.locator('html');
  const fitsCloseButton = () => close.evaluate(button => {
    const box = button.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(button);
    const symbol = range.getBoundingClientRect();
    const hit = document.elementFromPoint(symbol.x + symbol.width / 2, symbol.y + symbol.height / 2);
    return symbol.left >= box.left && symbol.right <= box.right &&
      symbol.top >= box.top && symbol.bottom <= box.bottom && button.contains(hit);
  });
  try {
    await page.setViewportSize({ width: 320, height: 280 });
    await root.evaluate(node => node.style.setProperty('font-size', '32px', 'important'));
    await expect(root).toHaveCSS('font-size', '32px');
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(fitsCloseButton).toBe(true);
    const bottom = await dialog.evaluate(node => {
      node.scrollTop = node.scrollHeight;
      return node.scrollTop;
    });
    assert.ok(bottom > 0, 'The enlarged dialog has enough content to scroll');
    await expect(close).toBeInViewport({ ratio: 1 });
    await expect.poll(fitsCloseButton).toBe(true);

    await expect(root).toHaveCSS('overflow-y', 'hidden');
    const backgroundY = await page.evaluate(() => window.scrollY);
    const bounds = await dialog.boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.wheel(0, 480);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => window.scrollY), backgroundY, 'Scrolling at the dialog end leaves the page in place');
  } finally {
    await root.evaluate(node => node.style.removeProperty('font-size'));
    await page.setViewportSize(viewport);
  }
}

async function publicModals(browser) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: false });
  await page.route('**/article/relative-image.png', route =>
    route.fulfill({ contentType: 'image/png', body: fixtureImageBytes }));
  await page.route('**/api/v1/articles/1', route => route.fulfill({ json: {
    ...article,
    article_content: [
      article.article_content,
      '![Modal illustration](/__test-media/image.png)',
      '![Relative tide chart](./relative-image.png)',
      `![Embedded spot](data:image/png;base64,${fixtureImageBytes.toString('base64')})`,
      '[![Linked illustration](/__test-media/image.png)](/sort)',
    ].join('\n\n'),
  } }));
  try {
    await page.goto(`${base}/article/1?lang=en`);
    const opener = page.getByRole('button', { name: 'Copyright notice', exact: true });
    await opener.focus();
    await opener.click();
    const copyright = page.getByRole('dialog', { name: 'Copyright notice', exact: true });
    const closeCopyright = copyright.getByRole('button', { name: 'Close copyright notice', exact: true });
    await modalFocus(page, copyright, closeCopyright,
      copyright.getByRole('link', { name: 'View license', exact: true }));
    await enlargedModalLayout(page, copyright, closeCopyright);
    await page.mouse.click(4, 4);
    await expect(copyright).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.locator('html')).not.toHaveCSS('overflow-y', 'hidden');
    await expect(page.locator('html')).toHaveCSS('scrollbar-gutter', 'auto');

    const illustration = page.getByRole('button', { name: 'View image: Modal illustration', exact: true });
    await illustration.focus();
    await illustration.press('Enter');
    const lightbox = page.getByRole('dialog', { name: 'View image', exact: true });
    const closeImage = lightbox.getByRole('button', { name: 'Close image', exact: true });
    await modalFocus(page, lightbox, closeImage, closeImage);
    await expect(lightbox.getByRole('img', { name: 'Modal illustration', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(lightbox).toHaveCount(0);
    await expect(illustration).toBeFocused();
    await illustration.press('Enter');
    await expect(lightbox).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(lightbox).toHaveCount(0);
    await expect(illustration).toBeFocused();

    const relativeIllustration = page.getByRole('button', { name: 'View image: Relative tide chart', exact: true });
    await relativeIllustration.scrollIntoViewIfNeeded();
    await expect.poll(() => relativeIllustration.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await relativeIllustration.press('Space');
    const enlarged = lightbox.getByRole('img', { name: 'Relative tide chart', exact: true });
    await expect(enlarged).toHaveAttribute('src', `${base}/article/relative-image.png`);
    await expect(closeImage).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(lightbox).toHaveCount(0);
    await expect(relativeIllustration).toBeFocused();

    const embedded = page.getByRole('img', { name: 'Embedded spot', exact: true });
    await expect(embedded).toBeVisible();
    await expect(embedded).not.toHaveAttribute('tabindex');
    const linkedIllustration = page.getByRole('link', { name: 'Linked illustration', exact: true });
    await page.keyboard.press('Tab');
    await expect(linkedIllustration).toBeFocused();
    const linkedImage = linkedIllustration.locator('img');
    await expect(linkedImage).not.toHaveAttribute('tabindex');
    await linkedImage.click();
    await expect(page).toHaveURL(`${base}/sort?lang=en`);
    await expect(lightbox).toHaveCount(0);

    const recipient = 'InternationalCorrespondenceConference'.repeat(3).slice(0, 100);
    const sender = 'IntercontinentalAuthor';
    const content = Array.from({ length: 18 }, (_, index) => (
      `${index + 1}. Keep this letter and read it from the beginning before the closing signature.`
    )).join('\n\n');
    await page.route('**/api/v1/letter', route => route.fulfill({ json: { recipient, sender, content } }));
    await page.goto(`${base}/letter?lang=en`);
    const envelope = page.getByRole('button', { name: 'Open letter', exact: true });
    const closeLetter = page.getByRole('button', { name: 'Close letter', exact: true });
    const front = page.locator('.letter-envelope-front');
    const paper = page.locator('.letter-paper');
    const paperHeading = paper.getByRole('heading');
    const paperContent = paper.locator('.letter-content');
    const letterFits = surface => surface.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth &&
        [...node.querySelectorAll(':scope > :is(span, h2, p, strong, button)')].every(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const text = range.getBoundingClientRect();
          return text.left >= box.left && text.right <= box.right &&
            text.top >= box.top && text.bottom <= box.bottom;
        });
    });
    await expectCurvedBorderedSurface(front);
    await page.evaluate(() => document.fonts.ready);
    await expect(front.locator('span')).toHaveText(`To ${recipient}`);
    await expect.poll(() => letterFits(front)).toBe(true);
    const closedHeight = await front.evaluate(node => node.offsetHeight);
    assert.ok(closedHeight < 640, 'A long letter does not stretch the closed envelope');
    await envelope.press('Enter');
    await expect(paperHeading).toBeFocused();
    await expect(paperHeading).toBeInViewport({ ratio: 1 });
    await expect(paper).toHaveCSS('clip-path', curvedSurface);
    await expect(paperHeading).toHaveText(`To ${recipient}`);
    await expect(paperContent).toHaveText(content);
    await expect(paperContent).toBeInViewport();
    await expect(paper.locator('strong')).toHaveText(sender);
    await expect.poll(() => letterFits(paper)).toBe(true);
    assert.ok(await paper.evaluate(node => node.offsetHeight) > closedHeight * 2, 'The open letter expands to fit its text');
    await page.keyboard.press('Tab');
    await expect(closeLetter).toBeFocused();
    await expect(closeLetter).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(closeLetter).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(closeLetter).toBeFocused();
    await expect(closeLetter).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    await expect(envelope).toBeFocused();
    await expect(envelope).toBeInViewport({ ratio: 1 });

    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    await envelope.scrollIntoViewIfNeeded();
    await expect(envelope).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    await expect(paperHeading).toBeFocused();
    await expect.poll(() => paperHeading.evaluate(node => node.offsetHeight)).toBeGreaterThan(640);
    await expect.poll(() => paperHeading.evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const line = range.getClientRects()[0];
      const headerBottom = document.querySelector('.public-header').getBoundingClientRect().bottom;
      return line.top >= Math.max(0, headerBottom) && line.bottom <= innerHeight;
    })).toBe(true);
    await page.keyboard.press('Tab');
    await expect(closeLetter).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(envelope).toBeFocused();
    await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));

    let pendingSite;
    await page.route('**/api/v1/site', route => { pendingSite = route; });
    await page.goto(`${base}/?lang=en`);
    const search = page.locator('#home-search');
    await expect(search).toBeVisible();
    await search.focus();
    await expect(search).toHaveCSS('outline-style', 'solid');
    await expect.poll(() => Boolean(pendingSite)).toBe(true);
    // Release the site read after focusing a connected opener, before the
    // recommendation's owned two-second timer can create its native modal.
    const pushTitle = 'InternationalIndependentPublicationsAndCommunityRecommendations'.repeat(2);
    await pendingSite.fulfill({ json: { ...site, notices: JSON.stringify([
      'New recordings are ready.', 'Read the spring archive.',
      `推送标题：${pushTitle}`, '推送封面：/__test-media/image.png',
      '推送链接：https://example.test/recommendation',
    ]) } });
    const recommendation = page.getByRole('dialog', { name: 'Daily recommendation', exact: true });
    const closeRecommendation = recommendation.getByRole('button', { name: 'Close daily recommendation', exact: true });
    const visit = recommendation.getByRole('link', { name: 'Visit now →', exact: true });
    await modalFocus(page, recommendation, closeRecommendation, visit);
    await expect(page.locator('.announcement p')).toHaveText('New recordings are ready. · Read the spring archive.');
    await expect(visit).toHaveAttribute('href', 'https://example.test/recommendation');
    await expect(recommendation.getByRole('img')).toHaveAttribute('src', `${base}${fixtureImage}`);
    await expect(recommendation.getByRole('heading', { level: 3 })).toHaveText(pushTitle);
    await expect.poll(() => recommendation.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    await enlargedModalLayout(page, recommendation, closeRecommendation);

    await page.setViewportSize({ width: 568, height: 320 });
    await page.keyboard.press('Shift+Tab');
    await expect(visit).toBeFocused();
    await expect(visit).toBeInViewport({ ratio: 1 });
    await expect.poll(() => recommendation.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await expect(closeRecommendation).toBeInViewport({ ratio: 1 });
    await expect.poll(() => closeRecommendation.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    const padding = await recommendation.evaluate(node => {
      const { left, top, height } = node.getBoundingClientRect();
      const x = left + 12, y = top + height / 2;
      return { x, y, insideDialog: document.elementFromPoint(x, y) === node };
    });
    assert.ok(padding.insideDialog);
    await page.mouse.click(padding.x, padding.y);
    await expect(recommendation).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(recommendation).toHaveCount(0);
    await expect(search).toBeFocused();
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}


try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      await homeCoverLayout(browser);
      await articleRecovery(browser);
      await invalidArticleRoute(browser);
      await articleUpdatesRetry(browser);
      await readingDetailsLayout(browser);
      await readingLayout(browser);
      await readingProgressAfterLateImage(browser);
      await commentReplyRecovery(browser);
      await guestbookMessageRecovery(browser);
      await commentCharacterLimit(browser);
      await guestbookReducedMotion(browser);
      await photoRecovery(browser);
      await initialPhotoCollection(browser);
      await photoCategoryRetryFocus(browser);
      await loveTabLayout(browser);
      await lovePhotoRecovery(browser);
      await photoContinuationFocus(browser);
      await loveNotesRecovery(browser);
      await loveTimerLayout(browser);
      await toolboxGroups(browser);
      await toolboxPager(browser);
      await browsePageFallback(browser);
      await browsePagerRecovery(browser);
      await searchStatus(browser);
      await filterRetryFocus(browser);
      await staleCategoryFilters(browser);
      await articleListReturn(browser);
      await searchBackRestoresOpenedResult(browser);
      await homeAnnouncementLayout(browser);
      await renderedLanguage(browser);
      await correctedPage(browser);
      await correctedTimelinePages(browser);
      await journalMetadata(browser);
      await journeyMetadata(browser);
      await publicModals(browser);
      console.log(`${engine.name()}: article recovery and reading layout, comment recovery, photo pagination/retry, Toolbox grouping, rendered locale/new tabs, corrected page history and native public modal focus passed`);
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
