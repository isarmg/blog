import assert from 'node:assert/strict';
import { expect } from '../dependencies.mjs';
import { article, fixtureImage, mockApi, pageOf, site, summary } from '../browser-fixtures.mjs';

async function homeAnnouncementLayout(browser, base) {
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

async function correctedPage(browser, base) {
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

async function correctedTimelinePages(browser, base) {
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

async function journalMetadata(browser, base) {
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

async function journeyMetadata(browser, base) {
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

export const navigation = {
  'home announcement layout': homeAnnouncementLayout,
  'corrected page': correctedPage,
  'corrected timeline pages': correctedTimelinePages,
  'journal metadata': journalMetadata,
  'journey metadata': journeyMetadata,
};
