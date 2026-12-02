import assert from 'node:assert/strict';
import { expect } from '../dependencies.mjs';
import { article, fixtureImage, fixtureImageBytes, mockApi, site } from '../browser-fixtures.mjs';
import { rounded, curvedSurface, expectCurvedBorderedSurface } from './support.mjs';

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

async function publicModals(browser, base) {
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

export const dialogs = {
  'public modals': publicModals,
};
