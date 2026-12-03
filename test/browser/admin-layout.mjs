import assert from 'node:assert/strict';
import { AxeBuilder, chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { mockApi, waitForApplication } from './browser-fixtures.mjs';
import { paintedSurfaceColor } from './painted-surface.mjs';

const server = await preview();
const adminUrl = new URL('/admin?lang=en', server.url).href;
const widths = [1895, 1500, 1895, 1280, 1500, 320, 390, 1895];

function navigation(page) {
  return page.getByRole('navigation', { name: 'Administration navigation', exact: true });
}

async function checkResponsiveHeader(page, selected) {
  const menu = navigation(page);
  const current = menu.locator('[aria-current="page"]');
  await expect(menu).toHaveCSS('flex-wrap', 'wrap');
  await expect(current).toHaveCSS('clip-path', 'none');
  const route = page.url();
  await page.evaluate(() => document.fonts.ready);
  const samples = [];
  const tolerance = 0.5;
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    // Chromium can report the new viewport before applying media-query styles.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page).toHaveURL(route);
    await expect(current).toHaveText(selected);
    const layout = await menu.evaluate((node, tolerance) => {
      const header = node.closest('header');
      const slot = header.querySelector('.blog-header-navigation-slot');
      const brand = slot.querySelector('.blog-product-identity');
      const brandNavigation = slot.querySelector('.blog-header-brand-navigation');
      const actions = header.querySelector('.blog-header-actions');
      const navigationBounds = node.getBoundingClientRect();
      const headerBounds = header.getBoundingClientRect();
      const slotBounds = slot.getBoundingClientRect();
      const brandBounds = brand.getBoundingClientRect();
      const actionsBounds = actions.getBoundingClientRect();
      const actionButtons = [...actions.querySelectorAll('a[href],button')].map(control => control.getBoundingClientRect());
      const items = [...node.querySelectorAll('button')];
      const itemBounds = items.map(button => button.getBoundingClientRect());
      const first = itemBounds[0];
      const center = rect => rect.top + rect.height / 2;
      const textBounds = element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect();
      };
      const innerWrap = navigationBounds.top >= brandBounds.bottom - tolerance;
      const wrapGap = parseFloat(getComputedStyle(brandNavigation).rowGap) || 0;
      const wrapShift = innerWrap ? brandBounds.height + wrapGap : 0;
      const actionCenter = actionButtons.length ? center(actionButtons[0]) : null;
      const visibleRows = new Set(itemBounds.map(bounds => Math.round(bounds.top))).size;
      return {
        documentWidth: document.documentElement.scrollWidth,
        headerPosition: getComputedStyle(header).position,
        controlsFit: [...itemBounds, ...actionButtons].every(rect => {
          return rect.left >= headerBounds.left - tolerance && rect.right <= headerBounds.right + tolerance &&
            rect.top >= headerBounds.top - tolerance && rect.bottom <= headerBounds.bottom + tolerance;
        }),
        rows: visibleRows,
        actionRows: new Set(actionButtons.map(bounds => Math.round(bounds.top))).size,
        menuLabelsFit: items.every(button => {
          const range = document.createRange();
          range.selectNodeContents(button);
          return range.getClientRects().length === 1 &&
            range.getBoundingClientRect().width <= button.clientWidth;
        }),
        innerWrap,
        firstRowHeight: first.height,
        navigationPosition: navigationBounds.top - brandBounds.top - wrapShift,
        firstButtonOffset: first.top - navigationBounds.top,
        sameHeaderRow: actionsBounds.top < slotBounds.bottom - tolerance,
        actionsAfterNavigation: actionsBounds.top >= slotBounds.bottom - tolerance,
        brandAlignment: center(brandBounds) - center(first),
        actionAlignment: actionCenter === null ? null : actionCenter - center(innerWrap ? brandBounds : first),
        firstActionOffset: actionCenter === null ? null : actionCenter - headerBounds.top,
        actionsAligned: actionButtons.every(button => {
          const row = actionButtons.find(candidate => Math.min(candidate.bottom, button.bottom) - Math.max(candidate.top, button.top) > tolerance);
          return row && Math.abs(center(row) - center(button)) <= tolerance;
        }),
        anchor: {
          brandTop: brandBounds.top - headerBounds.top,
          brandTextTop: textBounds(brand.querySelector('strong')).top - headerBounds.top,
          firstButtonTop: first.top - wrapShift - headerBounds.top,
          firstTextTop: textBounds(items[0]).top - wrapShift - headerBounds.top,
        },
      };
    }, tolerance);
    const diagnostic = `${selected} at ${width}px: ${JSON.stringify(layout)}`;
    assert.equal(layout.documentWidth, width, `Page fits the viewport: ${diagnostic}`);
    assert.ok(['static', 'relative'].includes(layout.headerPosition), `Header stays in flow: ${diagnostic}`);
    assert.ok(layout.controlsFit, `Header controls fit: ${diagnostic}`);
    assert.ok(layout.menuLabelsFit, `Navigation wraps between buttons: ${diagnostic}`);
    if (width === 320) assert.equal(layout.actionRows, 1, `Actions fit one row: ${diagnostic}`);
    assert.ok(Math.abs(layout.firstRowHeight - 36) <= tolerance, `Menu row is 36px: ${diagnostic}`);
    assert.ok(Math.abs(layout.navigationPosition) <= tolerance, `Navigation starts alongside or just under the brand: ${diagnostic}`);
    assert.ok(Math.abs(layout.firstButtonOffset) <= tolerance, `First button starts at the navigation edge: ${diagnostic}`);
    if (!layout.innerWrap) assert.ok(Math.abs(layout.brandAlignment) <= tolerance, `Brand aligns with the first navigation row: ${diagnostic}`);
    if (layout.sameHeaderRow) {
      assert.ok(layout.actionAlignment !== null && Math.abs(layout.actionAlignment) <= tolerance,
        `Actions align with the first header row: ${diagnostic}`);
    } else {
      assert.ok(layout.actionsAfterNavigation, `Wrapped actions follow the navigation: ${diagnostic}`);
    }
    assert.ok(layout.actionsAligned, `Action controls share their row center: ${diagnostic}`);
    samples.push({ width, ...layout });
  }
  assert.ok(samples.some(sample => sample.rows === 1), 'Exercises a single menu row');
  assert.ok(samples.some(sample => sample.rows === 2), 'Exercises the transition to two menu rows');
  assert.ok(samples.some(sample => sample.width === 320 && sample.innerWrap), 'Exercises the mobile brand and menu wrap');
  const reference = samples[0];
  for (const { anchor, width, sameHeaderRow, firstActionOffset } of samples) {
    for (const [name, position] of Object.entries(anchor)) {
      assert.ok(Math.abs(reference.anchor[name] - position) <= tolerance,
        `${selected} ${name} shifts at ${width}px: ${reference.anchor[name]} → ${position}`);
    }
    if (sameHeaderRow) assert.ok(Math.abs(firstActionOffset - reference.firstActionOffset) <= tolerance,
      `${selected} first action shifts when the menu wraps at ${width}px`);
  }
  await page.setViewportSize({ width: 320, height: 900 });
  const last = menu.getByRole('button').last();
  await last.focus();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.99 });
  assert.equal(await menu.evaluate(node => node.scrollLeft), 0, 'Wrapped links stay in the document flow');
  await page.setViewportSize({ width: 1895, height: 900 });
}

