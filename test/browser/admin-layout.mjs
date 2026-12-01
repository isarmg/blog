import assert from 'node:assert/strict';
import { AxeBuilder, chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { mockApi, waitForApplication } from './browser-fixtures.mjs';
import { expectRoundedSurface, paintedSurfaceColor } from './painted-surface.mjs';

const server = await preview();
const adminUrl = new URL('/admin?lang=en', server.url).href;
const widths = [1895, 1280, 390, 320, 1895];

function navigation(page) {
  return page.getByRole('navigation', { name: 'Administration navigation', exact: true });
}

async function checkResponsiveHeader(page, selected) {
  const menu = navigation(page);
  const current = menu.locator('[aria-current="page"]');
  await expect(current).toHaveCSS('border-top-left-radius', '8px');
  await expect(current).toHaveCSS('clip-path', 'none');
  const route = page.url();
  await page.evaluate(() => document.fonts.ready);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page).toHaveURL(route);
    await expect(current).toHaveText(selected);
    const layout = await menu.evaluate(node => {
      const header = node.closest('header');
      const bounds = header.getBoundingClientRect();
      const menuBounds = node.getBoundingClientRect();
      const controls = [...header.querySelectorAll('a[href], button')]
        .filter(control => !node.contains(control) && control.getClientRects().length > 0);
      return {
        documentWidth: document.documentElement.scrollWidth,
        headerHeight: bounds.height,
        controlsFit: [menuBounds, ...controls.map(control => control.getBoundingClientRect())].every(rect => {
          return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 &&
            rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
        }),
        rows: new Set([...node.querySelectorAll('button')].map(button =>
          Math.round(button.getBoundingClientRect().top))).size,
      };
    });
    assert.equal(layout.documentWidth, width, `${selected} fits the viewport at ${width}px`);
    assert.ok(layout.controlsFit, `${selected} header controls fit at ${width}px`);
    assert.equal(layout.rows, 1, `${selected} navigation uses one row at ${width}px`);
    assert.ok(layout.headerHeight <= 160, `${selected} header leaves room for content at ${width}px`);
  }
  await page.setViewportSize({ width: 320, height: 900 });
  const last = menu.getByRole('button').last();
  await last.focus();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.99 });
  assert.ok(await menu.evaluate(node => node.scrollLeft > 0), 'Focusing the last item scrolls the menu');
  await page.setViewportSize({ width: 1895, height: 900 });
}

async function checkAccessibility(page) {
  await page.evaluate(() => document.fonts.ready);
  const { violations, passes } = await new AxeBuilder({ page }).include('.xcss-admin-shell')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  assert.ok(passes.length > 0, `Axe checked the administration shell on ${page.url()}`);
  assert.deepEqual(violations.map(item => ({
    id: item.id, nodes: item.nodes.map(node => node.target),
  })), [], page.url());
}

async function checkDashboardPanel(page) {
  const panel = page.locator('.xocs-dashboard-sections .xcss-content-panel').first();
  await expectRoundedSurface(panel);
  await expect(panel).toHaveCSS('clip-path', /^path\(/);
  const color = await panel.evaluate(node => {
    const sample = document.createElement('span');
    sample.style.backgroundColor = 'var(--xcss-bg-panel)';
    node.append(sample);
    const value = getComputedStyle(sample).backgroundColor;
    sample.remove();
    return value;
  });
  await expect.poll(() => paintedSurfaceColor(panel)).toBe(color);
}

async function checkDashboardRetry(page) {
  let unavailable = true;
  await page.route('**/api/v1/content/statistics', route => unavailable
    ? route.fulfill({ status: 503, json: { code: 'unavailable', retryable: true } })
    : route.fulfill({ json: { articles: 1, comments: 2, members: 3, categories: 4 } }));
  await page.goto(adminUrl + '#dashboard');
  const overview = page.getByRole('region', { name: 'Overview', exact: true });
  const failure = overview.getByRole('alert');
  await expect(failure).toContainText('Unable to load statistics');
  unavailable = false;
  await overview.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
  const table = overview.getByRole('table', { name: 'Site statistics', exact: true });
  await expect(table.getByRole('rowheader')).toHaveText(['Articles', 'Comments', 'Users', 'Categories']);
  await expect(table.getByRole('cell')).toHaveText(['1', '2', '3', '4']);
  await expect(failure).toHaveCount(0);
}

async function checkEditorHistory(page) {
  await page.goto(adminUrl + '#new');
  const editor = page.getByRole('region', { name: 'Add article', exact: true });
  const selected = navigation(page).locator('[aria-current="page"]');
  await expect(editor.getByRole('textbox', { name: 'Markdown content', exact: true })).toBeVisible();
  await expect(selected).toHaveText('Articles');
  await checkAccessibility(page);

  await editor.getByRole('button', { name: 'Cancel', exact: true }).first().click();
  await expect(page).toHaveURL(adminUrl + '#articles');
  await expect(page.getByRole('region', { name: 'Articles', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(adminUrl + '#new');
  await expect(editor.getByRole('textbox', { name: 'Markdown content', exact: true })).toBeVisible();
  await expect(selected).toHaveText('Articles');
}

try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      // Axe requires an explicit context.
      const context = await browser.newContext({
        locale: 'en', colorScheme: 'light', reducedMotion: 'reduce', viewport: { width: 390, height: 900 },
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await mockApi(page, { authenticated: true });

      await checkDashboardRetry(page);
      await checkResponsiveHeader(page, 'Overview');
      await page.setViewportSize({ width: 390, height: 900 });
      await checkDashboardPanel(page);
      await checkAccessibility(page);
      const dashboardPanel = page.locator('.xocs-dashboard-sections .xcss-content-panel').first();
      await page.emulateMedia({ forcedColors: 'active' });
      await expect(dashboardPanel).toHaveCSS('clip-path', 'none');
      await expectRoundedSurface(dashboardPanel);
      await page.emulateMedia({ forcedColors: 'none' });
      await page.getByRole('button', { name: 'Switch to dark mode', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await checkDashboardPanel(page);
      await checkAccessibility(page);

      await page.setViewportSize({ width: 320, height: 900 });
      await page.goto(adminUrl + '#categories');
      await expect(page.getByRole('textbox', { name: 'Category name', exact: true })).toBeVisible();
      await checkAccessibility(page);
      await page.setViewportSize({ width: 390, height: 900 });
      await page.goto(adminUrl + '#site');
      await expect(page.getByRole('textbox', { name: 'Site name', exact: true })).toBeVisible();
      await checkAccessibility(page);

      await page.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.goto(adminUrl + '#articles');
      await waitForApplication(page);
      await expect(page.getByRole('region', { name: 'Articles', exact: true })).toBeVisible();
      await checkResponsiveHeader(page, 'Articles');
      await page.setViewportSize({ width: 320, height: 900 });
      await checkEditorHistory(page);
      assert.deepEqual(errors, []);
      console.log(`${engine.name()}: administration header resize, dashboard retry and themes, editor history, and scoped Axe checks passed`);
      await context.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
