import assert from 'node:assert/strict';
import { expect } from '../dependencies.mjs';
import { article, fixtureImage, mockApi, summary, waitForApplication } from '../browser-fixtures.mjs';
import { unavailable, absent, rounded, curvedSurface } from './support.mjs';

async function articleRecovery(browser, base) {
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

async function invalidArticleRoute(browser, base) {
  const page = await browser.newPage({ locale: 'en' });
  try {
    await mockApi(page, { authenticated: false });
    await page.goto(`${base}/article/not-an-id?lang=en`);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to home', exact: true })).toHaveAttribute('href', '/?lang=en');
  } finally { await page.close(); }
}

async function articleUpdatesRetry(browser, base) {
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

async function readingDetailsLayout(browser, base) {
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

async function readingLayout(browser, base) {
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

async function readingProgressAfterLateImage(browser, base) {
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

export const reading = {
  'article recovery': articleRecovery,
  'invalid article route': invalidArticleRoute,
  'article updates retry': articleUpdatesRetry,
  'reading details layout': readingDetailsLayout,
  'reading layout': readingLayout,
  'reading progress after late image': readingProgressAfterLateImage,
};