async function checkAccessibility(page) {
  await page.evaluate(() => document.fonts.ready);
  const { violations, passes } = await new AxeBuilder({ page }).include('.blog-admin-shell')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  assert.ok(passes.length > 0, `Axe checked the administration shell on ${page.url()}`);
  assert.deepEqual(violations.map(item => ({
    id: item.id, nodes: item.nodes.map(node => node.target),
  })), [], page.url());
}

async function checkDashboardPanel(page) {
  const panel = page.locator('.dashboard-panels .blog-content-panel').first();
  await expect(panel).toHaveCSS('clip-path', /^path\(evenodd,/);
  await expect(panel).toHaveCSS('border-top-left-radius', '0px');
  const color = await panel.evaluate(node => {
    const sample = document.createElement('span');
    sample.style.backgroundColor = 'var(--blog-bg-panel)';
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
  const content = editor.getByRole('textbox', { name: 'Markdown content', exact: true });
  await expect(content).toBeVisible();
  const title = editor.getByRole('textbox', { name: 'Title', exact: true });
  await expect(content).toHaveCSS('font-size', await title.evaluate(node => getComputedStyle(node).fontSize));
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

async function checkSelectionStyles(page) {
  async function checkFieldFrame(control) {
    await expect(control).toHaveCSS('outline-style', 'none');
    await expect(control).toHaveCSS('border-width', '1px');
    await expect(control).toHaveCSS('border-style', 'solid');
    await expect(control).toHaveCSS('border-radius', '8px');
    await expect(control).toHaveCSS('clip-path', 'none');
    await expect(control).toHaveCSS('border-image-source', 'none');
  }
  async function checkFocusedField(control, color) {
    await expect(control).toBeFocused();
    await checkFieldFrame(control);
    await expect(control).toHaveCSS('border-color', color);
  }
  async function checkFocus(control, color) {
    await control.focus();
    await expect(control).toBeFocused();
    await expect(control).toHaveCSS('outline-style', 'solid');
    await expect(control).toHaveCSS('outline-width', '1px');
    await expect(control).toHaveCSS('outline-color', color);
  }

  await page.goto(adminUrl + '#articles');
  const current = navigation(page).locator('[aria-current="page"]');
  const articles = page.getByRole('region', { name: 'Articles', exact: true });
  await current.click();
  await expect(current).toHaveCSS('text-decoration-line', 'underline');
  await expect(current).toHaveCSS('outline-style', 'none');
  await expect(current).toHaveCSS('border-top-width', '0px');
  await page.keyboard.press('Tab');
  const lightFocus = 'rgb(31, 31, 31)';
  await checkFocus(current, lightFocus);
  await checkFocus(articles.locator('.blog-table-scroll button').first(), lightFocus);

  await page.goto(adminUrl + '#new');
  const editor = page.getByRole('region', { name: 'Add article', exact: true });
  const title = editor.getByRole('textbox', { name: 'Title', exact: true });
  const content = editor.getByRole('textbox', { name: 'Markdown content', exact: true });
  const category = editor.getByRole('combobox', { name: 'Category', exact: true });
  const recommended = editor.getByRole('checkbox', { name: 'Recommended', exact: true });
  const submit = editor.locator('button[type="submit"]');
  await title.waitFor({ state: 'visible' });
  for (const control of [title, content, category]) {
    await checkFieldFrame(control);
  }
  await expect(submit).toHaveCSS('border-image-source', 'none');
  await page.keyboard.press('Tab');
  await title.click();
  await checkFocusedField(title, lightFocus);
  await page.keyboard.press('Tab');
  await checkFocusedField(category, lightFocus);
  await content.focus();
  await checkFocusedField(content, lightFocus);
  for (const control of [recommended, submit]) {
    await checkFocus(control, lightFocus);
  }
  await recommended.press('Space');
  await expect(recommended).toBeChecked();
  await checkFocus(recommended, lightFocus);

  await category.press('End');
  await expect(category).toHaveAttribute('aria-expanded', 'true');
  await checkFocusedField(category, lightFocus);
  const listbox = editor.getByRole('listbox', { name: 'Category', exact: true });
  const option = listbox.getByRole('option', { name: '中文分类', exact: true });
  await expect(option).toHaveAttribute('data-active', 'true');
  await expect(option).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(option).toHaveCSS('border-top-width', '0px');
  await category.press('Enter');
  await expect(category).toContainText('中文分类');
  await category.press('ArrowDown');
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await expect(option).toHaveCSS('outline-style', 'none');
  await category.press('Escape');

  await editor.getByRole('button', { name: 'Preview content', exact: true }).click();
  const preview = editor.getByRole('button', { name: 'Hide preview', exact: true });
  await expect(preview).toHaveAttribute('aria-expanded', 'true');
  await expect(preview).toHaveCSS('outline-style', 'none');
  await expect(preview).toHaveCSS('border-top-width', '0px');

  await page.getByRole('button', { name: 'Switch to dark mode', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const theme = page.getByRole('button', { name: 'Switch to light mode', exact: true });
  await expect(theme).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Tab');
  const darkFocus = 'rgb(237, 242, 244)';
  for (const control of [category, title, content]) {
    await control.focus();
    await checkFocusedField(control, darkFocus);
  }
  for (const control of [theme, recommended, submit, preview]) {
    await checkFocus(control, darkFocus);
  }

  await page.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
  await page.goto(adminUrl + '#letter');
  const letter = page.getByRole('region', { name: 'Letter', exact: true });
  await letter.getByLabel('Recipient', { exact: true }).click();
  await checkFocusedField(letter.getByLabel('Recipient', { exact: true }), lightFocus);
  await page.keyboard.press('Tab');
  await checkFocusedField(letter.getByLabel('Sender', { exact: true }), lightFocus);
  await page.keyboard.press('Tab');
  await checkFocusedField(letter.getByLabel('Letter content', { exact: true }), lightFocus);

  await page.goto(adminUrl + '#labels');
  const tags = page.getByRole('region', { name: 'Tags', exact: true });
  const tagForm = tags.locator('form');
  const tagCategory = tags.getByRole('combobox', { name: 'Category', exact: true });
  const tagName = tags.getByLabel('Tag name', { exact: true });
  const tagDescription = tags.getByLabel('Tag description', { exact: true });
  await expect(tagCategory).toBeEnabled();
  await expect(tagForm.getByText('Category', { exact: true })).toHaveCount(0);
  await expect(tagName).toHaveAttribute('placeholder', 'Tag name');
  await expect(tagDescription).toHaveAttribute('placeholder', 'Tag description');
  const tagFormLayout = () => tagForm.evaluate(form => {
    const centers = [...form.querySelectorAll('[role="combobox"], input, button[type="submit"]')]
      .map(control => {
        const { top, height } = control.getBoundingClientRect();
        return top + height / 2;
      });
    return {
      sameRow: centers.length === 4 && Math.max(...centers) - Math.min(...centers) < 1,
      scrollsWithinForm: form.scrollWidth > form.clientWidth,
      pageFits: document.documentElement.scrollWidth === innerWidth,
    };
  });
  await expect.poll(tagFormLayout).toEqual({ sameRow: true, scrollsWithinForm: false, pageFits: true });
  for (const control of [tagCategory, tagName, tagDescription]) await checkFieldFrame(control);
  await tagCategory.click();
  await expect(tagCategory).toHaveAttribute('aria-expanded', 'true');
  await tags.getByRole('option', { name: '中文分类', exact: true }).click();
  await expect(tagCategory).toContainText('中文分类');
  await checkFocusedField(tagCategory, lightFocus);
  await tagName.click();
  await checkFocusedField(tagName, lightFocus);
  await page.keyboard.press('Tab');
  await checkFocusedField(tagDescription, lightFocus);
  await page.setViewportSize({ width: 320, height: 900 });
  await expect.poll(tagFormLayout).toEqual({ sameRow: true, scrollsWithinForm: true, pageFits: true });
  await tagName.focus();
  await page.keyboard.press('Tab');
  await expect(tagDescription).toBeFocused();
  await expect(tagDescription).toBeInViewport({ ratio: 0.99 });
}

async function checkShortLogin(browser) {
  const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
  try {
    await mockApi(page, { authenticated: false });
    await page.goto(adminUrl);
    const card = page.locator('.blog-auth-card');
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS('clip-path', /^path\("M/);
    await expect(card.locator('input').first()).toHaveCSS('font-size', '16px');
    const controls = await page.locator('.blog-auth-language').boundingBox();
    const cardBox = await card.boundingBox();
    assert.ok(controls.y + controls.height < cardBox.y, 'Display controls leave space above the short login card');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);

    const submit = card.getByRole('button', { name: 'Sign in', exact: true });
    const username = card.getByLabel('Username', { exact: true });
    const password = card.getByLabel('Password', { exact: true });
    for (const input of [username, password]) {
      await expect(input).toHaveCSS('clip-path', 'none');
      await expect(input).toHaveCSS('border-radius', '8px');
      await expect(input).toHaveCSS('border-width', '1px');
    }
    const [submitBox, usernameBox] = await Promise.all([submit.boundingBox(), username.boundingBox()]);
    assert.ok(Math.abs(submitBox.x - usernameBox.x) <= 1 && submitBox.width < usernameBox.width,
      'The compact sign-in action aligns with the start of the inputs');
    const passwordLabel = await card.locator('label:has([name="password"]) > span').boundingBox();
    assert.ok(passwordLabel.y >= usernameBox.y + usernameBox.height + 8, 'Fields have space between groups');

    const background = () => submit.evaluate(button => getComputedStyle(button).backgroundColor);
    const idle = await background();
    await submit.hover();
    const hover = await background();
    assert.notEqual(hover, idle, 'The sign-in action gives feedback on hover');
    await page.mouse.down();
    try {
      assert.notEqual(await background(), hover, 'The sign-in action gives distinct pressed feedback');
    } finally {
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }

    const restingBorder = await username.evaluate(input => getComputedStyle(input).borderBottomColor);
    await password.press('Shift+Tab');
    await expect(username).toBeFocused();
    await expect(username).toHaveCSS('outline-style', 'none');
    await expect.poll(() => username.evaluate(input => getComputedStyle(input).borderBottomColor)).not.toBe(restingBorder);
  } finally {
    await page.close();
  }
}

async function checkAccountLayout(page) {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(adminUrl + '#account');
  const panel = page.locator('.blog-account-page > .blog-content-panel');
  await expect(panel.getByLabel('Username', { exact: true })).toBeVisible();
  const offset = await panel.evaluate(card => {
    const panelBounds = card.getBoundingClientRect();
    const pageBounds = card.parentElement.getBoundingClientRect();
    return (panelBounds.left + panelBounds.right - pageBounds.left - pageBounds.right) / 2;
  });
  assert.ok(Math.abs(offset) <= 1, `Account card center differs by ${offset}px`);
}

async function checkArticleTableInsets(page, { narrow = false } = {}) {
  const table = page.getByRole('table', { name: 'Article list', exact: true });
  await expect(table.getByRole('columnheader', { name: 'Title', exact: true })).toBeVisible();
  await expect(table.locator('tbody tr').first()).toBeVisible();
  await expect(table.getByRole('columnheader').first()).toHaveText('ID');
  const firstRow = table.locator('tbody tr').first();
  await expect(firstRow.locator('td').nth(0)).toHaveText(/^#?\d+$/);
  await expect(firstRow.locator('td').nth(1)).not.toContainText(/#\d+/);
  const geometry = await table.evaluate(element => {
    const rows = [...element.rows];
    const scrollport = element.closest('.blog-table-scroll');
    const workspace = element.closest('.admin-content-page');
    return {
      start: Math.min(...rows.map(row => parseFloat(getComputedStyle(row.cells[0]).paddingInlineStart))),
      end: Math.min(...rows.map(row => parseFloat(getComputedStyle(row.cells[row.cells.length - 1]).paddingInlineEnd))),
      scrollable: scrollport.scrollWidth > scrollport.clientWidth,
      pageFits: document.documentElement.scrollWidth <= innerWidth,
      widthDifference: workspace.getBoundingClientRect().width - scrollport.getBoundingClientRect().width,
    };
  });
  assert.ok(geometry.start >= 16 && geometry.end >= 16, `The table has breathing room at both edges: ${JSON.stringify(geometry)}`);
  assert.ok(geometry.pageFits, 'The scrollport contains wide rows within the page');
  assert.ok(Math.abs(geometry.widthDifference) <= 1, 'The article list fills the workspace width');
  if (narrow) assert.ok(geometry.scrollable, 'Narrow tables remain horizontally scrollable');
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
      const dashboardPanel = page.locator('.dashboard-panels .blog-content-panel').first();
      await page.emulateMedia({ forcedColors: 'active' });
      await expect(dashboardPanel).toHaveCSS('clip-path', 'none');
      await expect(dashboardPanel).toHaveCSS('border-top-style', 'solid');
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
      await checkArticleTableInsets(page);
      await page.setViewportSize({ width: 320, height: 900 });
      await checkArticleTableInsets(page, { narrow: true });
      await checkEditorHistory(page);
      await checkAccountLayout(page);
      await checkSelectionStyles(page);
      await checkShortLogin(browser);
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
