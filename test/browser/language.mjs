import assert from 'node:assert/strict';
import { chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';

import { authored, mockApi, schemaPrefixes, session, summary, waitForApplication } from './browser-fixtures.mjs';

const routes = [
  ['/', 'Believe in the power of stories'], ['/search', 'Search articles'], ['/sort', 'Article categories'],
  ['/jotting', 'Journal'], ['/menory', 'Travels'], ['/favorite', 'Toolbox'],
  ['/favorite?tab=friends', 'Toolbox'], ['/favorite?tab=music', 'Toolbox'], ['/travel', 'Photo album'], ['/love', 'Our journey together'],
  ['/message', 'Message wall'], ['/letter', 'Letter'],
  ['/article/1', summary.article_title],
  ...[['dashboard','Overview'],['articles','Articles'],['categories','Categories'],['labels','Tags'],['comments','Comments'],
    ['notes','Notes'],['letter','Letter'],['tree-hole','Message board'],['resources','Files'],['links','Content resources'],
    ['family','Love journal'],['site','Site settings'],['home','Home sections'],['new','Add article'],['edit/1','Edit article']].map(([hash,heading])=>['/admin#'+hash,heading]),
];
const adminEmptyStates = {
  comments: 'No comments yet', resources: 'No files yet',
  'tree-hole': 'No messages yet', notes: 'No notes yet', links: 'No content resources yet',
};

async function checkAdminNavigationFocus(page) {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${base}/admin?lang=en#articles`);
  const navigation = page.getByRole('navigation', { name: 'Administration navigation', exact: true });
  await navigation.getByRole('button', { name: 'Articles', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(navigation.getByRole('button', { name: 'Categories', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const categories = page.getByRole('region', { name: 'Categories', exact: true });
  await expect(categories).toBeFocused();
  await expect(categories).toBeInViewport();
  await page.keyboard.press('Tab');
  await expect(categories.getByRole('textbox', { name: 'Category name', exact: true })).toBeFocused();
  await navigation.getByRole('button', { name: 'Tags', exact: true }).click();
  const tags = page.getByRole('region', { name: 'Tags', exact: true });
  await expect(tags).toBeVisible();
  await expect(tags).not.toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
}

async function checkTaxonomyTables(page) {
  const category = 'M'.repeat(64), tag = 'W'.repeat(32);
  const categoryPath = '**/api/v1/categories', tagsPath = '**/api/v1/content/labels';
  await page.route(categoryPath, route => route.fulfill({ json: [
    { id: 17, sort_name: category, sort_description: null, priority: 0, article_count: 0 },
  ] }));
  await page.route(tagsPath, route => route.fulfill({ json: [
    { id: 43, sort_id: 17, label_name: tag, label_description: null },
  ] }));
  await page.setViewportSize({ width: 320, height: 640 });
  const lists = [
    ['categories', 'Category list', [category]],
    ['labels', 'Tag list', [tag, category]],
  ];
  for (const [path, tableName, names] of lists) {
    await page.goto(`${base}/admin?lang=en#${path}`);
    const table = page.getByRole('table', { name: tableName, exact: true });
    for (const [index, name] of names.entries()) {
      const bounds = await table.getByRole('cell', { name, exact: true }).evaluate(cell => {
        const range = document.createRange();
        range.selectNodeContents(cell.firstElementChild ?? cell);
        const lines = Array.from(range.getClientRects());
        const viewport = cell.closest('.blog-table-scroll').getBoundingClientRect();
        return { lines: lines.length, textRight: Math.max(...lines.map(line => line.right)), viewportRight: viewport.right };
      });
      assert.ok(bounds.lines > 1, `${tableName} wraps an unbroken name`);
      if (index === 0) assert.ok(bounds.textRight <= bounds.viewportRight, `${tableName} shows the full primary name before horizontal scrolling`);
    }
  }
  const tagList = page.getByRole('region', { name: 'Tag list', exact: true });
  const edit = tagList.getByRole('button', { name: 'Edit', exact: true });
  const name = page.getByRole('textbox', { name: 'Tag name', exact: true });
  const cancel = page.getByRole('button', { name: 'Cancel editing', exact: true });
  await tagList.focus();
  await page.keyboard.press('Tab');
  await expect(edit).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(name).toHaveValue(tag);
  await name.fill('Discard this draft');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cancel).toHaveCount(0);
  await expect(name).toHaveValue('');
  await expect(edit).toBeFocused();
  await expect(edit).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Tab');
  await expect(tagList.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.unroute(categoryPath);
  await page.unroute(tagsPath);
}

async function checkOpenSelectAfterResize(page) {
  const pattern = '**/api/v1/categories';
  const categories = Array.from({ length: 30 }, (_, index) => ({
    id: index + 1, sort_name: `Topic ${index + 1}`, sort_description: null, priority: index, article_count: 0,
  }));
  await page.route(pattern, route => route.fulfill({ json: categories }));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`${base}/admin?lang=en#labels`);
  const trigger = page.getByRole('combobox', { name: 'Category', exact: true });
  const panel = page.getByRole('listbox', { name: 'Category', exact: true });
  const last = panel.getByRole('option', { name: 'Topic 30', exact: true });
  await expect(trigger).toBeEnabled();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('option')).toHaveCount(31);
  await page.keyboard.press('End');
  await expect(last).toHaveAttribute('data-active', 'true');
  await page.setViewportSize({ width: 740, height: 250 });
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await expect(last.getByText('Topic 30', { exact: true })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(panel).toHaveCount(0);
  await expect(trigger).toContainText('Topic 30');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.unroute(pattern);
}

async function assertEnglish(page) {
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const body = await page.locator('body').innerText();
  const languageToggle = page.getByRole('button', { name: 'Switch to Chinese', exact: true });
  const hasChineseToggleLabel = await languageToggle.filter({ hasText: /^中文$/ }).count() === 1;
  const attributes = await page.locator('[aria-label],[title],[placeholder],[alt]').evaluateAll(nodes => nodes.flatMap(node => ['aria-label','title','placeholder','alt'].map(name => node.getAttribute(name) || '')).join('\n'));
  const strip = text => [...authored, ...schemaPrefixes].reduce((result, value) => result.replaceAll(value, ''), text);
  assert.doesNotMatch(strip(hasChineseToggleLabel ? body.replace(/^中文$/m, '') : body), /\p{Script=Han}/u, body);
  assert.doesNotMatch(strip(attributes), /\p{Script=Han}/u, attributes);
  const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    overflowing: [...document.querySelectorAll('body *')].filter(element => element.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map(element => ({ tag: element.tagName, class: element.className, right: element.getBoundingClientRect().right })) }));
  assert.ok(layout.scrollWidth <= layout.width, `${page.url()}: ${JSON.stringify(layout)}`);
}

const server = await preview();
const base = server.url.origin;
try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 } });
      const page = await context.newPage(), errors = [], state = { authenticated: true };
      page.on('pageerror', error => errors.push(error.message));
      await mockApi(page, state);
      await page.goto(base + '/?lang=zh-CN');
      await page.getByRole('button', { name: '切换为英文', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Switch to Chinese', exact: true })).toBeVisible();
      for (const [path, heading] of routes) {
        const url = new URL(path, base); url.searchParams.set('lang', 'en');
        await page.goto(url.href);
        await waitForApplication(page);
        const adminPage = url.pathname === '/admin' ? url.hash.slice(1) : '';
        const role = adminPage && adminPage !== 'new' && !adminPage.startsWith('edit/') ? 'region' : 'heading';
        await expect(page.getByRole(role, { name: heading, exact: true }).first()).toBeVisible();
        // Hash navigation can reuse the old document's network-idle state.
        // Wait for the actual successful list result, not just its page region.
        if (adminEmptyStates[adminPage]) {
          await expect(page.locator('.blog-admin-shell .blog-empty')).toHaveText(adminEmptyStates[adminPage]);
          await expect(page.locator('.blog-admin-shell .blog-loading')).toHaveCount(0);
        } else if (['labels', 'home', 'new', 'edit/1'].includes(adminPage)) {
          const home = adminPage === 'home';
          if (home) await page.getByRole('button', { name: 'Add category section', exact: true }).click();
          const name = home ? 'Section 2 category' : 'Category';
          const category = page.getByRole('combobox', { name, exact: true });
          await expect(category).toBeEnabled();
          await category.press('Enter');
          const options = page.getByRole('listbox', { name, exact: true }).getByRole('option');
          await expect(options).toHaveCount(2);
          await expect(options.first()).toHaveAccessibleName('Select a category');
          await expect(options.last()).toHaveAccessibleName('中文分类');
          await category.press('Escape');
          await expect(category).toBeFocused();
          if (home) {
            await page.keyboard.press('Tab');
            await page.keyboard.press('Tab');
            await expect(page.getByRole('button', { name: 'Move section 2 up', exact: true })).toBeFocused();
            await page.keyboard.press('Enter');
            const moveUp = page.getByRole('button', { name: 'Move section 1 up', exact: true });
            await expect(moveUp).toBeFocused();
            await expect(moveUp).toBeDisabled();
            await expect(moveUp).toHaveAttribute('tabindex', '-1');
            await expect(moveUp).toBeInViewport({ ratio: 1 });
            await page.keyboard.press('Enter');
            await expect(page.getByRole('textbox', { name: 'Section 1 title', exact: true })).toHaveValue('New section');
          }
          await expect(page.locator('.blog-admin-shell .blog-loading')).toHaveCount(0);
        }
        assert.equal(await page.getByRole('alert').count(), 0, `${path}: ${await page.getByRole('alert').allTextContents()}`);
        await assertEnglish(page);
      }
      await checkAdminNavigationFocus(page);
      await checkTaxonomyTables(page);
      await page.goto(base + '/article/1?lang=en');
      await expect(page.getByRole('button', { name: 'Copy code', exact: true })).toBeVisible();
      await expect(page.locator('.article-markdown')).toContainText('中文正文');
      await page.getByRole('button', { name: 'Copyright notice', exact: true }).click();
      await assertEnglish(page);
      await page.getByRole('button', { name: 'Close copyright notice', exact: true }).click();
      await checkOpenSelectAfterResize(page);
      await page.goto(base + '/admin?lang=en#categories');
      await page.getByLabel('Category name', { exact: true }).fill('New category');
      await page.getByRole('button', { name: 'Create category', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('The content or state has changed');
      await expect(page.locator('body')).not.toContainText('SECRET');
      await page.goto(base + '/admin?lang=en#home');
      await page.getByLabel('Section 1 title', { exact: true }).fill('');
      await page.getByRole('button', { name: 'Save sections', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('Use 1–32 characters in each section title');
      await page.goto(base + '/?lang=en');
      await page.getByRole('button', { name: 'Switch to Chinese', exact: true }).focus();
      await page.keyboard.press('Tab');
      const theme = page.getByRole('button', { name: /^Switch to (dark|light) mode$/ });
      await expect(theme).toBeFocused();
      await expect(theme).toHaveCSS('outline-style', 'solid');
      await expect(theme).toHaveCSS('outline-color', await theme.evaluate(button => getComputedStyle(button).color));
      await page.keyboard.press('Enter');
      await expect(page.locator('.public-page')).toHaveClass(/theme-dark/);
      await expect(theme).toBeFocused();
      await expect(theme).toHaveCSS('outline-style', 'solid');
      await expect(theme).toHaveCSS('outline-color', await theme.evaluate(button => getComputedStyle(button).color));
      await expect(page.getByRole('button', { name: 'Switch to light mode', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await assertEnglish(page);
      await page.reload();
      await expect(page.locator('.public-page')).toHaveClass(/theme-dark/);
      await page.getByRole('button', { name: 'Switch to Chinese', exact: true }).click();
      await expect(page.getByRole('heading', { name: '相信记录的力量', exact: true })).toBeVisible();
      await page.getByRole('button', { name: '切换到浅色模式', exact: true }).click();
      await expect(page.locator('.public-page')).not.toHaveClass(/theme-dark/);
      await expect(page.getByRole('button', { name: '切换到深色模式', exact: true })).toHaveAttribute('aria-pressed', 'false');
      await context.close();

      const restricted = await browser.newContext({ locale: 'en', viewport: { width: 1280, height: 900 } });
      await restricted.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
      const restrictedPage = await restricted.newPage(), restrictedState = { authenticated: false };
      await mockApi(restrictedPage, restrictedState);
      await restrictedPage.goto(base + '/?lang=zh-CN');
      await restrictedPage.locator('.public-header nav > a[href="/sort?lang=zh-CN"]').click();
      await expect(restrictedPage).toHaveURL(/\/sort\?lang=zh-CN/);
      await expect(restrictedPage.getByRole('heading', { name: '文章分类', exact: true })).toBeVisible();
      await restrictedPage.goto(base + '/admin?lang=zh-CN');
      await restrictedPage.getByLabel('用户名', { exact: true }).fill('admin');
      await restrictedPage.getByLabel('密码', { exact: true }).fill('valid-password');
      await restrictedPage.getByRole('button', { name: '登录', exact: true }).click();
      await expect(restrictedPage).toHaveURL(/\/admin\?lang=zh-CN#articles$/);
      await restrictedPage.reload();
      await expect(restrictedPage.getByRole('region', { name: '文章管理', exact: true })).toBeVisible();
      await restrictedPage.getByRole('link', { name: '返回网站', exact: true }).click();
      await expect(restrictedPage).toHaveURL(/lang=zh-CN/);
      await expect(restrictedPage.getByRole('heading', { name: '相信记录的力量', exact: true })).toBeVisible();

      await restricted.route('**/api/v1/auth/session', route => route.fulfill({ json: session }));
      await restrictedPage.setViewportSize({ width: 320, height: 640 });
      await restrictedPage.goto(base + '/admin?lang=zh-CN#dashboard');
      const shortcut = restrictedPage.getByRole('navigation', { name: '内容管理', exact: true })
        .getByRole('link', { name: '分类管理', exact: true });
      // Open the rendered link in a new tab independently of browser click preferences.
      await shortcut.evaluate(node => { node.target = '_blank'; });
      const [shortcutTab] = await Promise.all([
        restricted.waitForEvent('page'),
        shortcut.click(),
      ]);
      await shortcutTab.bringToFront();
      await shortcutTab.waitForURL(`${base}/admin?lang=zh-CN#categories`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await waitForApplication(shortcutTab);
      await expect(shortcutTab.getByRole('region', { name: '分类管理', exact: true })).toBeVisible();
      await expect(shortcutTab.locator('html')).toHaveAttribute('lang', 'zh-CN');
      await expect(restrictedPage).toHaveURL(/\/admin\?lang=zh-CN#dashboard$/);
      await shortcutTab.close();
      await restricted.close();
      assert.deepEqual(errors, []);
      console.log(`${engine.name()}: bilingual public/admin routes, error text, authored content, and restricted storage passed`);
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
