import assert from 'node:assert/strict';
import { chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { expectRoundedSurface } from './painted-surface.mjs';
import {
  adminSite, emptySiteMedia, fixtureImageBytes, fixtureVideoBytes, mockApi,
  site, siteMediaKeys, waitForApplication,
} from './browser-fixtures.mjs';

const families = [{ id: 1, man_name: 'Lin', woman_name: 'Yu', timing: '2026-10-01',
  bg_cover: null, man_cover: null, woman_cover: null, family_info: 'Our home.',
  countdown_title: null, countdown_time: null }];
const image = name => `/__test-media/${name}.png`;
const videoPath = '/__test-media/background.webm';
const imageUpload = { id: 81, path: `/media/${'c'.repeat(64)}.png`, mime_type: 'image/png', size: fixtureImageBytes.length };
const videoUpload = { id: 82, path: `/media/${'d'.repeat(64)}.webm`, mime_type: 'video/webm', size: fixtureVideoBytes.length };
const labels = {
  love_letter_background: 'Love letter background',
  love_moments_cover: 'Love moments cover', love_photos_cover: 'Love photos cover', love_wishes_cover: 'Love wishes cover',
  toolbox_background: 'Toolbox background image', toolbox_video: 'Toolbox background video',
};
const previousMedia = Object.fromEntries(['logo', 'journey_background', 'journal_background', 'guestbook_background']
  .map(key => [key, image(key)]));
const activeImage = labels.love_letter_background;
const mediaResponses = new WeakMap();
const publicPaths = ['/', '/menory', '/jotting', '/message', '/love', '/favorite', '/travel', '/sort', '/search', '/letter', '/article/1'];

async function chooseFile(page, label, payload) {
  const waiting = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Choose file: Upload ${label}`, exact: true }).click();
  await (await waiting).setFiles(payload);
}
async function background(page, selector, path) {
  const expected = new URL(path, page.url()).href;
  const target = page.locator(selector);
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeVisible();
  await expect.poll(() => target.evaluate((host, url) => {
    const css = getComputedStyle(host);
    return css.backgroundImage.includes(`url("${url}")`) && Number(css.opacity) > 0;
  }, expected), { message: `${selector} paints configured image ${path}` }).toBe(true);
  await expect.poll(() => mediaResponses.get(page)?.get(expected), { message: `Configured image loaded: ${path}` })
    .toEqual({ status: 200, mime: 'image/png' });
}

async function siteBackground(page, path) {
  const expected = new URL(path, page.url()).href;
  const photo = page.locator('.blog-site-backdrop > img');
  await expect(photo).toHaveAttribute('src', expected);
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate(node => node.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => mediaResponses.get(page)?.get(expected))
    .toEqual({ status: 200, mime: 'image/png' });
}

async function expectNeutralToolboxBackground(page) {
  await expect(page.locator('.blog-site')).toHaveCSS('background-color', 'rgb(232, 241, 245)');
  await expect(page.locator('.public-site')).toHaveCSS('background-image', 'none');
  await expect(page.locator('.favorite-banner')).toHaveCSS('background-image', 'none');
  await expect(page.locator('.blog-site-backdrop')).toBeHidden();
}

async function navigateWithSharedBackground(page, base) {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto(`${base}/?lang=en`);
  await siteBackground(page, image('home'));
  await page.evaluate(() => {
    window.publicNavigationFixture = { document, backdrop: document.querySelector('.blog-site-backdrop') };
  });
  const scrollPosition = () => page.evaluate(() => window.scrollY);
  const expectScroll = top => expect.poll(async () => Math.abs(await scrollPosition() - top))
    .toBeLessThanOrEqual(1); // engines can round fractional scroll offsets differently
  const expectSameDocumentAndBackdrop = async () => {
    assert.ok(await page.evaluate(() => {
      const initial = window.publicNavigationFixture;
      return initial?.document === document && initial.backdrop === document.querySelector('.blog-site-backdrop');
    }), 'Menu navigation keeps the original document and backdrop');
  };
  async function scrollTo(top) {
    await waitForApplication(page);
    return page.evaluate(async top => {
      await document.fonts.ready;
      window.scrollTo({ top, behavior: 'instant' });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return window.scrollY;
    }, top);
  }
  const messages = page.getByRole('navigation', { name: 'Main navigation', exact: true })
    .getByRole('link', { name: 'Messages', exact: true });
  const home = page.locator('.page-home'), guestbook = page.locator('.page-message');
  const deeperHomeScroll = await scrollTo(228);
  const homeScroll = await scrollTo(180);
  assert.ok(homeScroll > 48 && deeperHomeScroll > homeScroll, 'Home scrolls down and then back up');
  await expect(page.locator('.public-header')).not.toHaveClass(/header-hidden/);
  await messages.click();
  await expect(page).toHaveURL(`${base}/message?lang=en`);
  await expect(guestbook).toBeVisible();
  await expect(messages).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#public-content')).toBeFocused();
  await expectScroll(0);
  await expectSameDocumentAndBackdrop();

  const guestbookScroll = await scrollTo(130);
  assert.ok(guestbookScroll > 0, 'Message page scrolls away from the top');
  await page.goBack({ waitUntil: 'commit' });
  await expect(page).toHaveURL(`${base}/?lang=en`);
  await expect(home).toBeVisible();
  await expectScroll(homeScroll);
  await expectSameDocumentAndBackdrop();

  await page.goForward({ waitUntil: 'commit' });
  await expect(page).toHaveURL(`${base}/message?lang=en`);
  await expect(guestbook).toBeVisible();
  await expectScroll(guestbookScroll);
  await expectSameDocumentAndBackdrop();
  await page.setViewportSize({ width: 1280, height: 900 });
}

const server = await preview();
const base = server.url.origin;
try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage(), errors = [], removedRequests = [], saved = [];
    const publicMediaRequests = new Set();
    let checkingPublicBackground = false;
    const responses = new Map(); mediaResponses.set(page, responses);
    page.setDefaultTimeout(30_000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
      if (new URL(response.url()).pathname.startsWith('/__test-media/')) {
        responses.set(response.url(), { status: response.status(), mime: response.headers()['content-type'] });
      }
    });
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (/^\/(?:legacy|live)\//.test(path)) removedRequests.push(path);
      if (checkingPublicBackground && path.startsWith('/__test-media/')) publicMediaRequests.add(path);
    });
    const state = { authenticated: true, site: structuredClone(site), adminSite: structuredClone(adminSite) };
    const pendingVideos = [];
    let holdVideo = false;
    let siteReads = 0;
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/api/v1/site') siteReads += 1;
    });
    try {
      await mockApi(page, state);
      await page.route('**/api/v1/family', route => route.fulfill({ json: families }));
      await page.route('**/media/**', route => route.fulfill(new URL(route.request().url()).pathname.endsWith('.webm')
        ? { contentType: 'video/webm', body: fixtureVideoBytes }
        : { contentType: 'image/png', body: fixtureImageBytes }));
      await page.route('**/api/v1/content/site', route => {
        if (route.request().method() === 'PUT') {
          const body = route.request().postDataJSON();
          assert.deepEqual(Object.keys(body.media).sort(), [...siteMediaKeys].sort());
          assert.ok(Object.values(body.media).every(value => value === null || typeof value === 'string'));
          saved.push(structuredClone(body)); state.adminSite = structuredClone(body);
          const { author_name: _author, ...publicSite } = body; state.site = publicSite;
        }
        return route.fulfill({ json: state.adminSite });
      });
      await page.route('**/api/v1/content/upload', route => {
        assert.deepEqual(route.request().postDataBuffer(), fixtureImageBytes);
        return route.fulfill({ json: imageUpload });
      });
      await page.route('**/api/v1/content/upload-video', async route => {
        assert.deepEqual(route.request().postDataBuffer(), fixtureVideoBytes);
        if (holdVideo) await new Promise(resolve => { pendingVideos.push({ route, resolve }); });
        else await route.fulfill({ json: videoUpload });
      });

      // Empty settings are a real empty state, without requests for photographs,
      // avatars or videos removed from the production asset inventory.
      for (const path of publicPaths) {
        await page.goto(`${base}${path}?lang=en`);
        await waitForApplication(page);
        await expect(page.locator('.blog-site-backdrop')).toHaveCount(0);
        await expect(page.locator('img[src=""], video[src=""], video[poster=""]')).toHaveCount(0);
        await expect(page.locator('video')).toHaveCount(0);
      }
      assert.deepEqual(removedRequests, [], 'Unconfigured pages never fetch retired bundled media');

      // The real settings form writes the explicit media object and uses native
      // file selection for both image and video uploads.
      Object.assign(state.adminSite.media, previousMedia);
      await page.goto(`${base}/admin?lang=en#site`);
      await expect(page.getByRole('textbox', { name: 'Site name', exact: true })).toHaveValue('BLOG');
      await expect(page.getByRole('textbox', { name: 'Site logo', exact: true })).toHaveCount(0);
      for (const [key, label] of Object.entries(labels)) {
        await page.getByRole('textbox', { name: label, exact: true }).fill(key === 'toolbox_video' ? videoPath : image(key));
      }
      await page.getByRole('textbox', { name: 'Background image', exact: true }).fill(image('home'));
      await page.getByRole('textbox', { name: 'Site owner avatar', exact: true }).fill(image('owner'));
      await page.getByRole('button', { name: 'Save settings', exact: true }).click();
      await expect.poll(() => saved.length).toBe(1);
      assert.deepEqual(saved[0].media, Object.fromEntries(siteMediaKeys.map(key => [key, key === 'toolbox_video' ? videoPath : image(key)])));
      await page.reload();
      for (const [key, label] of Object.entries(labels)) {
        await expect(page.getByRole('textbox', { name: label, exact: true })).toHaveValue(saved[0].media[key]);
      }
      const imagePreview = page.getByRole('img', { name: `${activeImage} preview`, exact: true });
      await imagePreview.scrollIntoViewIfNeeded();
      await expect.poll(() => imagePreview.evaluate(node => node.naturalWidth)).toBeGreaterThan(0);
      await expect(imagePreview).toHaveCSS('clip-path', /^path\(/);
      await expectRoundedSurface(page.locator('video.site-media-preview'));

      checkingPublicBackground = true;
      for (const path of publicPaths) {
        siteReads = 0;
        await page.goto(`${base}${path}?lang=en`); await waitForApplication(page);
        await siteBackground(page, image('home'));
        assert.equal(siteReads, 1, `Single site metadata query at ${path}`);
        await expect(page.locator('.public-page')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        const frost = () => page.locator('.blog-site-backdrop').evaluate(node => {
          const layer = getComputedStyle(node, '::after');
          return { filter: layer.backdropFilter, color: layer.backgroundColor };
        });
        await expect.poll(frost).toEqual({ filter: 'blur(8px)', color: 'rgba(245, 251, 251, 0.4)' });
        await expect(page.locator('.public-header img')).toHaveCount(0);
        if (path === '/') {
          await expect(page.locator('.aside-avatar img')).toHaveAttribute('src', base + image('owner'));
          await page.getByRole('button', { name: 'Switch to dark mode', exact: true }).click();
          await expect.poll(frost).toEqual({ filter: 'blur(8px)', color: 'rgba(17, 25, 32, 0.4)' });
          await page.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
        }
        if (path === '/love') {
          await background(page, '.love-letter', image('love_letter_background'));
          for (const key of ['love_moments_cover', 'love_photos_cover', 'love_wishes_cover']) {
            await expect(page.locator(`.love-tab-icon img[src="${base + image(key)}"], img.love-tab-icon[src="${base + image(key)}"]`)).toHaveCount(1);
          }
        }
      }
      siteReads = 0;
      await navigateWithSharedBackground(page, base);
      assert.equal(siteReads, 1, 'Menu navigation and browser history reuse the site metadata');
      checkingPublicBackground = false;
      for (const key of Object.keys(previousMedia)) {
        assert.ok(!publicMediaRequests.has(image(key)), `Public browsing ignores the old ${key} override`);
      }
      for (const authenticated of [false, true]) {
        siteReads = 0;
        state.authenticated = authenticated;
        if (authenticated) await page.reload();
        else await page.goto(`${base}/admin?lang=en#site`);
        await waitForApplication(page);
        const shell = page.locator(authenticated ? '.blog-admin-shell' : '.blog-auth-shell');
        await expect(shell).toBeVisible();
        await expect(shell).toHaveCSS('background-image', 'none');
        await expect(page.locator('.blog-site-backdrop')).toHaveCount(0);
        assert.equal(siteReads, 0, 'Admin and login do not fetch public presentation settings');
      }
      await page.setViewportSize({ width: 360, height: 900 });
      const publicSiteUrl = '**/api/v1/site';
      let pendingSite;
      await page.route(publicSiteUrl, route => { pendingSite = route; });
      await page.goto(`${base}/favorite?tab=friends&lang=en`);
      const features = page.locator('.favorite-feature-links');
      await expect(features).toBeVisible();
      await expect.poll(() => Boolean(pendingSite)).toBe(true);
      await page.evaluate(() => document.fonts.ready);
      const featureTop = () => features.evaluate(node => node.offsetTop);
      const before = await featureTop();
      const banner = page.locator('.toolbox-video');
      await expect(banner).toHaveCount(0);
      await expectNeutralToolboxBackground(page);
      const delayedBackground = image('delayed-backdrop');
      await page.evaluate(expected => {
        const nativeDecode = HTMLImageElement.prototype.decode;
        HTMLImageElement.prototype.decode = function () {
          const decoded = nativeDecode.call(this);
          if (this.src !== expected) return decoded;
          return decoded.then(() => new Promise(resolve => {
            window.releaseBackdrop = () => {
              HTMLImageElement.prototype.decode = nativeDecode;
              resolve();
            };
          }));
        };
      }, base + delayedBackground);
      await pendingSite.fulfill({ json: { ...state.site, background_image: delayedBackground } });
      await page.unroute(publicSiteUrl);
      await waitForApplication(page);
      await expect(banner).toHaveAttribute('src', base + videoPath);
      assert.equal(await featureTop(), before, 'Toolbox buttons stay in place when the video is configured');
      await expect.poll(() => page.evaluate(() => typeof window.releaseBackdrop)).toBe('function');
      await expectNeutralToolboxBackground(page);
      await page.evaluate(() => window.releaseBackdrop());
      await siteBackground(page, delayedBackground);
      await expect(banner).toHaveAttribute('poster', base + image('toolbox_background'));
      await expect(banner).toHaveJSProperty('autoplay', false);
      await expect(banner).toHaveJSProperty('controls', true);
      await banner.evaluate(node => { node.preload = 'metadata'; node.load(); });
      await expect.poll(() => banner.evaluate(node => node.videoWidth)).toBe(16);
      state.site.media.toolbox_video = null;
      await page.reload(); await waitForApplication(page);
      await expect(page.locator('.toolbox-video')).toHaveCount(0);
      await siteBackground(page, image('home'));
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await featureTop(), before);
      const unavailableBackground = image('unavailable-backdrop');
      await page.route(base + unavailableBackground, route => route.fulfill({ status: 404, body: '' }));
      await page.route(publicSiteUrl, route => route.fulfill({ json: { ...state.site, background_image: unavailableBackground } }));
      await page.reload();
      const unavailablePhoto = page.locator('.blog-site-backdrop > img');
      await expect(unavailablePhoto).toHaveAttribute('src', base + unavailableBackground);
      await expect(unavailablePhoto).toHaveJSProperty('complete', true);
      await expect(unavailablePhoto).toHaveJSProperty('naturalWidth', 0);
      await expectNeutralToolboxBackground(page);
      await page.unroute(publicSiteUrl);
      await page.setViewportSize({ width: 1280, height: 900 });

      await page.goto(`${base}/admin?lang=en#site`);
      await expect(page.getByRole('textbox', { name: activeImage, exact: true })).toHaveValue(image('love_letter_background'));
      await chooseFile(page, activeImage, { name: 'letter-cover.png', mimeType: 'image/png', buffer: fixtureImageBytes });
      await expect(page.getByRole('textbox', { name: activeImage, exact: true })).toHaveValue(imageUpload.path);
      await chooseFile(page, labels.toolbox_video, { name: 'background.webm', mimeType: 'video/webm', buffer: fixtureVideoBytes });
      await expect(page.getByRole('textbox', { name: labels.toolbox_video, exact: true })).toHaveValue(videoUpload.path);
      await page.getByRole('button', { name: 'Save settings', exact: true }).click();
      await expect.poll(() => saved.length).toBe(2);
      assert.equal(saved[1].media.love_letter_background, imageUpload.path);
      assert.equal(saved[1].media.toolbox_video, videoUpload.path);
      assert.equal(saved[1].media.logo, previousMedia.logo);

      holdVideo = true;
      await chooseFile(page, labels.toolbox_video, { name: 'cancelled.webm', mimeType: 'video/webm', buffer: fixtureVideoBytes });
      await expect.poll(() => pendingVideos.length).toBe(1);
      await expect(page.getByRole('button', { name: 'Save settings', exact: true })).toBeDisabled();
      await expect(page.getByRole('textbox', { name: labels.toolbox_video, exact: true })).toBeDisabled();
      await page.getByRole('button', { name: 'Cancel upload', exact: true }).click();
      await expect(page.getByRole('textbox', { name: labels.toolbox_video, exact: true })).toBeEnabled();
      await page.getByRole('textbox', { name: labels.toolbox_video, exact: true }).fill(videoPath);
      // A late cancelled response must leave the active replacement upload alone.
      await chooseFile(page, labels.toolbox_video, { name: 'replacement.webm', mimeType: 'video/webm', buffer: fixtureVideoBytes });
      await expect.poll(() => pendingVideos.length).toBe(2);
      const [cancelled, replacement] = pendingVideos;
      try { await cancelled.route.fulfill({ json: videoUpload }); } catch (error) {
        assert.match(error.message, /closed|aborted|already|intercept|invalid/i);
      } finally { cancelled.resolve(); }
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(page.getByRole('textbox', { name: labels.toolbox_video, exact: true })).toHaveValue(videoPath);
      await expect(page.getByRole('button', { name: 'Save settings', exact: true })).toBeDisabled();
      try { await replacement.route.fulfill({ json: videoUpload }); } finally { replacement.resolve(); }
      await expect(page.getByRole('textbox', { name: labels.toolbox_video, exact: true })).toHaveValue(videoUpload.path);
      await expect(page.getByRole('button', { name: 'Save settings', exact: true })).toBeEnabled();

      await page.setViewportSize({ width: 320, height: 640 });
      const chooseImage = page.getByRole('button', { name: `Choose file: Upload ${activeImage}`, exact: true });
      const clearImage = page.getByRole('button', { name: `Clear ${activeImage}`, exact: true });
      await chooseImage.focus();
      await page.keyboard.press('Tab');
      await expect(clearImage).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('textbox', { name: activeImage, exact: true })).toHaveValue('');
      await expect(imagePreview).toHaveCount(0);
      await expect(clearImage).toBeDisabled();
      await expect(clearImage).toHaveAttribute('tabindex', '-1');
      await expect(clearImage).toBeFocused();
      await expect(clearImage).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Tab');
      await expect(page.getByRole('textbox', { name: labels.love_moments_cover, exact: true })).toBeFocused();
      await page.setViewportSize({ width: 1280, height: 900 });
      for (const label of Object.values(labels).filter(label => label !== activeImage)) {
        await page.getByRole('button', { name: `Clear ${label}`, exact: true }).click();
      }
      await page.locator('summary').filter({ hasText: 'Previous appearance settings' }).click();
      const clearOldLogo = page.getByRole('button', { name: 'Clear Site logo', exact: true });
      await expect(clearOldLogo).toHaveAttribute('aria-pressed', 'false');
      await clearOldLogo.click();
      await expect(clearOldLogo).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('button', { name: 'Clear Background image', exact: true }).click();
      await page.getByRole('button', { name: 'Save settings', exact: true }).click();
      await expect.poll(() => saved.length).toBe(3);
      assert.deepEqual(saved[2].media, { ...emptySiteMedia(), ...previousMedia, logo: null });
      await page.goto(`${base}/favorite?tab=friends&lang=en`); await waitForApplication(page);
      await expect(page.locator('.toolbox-video')).toHaveCount(0);
      await expect(page.locator('.blog-site-backdrop')).toHaveCount(0);
      await expect(page.locator('.favorite-banner')).not.toHaveAttribute('style', /__test-media/);
      assert.deepEqual(removedRequests, []); assert.deepEqual(errors, []);
      console.log(`${engine.name()}: common public background and frost, admin isolation, media upload/save/reload, cancellation and clearing passed`);
    } finally {
      for (const pending of pendingVideos) { pending.resolve(); await pending.route.abort().catch(() => {}); }
      await context.close(); await browser.close();
    }
  }
} finally { await server.close(); }
