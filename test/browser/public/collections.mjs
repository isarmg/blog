import assert from 'node:assert/strict';
import { expect } from '../dependencies.mjs';
import { fixtureImage, mockApi, pageOf, site, waitForApplication } from '../browser-fixtures.mjs';
import { unavailable, expectCurvedBorderedSurface } from './support.mjs';

async function photoRecovery(browser, base) {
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

async function initialPhotoCollection(browser, base) {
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

async function photoCategoryRetryFocus(browser, base) {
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

async function loveTabLayout(browser, base) {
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

async function lovePhotoRecovery(browser, base) {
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

async function photoContinuationFocus(browser, base) {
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

async function loveNotesRecovery(browser, base) {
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

async function loveTimerLayout(browser, base) {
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

export const collections = {
  'photo recovery': photoRecovery,
  'initial photo collection': initialPhotoCollection,
  'photo category retry focus': photoCategoryRetryFocus,
  'love tab layout': loveTabLayout,
  'love photo recovery': lovePhotoRecovery,
  'photo continuation focus': photoContinuationFocus,
  'love notes recovery': loveNotesRecovery,
  'love timer layout': loveTimerLayout,
};
