import assert from 'node:assert/strict';
import { expect } from '../dependencies.mjs';
import { article, fixtureImage, mockApi, pageOf, site, summary } from '../browser-fixtures.mjs';
import { unavailable } from './support.mjs';

async function toolboxGroups(browser, base) {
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

async function toolboxPager(browser, base) {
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

async function browsePageFallback(browser, base) {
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

async function browsePagerRecovery(browser, base) {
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

async function searchStatus(browser, base) {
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

async function filterRetryFocus(browser, base) {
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

async function staleCategoryFilters(browser, base) {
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

async function searchBackRestoresOpenedResult(browser, base) {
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

async function articleListReturn(browser, base) {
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

async function rejectsMismatchedPage(browser, base) {
  const page = await browser.newPage({ locale: 'en' });
  try {
    await mockApi(page, { authenticated: false });
    let attempt = 0;
    await page.route('**/api/v1/articles?*', route => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('page') !== '2') return route.fallback();
      const items = Array.from({ length: 13 }, (_, index) => ({
        ...summary, id: index + 1, article_title: `Article ${index + 1}`,
      }));
      const result = pageOf(items, url);
      attempt++;
      if (attempt === 1) return route.fulfill({ json: { ...result, page: 1 } });
      if (attempt === 2) return route.fulfill({ json: { ...result, size: 20 } });
      return route.fulfill({ json: result });
    });
    await page.goto(base + '/sort?lang=en&page=2');
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    const article = page.getByRole('link', { name: 'Article 13', exact: true });
    await expect(retry).toBeVisible();
    await expect(article).toHaveCount(0);
    await retry.click();
    await expect(retry).toBeVisible();
    await expect(article).toHaveCount(0);
    await retry.click();
    await expect(article).toBeVisible();
    await expect(page).toHaveURL(/page=2$/);
  } finally { await page.close(); }
}

export const browse = {
  'toolbox groups': toolboxGroups,
  'toolbox pager': toolboxPager,
  'browse page fallback': browsePageFallback,
  'browse pager recovery': browsePagerRecovery,
  'rejects mismatched page responses': rejectsMismatchedPage,
  'search status': searchStatus,
  'filter retry focus': filterRetryFocus,
  'stale category filters': staleCategoryFilters,
  'search back restores opened result': searchBackRestoresOpenedResult,
  'article list return': articleListReturn,
};
