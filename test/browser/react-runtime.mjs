import assert from 'node:assert/strict';
import { chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { article, fixtureImage, mockApi, pageOf, site, summary, waitForApplication } from './browser-fixtures.mjs';

const server = await preview();
const base = server.url.origin;

async function verifyStyleScope(page, active, inactive) {
  const sheets = await page.evaluate(() => Array.from(document.styleSheets, sheet => sheet.href));
  assert.ok(sheets.some(href => href?.includes(`/assets/${active}-`)));
  assert.ok(!sheets.some(href => href?.includes(`/assets/${inactive}-`)));
}

function assertG3TopRight(clip, right, extent) {
  const distances = [...clip.matchAll(/L([\d.]+) ([\d.]+)/g)]
    .map(([, x, y]) => [right - Number(x), Number(y)])
    .filter(([x, y]) => x >= 0 && x <= extent && y >= 0 && y <= extent)
    .map(([x, y]) => Math.max(x, y));
  const diagonal = Math.min(...distances) / extent;
  // The G3 profile crosses the diagonal near 19% of the corner box. A
  // quarter circle with the same extent would cut inward about 29%.
  assert.ok(diagonal >= .16 && diagonal <= .22, `Unexpected corner profile (${diagonal})`);
}

async function verifyArticleCardCorners(card) {
  await expect(card).toHaveCSS('clip-path', /^path\("M.+Z"\)$/i);
  const paint = await card.evaluate(element => {
    const contour = getComputedStyle(element);
    const { width, height } = element.getBoundingClientRect();
    const outline = element.querySelector('.article-card-outline > path');
    const coverClip = element.querySelector('.article-card-outline clipPath > path');
    return { mask: contour.maskImage, border: contour.borderImageSource,
      background: contour.backgroundColor, outline: outline.getAttribute('d'),
      coverClip: coverClip.getAttribute('d'), rule: getComputedStyle(outline).fillRule,
      width, height, clip: element.style.getPropertyValue('--article-card-clip') };
  });
  const [, start, rightJoin] = paint.clip.match(/^path\("M([\d.]+) 0L([\d.]+) 0/);
  const extent = Number(start);
  assert.ok(Math.abs(extent - Math.min(28, .22 * Math.min(paint.width, paint.height))) < .1);
  assert.ok(Math.abs(paint.width - Number(rightJoin) - extent) < .1);
  assertG3TopRight(paint.clip, paint.width, extent);
  assert.equal(paint.mask, 'none');
  assert.equal(paint.border, 'none');
  assert.notEqual(paint.background, 'rgba(0, 0, 0, 0)', 'The surface fills the card before clipping');
  assert.match(paint.outline, /^M-1 -1H[\d.]+V[\d.]+H-1ZM.+Z$/i,
    'The border SVG extends beyond the single clip with an inset contour');
  assert.ok(paint.outline.endsWith(paint.coverClip), 'The cover cannot paint outside the inner border');
  await expect(card.locator(':is(.article-card-cover, .original-list-cover)')).toHaveCSS('clip-path', /^url\(/i);
  assert.equal(paint.rule, 'evenodd');

  await card.scrollIntoViewIfNeeded();
  const hit = await card.evaluate(element => {
    const { right, top, bottom } = element.getBoundingClientRect();
    const contains = (x, y) => element.contains(document.elementFromPoint(x, y));
    return [contains(right - 2, top + 2), contains(right - 2, bottom - 2), contains(right - 15, (top + bottom) / 2)];
  });
  assert.deepEqual(hit, [false, false, true], 'The right corners and the card use the same clipping path');
  return extent;
}

async function verifyArticleCardPaint(browser, cover = null) {
  const page = await browser.newPage({
    locale: 'zh-CN', viewport: { width: 389, height: 800 }, deviceScaleFactor: 3, reducedMotion: 'reduce',
  });
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await mockApi(page, { authenticated: false });
    if (cover) {
      await page.route(`**${cover}`, route => route.fulfill({ contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#e4eef2"/></svg>' }));
      await page.route('**/api/v1/articles?*', route =>
        route.fulfill({ json: pageOf([{ ...summary, article_cover: cover }], new URL(route.request().url())) }));
    }
    await page.goto(`${base}/?lang=zh-CN`);
    const card = page.locator('.article-card').first();
    await expect(card).toBeVisible();
    const extent = await verifyArticleCardCorners(card);
    await page.evaluate(() => document.fonts.ready);
    await card.evaluate(element => window.scrollBy(0, element.getBoundingClientRect().top - 110));
    if (cover) {
      await card.locator('img').evaluate(image => image.decode());
      await card.hover();
    }
    const { right, top, bottom } = await card.evaluate(element => element.getBoundingClientRect().toJSON());
    const scanWidth = Math.ceil(extent) + 4;
    const clip = { x: Math.floor(right) - scanWidth, y: Math.floor(top) - 4, width: scanWidth + 4, height: Math.ceil(bottom - top) + 9 };
    await page.addStyleTag({ content: '.public-header, .public-tools { visibility: hidden; }' });
    const settlePaint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await settlePaint();
    const visible = await page.screenshot({ clip });
    // Comparing the same pixels without the outline distinguishes it from a pale cover.
    await card.locator('.article-card-outline').evaluate(element => { element.style.visibility = 'hidden'; });
    await settlePaint();
    const withoutOutline = await page.screenshot({ clip });
    await card.evaluate(element => { element.style.visibility = 'hidden'; });
    await settlePaint();
    const backdrop = await page.screenshot({ clip });
    const pixels = await page.evaluate(async ({ visible, withoutOutline, backdrop, clip, right, top, bottom, extent }) => {
      async function decode(base64) {
        const png = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
        const image = await createImageBitmap(new Blob([png], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        image.close();
        return context.getImageData(0, 0, canvas.width, canvas.height);
      }
      const [paint, coverAndSurface, background] = await Promise.all([decode(visible), decode(withoutOutline), decode(backdrop)]);
      const scale = paint.width / clip.width;
      const fromRight = distance => Math.floor((right - clip.x - distance) * scale);
      const fromTop = distance => Math.round((top - clip.y + distance) * scale);
      const fromBottom = distance => Math.round((bottom - clip.y - distance) * scale);
      const index = (x, y) => (y * paint.width + x) * 4;
      const rgb = (data, x, y) => data.slice(index(x, y), index(x, y) + 3);
      const range = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => start + i);
      const cornerColumns = range(fromRight(.86 * extent), fromRight(.14 * extent));
      const outlineAcross = (firstRow, lastRow, contrast) => cornerColumns.every(x =>
        range(firstRow, lastRow).some(y => {
          const i = index(x, y);
          return paint.data[i] >= 245 && paint.data[i] - coverAndSurface.data[i] >= contrast;
        }));
      const exteriorDepth = .14 * extent;
      const exterior = range(fromRight(exteriorDepth), fromRight(-2)).flatMap(x =>
        [...range(fromTop(-2), fromTop(exteriorDepth)), ...range(fromBottom(exteriorDepth), fromBottom(-2))].map(y =>
          Math.max(...rgb(paint.data, x, y).map((channel, i) => Math.abs(channel - background.data[index(x, y) + i])))));
      const edgeDepth = extent + 4;
      return { topEdge: outlineAcross(fromTop(0), fromTop(edgeDepth), 12),
        bottomEdge: outlineAcross(fromBottom(edgeDepth), fromBottom(0), 4), exteriorDelta: Math.max(...exterior) };
    }, { visible: visible.toString('base64'), withoutOutline: withoutOutline.toString('base64'),
      backdrop: backdrop.toString('base64'), clip, right, top, bottom, extent });
    assert.ok(pixels.topEdge, 'White paint follows the full sampled upper-right curve');
    assert.ok(pixels.bottomEdge, 'White paint follows the full sampled lower-right curve');
    assert.ok(pixels.exteriorDelta <= 2, `Card paint must not leak into the cut-off right corners (RGB delta ${pixels.exteriorDelta})`);
    if (cover) {
      await card.evaluate(element => {
        element.style.width = '112px';
        element.style.height = '70px';
      });
      await expect.poll(() => card.evaluate(element => element.style.getPropertyValue('--article-card-clip')))
        .toMatch(/^path\("M15\.4 0L96\.6 0/);
      await card.evaluate(element => {
        element.style.width = '4px';
        element.style.height = '4px';
      });
      await settlePaint();
    }
    assert.deepEqual(errors, [], 'A transient box with no space for the inset does not throw');
  } finally { await page.close(); }
}

async function verifyStaticArticleTitles(browser) {
  const page = await browser.newPage({
    locale: 'en', viewport: { width: 320, height: 700 }, reducedMotion: 'no-preference',
  });
  const title = 'InternationalIndependentFieldNotesAndArchive'.repeat(2);
  const tag = 'InternationalFieldRecordingObservatory';
  const articles = Array.from({ length: 6 }, (_, index) => ({
    ...summary, id: index + 1, article_title: index ? `Trip ${index + 1}` : title,
    sort_name: tag, label_name: tag,
  }));
  try {
    await mockApi(page, { authenticated: false });
    await page.route('**/api/v1/articles?*', route =>
      route.fulfill({ json: pageOf(articles, new URL(route.request().url())) }));
    for (const [path, selector] of [['/', '.article-card h3'], ['/menory', '.journey-item > strong']]) {
      await page.goto(`${base}${path}?lang=en`);
      const heading = page.locator(selector).first();
      await expect(heading).toHaveText(title);
      await page.evaluate(() => {
        document.documentElement.style.setProperty('font-size', '32px', 'important');
        return document.fonts.ready;
      });
      await expect(page.locator('html')).toHaveCSS('font-size', '32px');
      await expect.poll(() => heading.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const box = element.getBoundingClientRect();
        const lines = [...range.getClientRects()];
        return lines.length > 1 && lines.every(line => line.left >= box.left - 1 && line.right <= box.right + 1) &&
          element.getAnimations({ subtree: true }).length === 0;
      })).toBe(true);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      if (path === '/') {
        const card = page.locator('.article-card').first();
        await expect(card).toHaveText(title);
        assert.ok(await heading.evaluate(element => {
          const card = element.closest('.article-card').getBoundingClientRect();
          const box = element.getBoundingClientRect();
          return Math.abs(card.width / card.height - 1.6) < .02 && box.bottom <= card.bottom && box.top > card.top;
        }), 'The home title stays within the bottom of the 16:10 card');
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    await expect.poll(() => page.locator('.journey-grid').evaluate(grid => {
      const turn = grid.querySelector('.journey-turn').getBoundingClientRect();
      const pictures = grid.querySelectorAll('.journey-picture');
      const from = pictures[4].getBoundingClientRect();
      const to = pictures[5].getBoundingClientRect();
      return Math.abs(turn.top - (from.top + from.height / 2)) <= 1 &&
        Math.abs(turn.bottom - (to.top + to.height / 2)) <= 1;
    })).toBe(true);
  } finally { await page.close(); }
}

async function verifyArticleCardText(card, coverLineLimit) {
  const cover = card.locator(':is(.article-card-cover, .original-list-cover) > span');
  const timestamp = card.locator('small > span');
  await expect(cover).toBeVisible();
  await expect(card).toHaveAccessibleName(summary.article_title);
  await expect(timestamp).toHaveText('2026-10-08 00:00:00 UTC');
  const lines = element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getClientRects().length;
  };
  await cover.evaluate(() => document.fonts.ready);
  assert.ok(await cover.evaluate(lines) <= coverLineLimit, 'The default cover text fits without an orphaned last line');
  assert.equal(await timestamp.evaluate(lines), 1, 'The UTC timestamp fits on one line');
}

async function verifyHomeSections(page) {
  const sources = [
    { title: 'Latest stories', kind: 'latest', sort_id: null },
    { title: 'Editor recommendations', kind: 'recommended', sort_id: null },
    { title: 'Travel stories', kind: 'category', sort_id: 1 },
    { title: 'Travel highlights', kind: 'category', sort_id: 1 },
  ].map((section, index) => ({ ...section, id: index + 1, priority: index, enabled: true }));
  const articles = Array.from({ length: 7 }, (_, index) => ({
    ...summary, id: index + 1, article_cover: index === 1 ? fixtureImage : null, view_status: index === 1 ? 0 : 1,
    view_count: 1384, comment_count: 2, like_count: 9,
  }));
  const longTitle = 'TheInternationalFieldRecordingAndSoundDesignArchive';
  const recommendations = articles.map((item, index) => index < 2
    ? { ...item, article_title: `${longTitle}${index + 1}` } : item);
  const categoryName = 'InternationalIndependentFieldNotesAndSoundRecordings';
  const labelName = 'IndependentSoundRecordingArchive';
  const requests = [];
  let failure = null;
  let configuredSources = sources;
  let heldCategory;
  let holdCategory = true;
  const unavailable = route => route.fulfill({ status: 503, json: { code: 'service_unavailable', retryable: true } });
  const sendPage = (route, url = new URL(route.request().url())) => route.fulfill({
    json: pageOf(url.searchParams.get('recommended') === 'true' ? recommendations : articles, url),
  });
  const cardsIn = ({ title }) => page.getByRole('region', { name: title }).locator('.article-card');
  const avatarInitial = '👩🏽‍💻';
  const profileName = `${avatarInitial} TheInternationalIndependentFieldRecordingAndSoundDesignArchive`;
  const siteUrl = '**/api/v1/site';
  const avatarSite = route => route.fulfill({ json: { ...site, web_name: profileName } });
  await page.route(siteUrl, avatarSite);
  await page.route('**/api/v1/site/stats', route => route.fulfill({ json: {
    article_count: 12345, view_count: 12832948,
  } }), { times: 1 });
  await page.route('**/api/v1/categories', route => route.fulfill({ json: [
    { id: 1, sort_name: categoryName, sort_description: null, priority: 0, article_count: 1 },
  ] }), { times: 1 });
  await page.route('**/api/v1/labels', route => route.fulfill({ json: [
    { id: 1, sort_id: 1, label_name: labelName, label_description: null, article_count: 1 },
  ] }), { times: 1 });
  await page.route('**/api/v1/home-sections', route => failure === 'sections'
    ? unavailable(route) : route.fulfill({ json: configuredSources }));
  await page.route('**/api/v1/articles?*', route => {
    const url = new URL(route.request().url());
    requests.push(url.search);
    if (failure === 'recommendations' && url.searchParams.has('recommended')) return unavailable(route);
    if (url.searchParams.has('sort_id')) {
      if (failure === 'articles') return unavailable(route);
      if (holdCategory) {
        heldCategory = route;
        return;
      }
    }
    return sendPage(route, url);
  });

  await page.goto(`${base}/?lang=en`);
  await expect(page.locator('.aside-avatar > span')).toHaveText(avatarInitial);
  await page.unroute(siteUrl, avatarSite);
  await expect.poll(() => Boolean(heldCategory)).toBe(true);
  await expect(cardsIn(sources[0])).toHaveCount(6);
  await expect(cardsIn(sources[1])).toHaveCount(6);
  await expect(cardsIn(sources[2])).toHaveCount(0);
  await expect(cardsIn(sources[3])).toHaveCount(0);
  holdCategory = false;
  await sendPage(heldCategory);
  await waitForApplication(page);
  for (const source of sources) {
    await expect(cardsIn(source)).toHaveCount(6);
  }
  const cards = cardsIn(sources[0]);
  await expect(cards.nth(1).locator('img')).toHaveAttribute('src', `${base}${fixtureImage}`);
  await expect(cards.nth(1)).toHaveAccessibleName(summary.article_title);
  await expect(cards.nth(1)).toHaveAccessibleDescription('Access password required');
  await verifyArticleCardCorners(cards.first());
  await verifyArticleCardCorners(cards.nth(1));
  const sidebar = page.locator('.aside-recommended a');
  await expect(sidebar).toHaveCount(5);
  const covers = page.locator(':is(.aside-featured, .aside-recommended) a[href="/article/2?lang=en"] > img');
  await expect(covers).toHaveCount(2);
  for (const image of await covers.all()) await expect(image).toHaveAttribute('src', `${base}${fixtureImage}`);
  await expect(page.locator('.aside-featured a').first().locator('img')).toHaveCount(0);
  await expect(sidebar.first().locator('.aside-recommend-cover')).toBeVisible();
  assert.deepEqual(requests.sort(), ['?size=6', '?size=6&recommended=true', '?size=6&sort_id=1']);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  const longLinks = page.locator(':is(.aside-featured, .aside-recommended) a').filter({ hasText: longTitle });
  await expect(longLinks).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => longLinks.evaluateAll(links => links.every(link => {
    const range = document.createRange();
    range.selectNodeContents(link.lastElementChild);
    const row = link.getBoundingClientRect();
    return [range, ...link.querySelectorAll('img')].every(part => {
      const box = part.getBoundingClientRect();
      return box.left >= row.left && box.right <= row.right + 1 && box.bottom <= row.bottom + 1;
    });
  }))).toBe(true);
  const taxonomyLinks = page.locator(':is(.aside-categories, .aside-labels) a');
  await expect(taxonomyLinks).toHaveCount(2);
  await expect(page.locator('.aside-categories strong')).toHaveText(categoryName);
  await expect(page.locator('.aside-labels a')).toHaveText(labelName);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%';
    return document.fonts.ready;
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect.poll(() => taxonomyLinks.evaluateAll(links => links.every(link => {
    const range = document.createRange();
    range.selectNodeContents(link.querySelector('strong') ?? link);
    const text = range.getBoundingClientRect();
    const tile = link.getBoundingClientRect();
    const panel = link.closest('section').getBoundingClientRect();
    return tile.right <= panel.right + 1 && text.left >= tile.left && text.right <= tile.right + 1 && text.bottom <= tile.bottom + 1;
  }))).toBe(true);
  const profile = page.locator('.aside-profile');
  await expect(profile.getByRole('heading', { exact: true, name: profileName })).toBeVisible();
  await expect(profile.locator('.aside-stats strong')).toHaveText(['12345', '1', '12832948']);
  await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
  await expect(page.locator('html')).toHaveCSS('font-size', '32px');
  await expect.poll(() => profile.evaluate(node => {
    const card = node.getBoundingClientRect();
    return [...node.querySelectorAll('h2, .aside-stats span')].every(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      return text.left >= card.left - 1 && text.right <= card.right + 1 &&
        text.top >= card.top - 1 && text.bottom <= card.bottom + 1;
    });
  })).toBe(true);
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await page.setViewportSize(viewport);

  for (const [problem, message] of [
    ['sections', 'Unable to load home sections'],
    ['articles', 'Unable to load home articles'],
  ]) {
    failure = problem;
    await page.reload();
    await expect(page.getByRole('alert')).toHaveText(message);
    await expect(sidebar).toHaveCount(5);
  }
  await expect(cardsIn(sources[0])).toHaveCount(6);
  await expect(cardsIn(sources[1])).toHaveCount(6);
  await expect(cardsIn(sources[2])).toHaveCount(0);
  await expect(cardsIn(sources[3])).toHaveCount(0);

  failure = 'recommendations';
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText('Unable to load home articles');
  await expect(cardsIn(sources[0])).toHaveCount(6);
  await expect(cardsIn(sources[1])).toHaveCount(0);

  configuredSources = [sources[0]];
  await page.reload();
  await waitForApplication(page);
  await expect(cardsIn(sources[0])).toHaveCount(6);
  await expect(sidebar).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  configuredSources = sources;
  failure = null;
}

async function verifyPublicNavigation(page) {
  await page.setViewportSize({ width: 320, height: 480 });
  const header = page.locator('.public-header');
  await expect(header).toHaveCSS('height', '44px');
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(header).toHaveCSS('backdrop-filter', 'none');
  await expect(header.locator('.public-header-surface, .brand, img, svg')).toHaveCount(0);
  await expect(page.locator('.aside-profile')).toHaveCSS('clip-path', /^path\(evenodd, "M.+Z"\)$/i);
  const searchPanel = page.locator('.aside-search');
  await expect(searchPanel).toHaveAttribute('data-public-corner-border', 'shaped');
  await expect(searchPanel).toHaveCSS('clip-path', 'none');
  await expect(searchPanel).toHaveCSS('border-top-style', 'solid');
  await expect(searchPanel).toHaveCSS('border-top-width', '1px');
  if (await page.evaluate(() => CSS.supports('border-shape', 'path("M0 0H1V1Z") border-box path("M0 0H1V1Z") border-box'))) {
    await expect(searchPanel).toHaveCSS('border-shape', /^path\(.+path\(/);
    await expect(searchPanel).toHaveCSS('border-top-left-radius', '0px');
  } else {
    await expect.poll(() => searchPanel.evaluate(node =>
      Number.parseFloat(getComputedStyle(node).borderTopLeftRadius))).toBeGreaterThan(0);
  }

  const toggle = page.getByRole('button', { name: /^(Open|Close) navigation$/ });
  await expect(toggle).toHaveCSS('height', '44px');
  await expect(toggle).toHaveCSS('font-size', '14px');
  await expect(toggle).toHaveText(/\p{L}/u);
  await expect(header.getByRole('button', { name: 'Switch to Chinese', exact: true })).toHaveText(/\p{L}/u);
  await expect(header.getByRole('button', { name: /^Switch to (light|dark) mode$/ })).toHaveText(/\p{L}/u);
  const controlsAreRightAligned = () => header.evaluate(bar => {
    const bounds = bar.getBoundingClientRect();
    const visible = [...bar.querySelectorAll('a, button')]
      .map(element => element.getBoundingClientRect()).filter(box => box.width && box.height);
    const edge = Math.max(...visible.map(box => box.right));
    return visible.length > 0 && edge <= bounds.right + 1 && bounds.right - edge <= 32
      && Math.min(...visible.map(box => box.left)) - bounds.left > bounds.right - edge;
  });
  await expect.poll(controlsAreRightAligned).toBe(true);
  const menu = page.getByRole('navigation', { name: 'Main navigation' });
  const home = menu.getByRole('link', { name: 'Home', exact: true });
  const love = menu.getByRole('link', { name: 'Home and love', exact: true });
  const heading = page.getByRole('heading', { level: 1 });
  await heading.focus();
  await page.evaluate(() => window.scrollTo({ top: 480, behavior: 'instant' }));
  await expect(header).not.toBeInViewport();
  await page.keyboard.press('Shift+Tab');
  await expect(toggle).toBeFocused();
  await expect(toggle).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(home).toBeFocused();
  await expect(home).toHaveCSS('outline-style', 'solid');
  await expect(home).toHaveCSS('outline-offset', '-3px');
  await expect(menu.getByRole('link').last()).toBeInViewport({ ratio: 0.99 });
  const headerTextStyles = await header.locator('nav a, button').evaluateAll(elements =>
    elements.filter(element => element.getClientRects().length > 0).map(element => {
      const style = getComputedStyle(element);
      return [style.fontFamily.split(',')[0], style.fontSize, style.lineHeight].join(' ');
    })
  );
  assert.deepEqual([...new Set(headerTextStyles)], ['"Sarmg Maple" 14px 21px']);
  await page.keyboard.press('Tab');
  await expect(love).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  await page.setViewportSize({ width: 1366, height: 900 });
  await expect.poll(() => header.evaluate(element => {
    const height = element.getBoundingClientRect().height;
    return height >= 36 && height <= 38;
  }), { message: 'Desktop navigation is between 36 and 38 CSS px tall' }).toBe(true);
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(header).toHaveCSS('backdrop-filter', 'none');
  await expect.poll(controlsAreRightAligned).toBe(true);
  await expect.poll(() => menu.evaluate(node => {
    const links = [...node.querySelectorAll('a')].map(link => link.getBoundingClientRect());
    const controls = node.closest('header').querySelector('.public-header-controls').getBoundingClientRect();
    return controls.left - links.at(-1).right;
  })).toBeLessThan(36);
  await expect(home).toBeFocused();
  // This runner's Firefox does not emulate the OS forced-color palette.
  if (page.context().browser().browserType().name() === 'chromium') {
    await page.emulateMedia({ forcedColors: 'active' });
    try {
      assert.ok(await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
      await expect(home).toHaveCSS('outline-style', 'solid');
      const card = page.locator('.article-card').first();
      await expect(card).toHaveCSS('clip-path', 'none');
      await expect(card.locator('.article-card-outline')).toBeHidden();
      await expect(card).toHaveCSS('border-top-style', 'solid');
      await expect(card).toHaveCSS('border-top-width', '2px');
      assert.ok(await card.evaluate(element => Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) > 0));
      await card.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(card).toBeFocused();
      await expect(card).toHaveCSS('outline-style', 'solid');
      console.log('chromium: forced colors retain native card borders and keyboard focus');
    } finally {
      await page.emulateMedia({ forcedColors: null });
      await home.focus();
    }
  }
  await page.keyboard.press('Tab');
  await expect(love).toBeFocused();
  await page.setViewportSize({ width: 320, height: 480 });
  await expect(toggle).toBeFocused();
  await expect(menu).toBeHidden();

  await page.keyboard.press('Enter');
  await expect(home).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(love).toBeFocused();
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect(love).toBeFocused();
  await expect(page.locator('.public-menu-toggle')).toHaveAttribute('aria-expanded', 'false');
  await heading.focus();
  await page.setViewportSize({ width: 320, height: 480 });
  await expect(menu).toBeHidden();

  await toggle.press('Enter');
  await expect(home).toBeFocused();
  await toggle.click();
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await toggle.press('Enter');
  await expect(home).toBeFocused();
  await toggle.focus();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Tab');
  const browse = page.getByRole('link', { name: 'Browse articles', exact: true });
  await expect(browse).toBeFocused();
  await expect(menu).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => browse.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);

  await toggle.click();
  const frame = page.locator('.public-nav-frame');
  await expect(frame).toHaveCSS('clip-path', 'none');
  await expect(frame).toHaveCSS('backdrop-filter', 'none');
  await expect(frame).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const frameBox = await frame.boundingBox();
  const barBox = await header.boundingBox();
  assert.ok(frameBox.x >= barBox.x && frameBox.x + frameBox.width <= barBox.x + barBox.width);
  assert.ok(barBox.x + barBox.width - (frameBox.x + frameBox.width) <= 32);
  await expect.poll(() => menu.evaluate(node => {
    const textEdges = [...node.querySelectorAll('a')].map(link => {
      const text = document.createRange();
      text.selectNodeContents(link);
      return text.getBoundingClientRect().right;
    });
    return Math.max(...textEdges) - Math.min(...textEdges);
  })).toBeLessThan(2);
  await expect(frame).toBeInViewport({ ratio: 1 });
  const messages = menu.getByRole('link', { name: 'Messages', exact: true });
  await messages.scrollIntoViewIfNeeded();
  await expect(messages).toBeInViewport({ ratio: 1 });
  assert.deepEqual(await frame.boundingBox(), frameBox, 'The menu frame keeps its position while the links scroll');
  await menu.getByRole('link', { name: 'Toolbox', exact: true }).click();
  await expect(page).toHaveURL(/\/favorite\?lang=en$/);
  const banner = page.locator('.favorite-banner');
  await expect(banner).toBeVisible();
  const bannerBox = await banner.boundingBox();
  const headerBox = await header.boundingBox();
  assert.ok(bannerBox.y >= headerBox.y + headerBox.height + 8, 'The Toolbox banner clears the fixed navigation bar');
  await page.setViewportSize({ width: 1024, height: 800 });
}

async function verifyNavigationWithLargerDefaultFont(engine) {
  const browser = await engine.launch(engine === chromium
    ? { args: ['--blink-settings=defaultFontSize=32'] }
    : { firefoxUserPrefs: { 'font.size.variable.x-western': 32 } });
  try {
    const viewport = { width: 1280, height: 900 };
    const page = await browser.newPage({ locale: 'en', viewport, reducedMotion: 'reduce' });
    await mockApi(page, { authenticated: false });
    await page.goto(`${base}/?lang=en`);
    await waitForApplication(page);
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');

    const toggle = page.getByRole('button', { name: /^(Open|Close) navigation$/ });
    const menu = page.getByRole('navigation', { name: 'Main navigation' });
    const home = menu.getByRole('link', { name: 'Home', exact: true });
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(menu).toBeHidden();

    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(home).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();

    await page.setViewportSize({ ...viewport, width: 2400 });
    await expect(toggle).toBeHidden();
    await expect(menu).toBeVisible();
    await expect(home).toBeFocused();
    await page.setViewportSize(viewport);
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();
  } finally { await browser.close(); }
}

async function verifyReturnToTop(page, destination) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.scrollTo({ top: 480, behavior: 'instant' }));
  const back = page.getByRole('button', { name: 'Back to top', exact: true });
  await expect(back).toBeVisible();
  await back.evaluate(button => {
    window.returnToTopPosition = null;
    button.addEventListener('click', () => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        window.returnToTopPosition = window.scrollY;
      }));
    }, { once: true });
  });
  await back.press('Enter');
  await expect.poll(() => page.evaluate(() => window.returnToTopPosition)).toBe(0);
  await expect(back).toHaveCount(0);
  await expect(destination).toBeFocused();
  await expect(destination).toBeInViewport();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

async function verifyGuestbookReply(page) {
  await page.setViewportSize({ width: 320, height: 640 });
  const username = 'InternationalIndependentSoundDesignCollective';
  const comments = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1, user_id: index === 0 ? 1 : null,
    username: index === 0 ? username : `Guest ${index + 1}`,
    avatar: index === 0 ? fixtureImage : null,
    comment_content: `Public comment ${index + 1}`, create_time: null, parent_username: null, reply_count: 0,
  }));
  await page.route('**/api/v1/message-comments?*', route =>
    route.fulfill({ json: pageOf(comments, new URL(route.request().url())) }));
  let writes = 0;
  await page.route('**/api/v1/message-comments', route => {
    if (route.request().method() === 'POST') writes++;
    return route.fallback();
  });
  await page.goto(`${base}/message?lang=en`);
  const editor = page.getByRole('textbox', { name: 'Write your thoughts', exact: true });
  const comment = page.locator('.public-comment').first();
  const author = comment.locator('.public-comment-head strong');
  await expect(author).toHaveText(username);
  assert.ok(await author.evaluate(node => {
    const head = node.closest('.public-comment-head').getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(node);
    return [...text.getClientRects()].every(line => line.left >= head.left && line.right <= head.right + 1);
  }), 'The long username stays inside the comment header');
  const reply = comment.getByRole('button', { name: 'Reply', exact: true });
  await editor.fill('A draft to keep');
  await reply.scrollIntoViewIfNeeded();
  await reply.focus();
  await expect(editor).not.toBeInViewport();
  await reply.press('Enter');
  await expect(editor).toBeFocused();
  await expect(editor).toBeInViewport();
  const cancel = page.getByRole('button', { name: `Reply to ${username} · Cancel`, exact: true });
  const form = await page.locator('.comment-form').boundingBox();
  for (const control of [editor, cancel]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= form.x && box.x + box.width <= form.x + form.width + 1,
      'The reply controls stay within the editor form');
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await cancel.press('Enter');
  await expect(cancel).toHaveCount(0);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('A draft to keep');
  await waitForApplication(page);
  assert.equal(writes, 0);
  await verifyReturnToTop(page, page.getByRole('main'));
  await page.setViewportSize({ width: 1024, height: 800 });
}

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
      const loadedModule = name => modules.some(response => new URL(response.url()).pathname.startsWith(`/assets/${name}-`));
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', response => {
        if (/\/assets\/.*\.js$/.test(new URL(response.url()).pathname)) modules.push(response);
      });
      await mockApi(page, { authenticated: true });

      await verifyHomeSections(page);
      await verifyStyleScope(page, 'PublicPageLayout', 'AdminApp');
      assert.ok(loadedModule('HomePage'));
      assert.ok(!['ArticlePage', 'SearchPage', 'AdminApp', 'markdown'].some(loadedModule),
        'The homepage loads only the code for its own route');
      await verifyArticleCardPaint(browser);
      await verifyArticleCardPaint(browser, '/__test-media/contour-cover.svg');
      await verifyStaticArticleTitles(browser);
      const homeHeading = page.getByRole('heading', { level: 1 });
      await expect(homeHeading).toHaveText('Believe in the power of stories');
      await expect(page.getByRole('link', { name: /articles/i }).first()).toBeVisible();
      await verifyReturnToTop(page, homeHeading);
      await page.setViewportSize({ width: 800, height: 150 });
      await expect(homeHeading).not.toBeInViewport();
      await verifyReturnToTop(page, page.getByRole('button', { name: 'Open navigation', exact: true }));
      await verifyPublicNavigation(page);
      assert.ok(loadedModule('ToolboxPage'));
      assert.ok(!loadedModule('AdminApp'));

      await page.setViewportSize({ width: 1366, height: 900 });
      await page.goto(`${base}/?lang=zh-CN`);
      const homeCard = page.locator('.article-card').first();
      await expect(homeCard).toHaveAccessibleName(summary.article_title);
      await expect(homeCard).toHaveText(summary.article_title);

      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(`${base}/sort?lang=zh-CN`);
      await verifyArticleCardText(page.locator('.original-list-card').first(), 1);
      await page.goto(`${base}/search?q=story&lang=en`);
      await verifyArticleCardText(page.locator('.original-list-card').first(), 2);
      await verifyArticleCardCorners(page.locator('.original-list-card').first());

      await page.setViewportSize({ width: 1024, height: 800 });
      await page.goto(`${base}/sort?lang=en`);
      await verifyArticleCardCorners(page.locator('.original-list-card').first());

      await page.goto(`${base}/article/1?lang=en`);
      await waitForApplication(page);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(article.article_title);
      await expect(page.locator('.article-markdown')).toContainText('中文正文');
      assert.ok(loadedModule('ArticlePage') && loadedModule('markdown'));
      await expect(page.getByRole('button', { name: 'Copy code', exact: true })).toBeVisible();
      await verifyGuestbookReply(page);

      modules.length = 0;
      await page.goto(`${base}/admin?lang=en#articles`);
      await waitForApplication(page);
      const region = page.getByRole('region', { name: 'Articles', exact: true });
      await expect(region).toBeVisible();
      await expect(region.getByText(summary.article_title, { exact: true })).toBeVisible();
      await verifyStyleScope(page, 'AdminApp', 'PublicPageLayout');
      assert.ok(!['ArticleEditor', 'markdown'].some(loadedModule));
      await page.getByRole('button', { name: 'Add article', exact: true }).click();
      await expect(page).toHaveTitle('Add article · blog');
      await page.getByLabel('Markdown content', { exact: true }).fill('## Draft preview');
      await page.getByRole('button', { name: 'Preview content', exact: true }).click();
      await expect(page.locator('.editor-markdown-preview')).toContainText('Draft preview');

      assert.ok(loadedModule('AdminApp'));
      assert.ok(loadedModule('ArticleEditor'));
      assert.ok(!['HomePage', 'ArticlePage', 'ToolboxPage'].some(loadedModule));
      assert.ok(modules.every(response => response.ok() || response.status() === 304));
      assert.deepEqual(errors, []);
      console.log(`${engine.name()}: React routes, admin navigation and Markdown preview passed`);
    } finally {
      await browser.close();
    }
    await verifyNavigationWithLargerDefaultFont(engine);
  }
} finally {
  await server.close();
}
