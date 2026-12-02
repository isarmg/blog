import assert from "node:assert/strict";
import { expect } from './dependencies.mjs';

const applicationModule = /\/assets\/main-[^/]+\.js(?:\?|$)/u;
const routeModule = /\/assets\/(?:[A-Z][^/]+Page|AdminApp)-[^/]+\.js(?:\?|$)/u;
const routeStylesheet = /\/assets\/(?:PublicPageLayout|AdminApp)-[^/]+\.css(?:\?|$)/u;

// Exercise the application module loader, including recovery by a user action.
// Consumers supply their real built page and any API fixtures it needs.
export async function verifyStartupFailures(browser, url, preparePage = async () => {}, contextOptions = {}) {
  for (const resource of ["module", "route-module", "route-stylesheet", "invalid-module", "missing-root"]) {
    const pattern = resource === "route-module" ? routeModule
      : resource === "route-stylesheet" ? routeStylesheet : applicationModule;
    const context = await browser.newContext({ ...contextOptions, locale: "en-US" });
    try {
      const page = await context.newPage();
      await preparePage(page);
      let documents = 0, intercepted = 0;
      page.on("request", request => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++; });
      const injectFailure = async route => {
        intercepted++;
        if (resource === "missing-root") {
          await page.locator("#root").evaluate(root => root.remove());
          await route.continue();
          return;
        }
        return route.fulfill(resource === "invalid-module"
          ? { status: 200, contentType: "application/javascript", body: "export const = ;" }
          : { status: 503, contentType: "text/plain", body: "resource unavailable fixture" });
      };
      await page.route(pattern, injectFailure);
      await page.goto(url, { waitUntil: "domcontentloaded" });
      const panel = page.locator("#blog-startup-error");
      await expect(panel).toBeVisible({ timeout: 30_000 });
      await expect(panel).toHaveAttribute("role", "alert");
      await expect(panel).toHaveAttribute("data-stage", "runtime");
      await expect(panel).toBeFocused();
      await expect(page.locator("html")).toHaveAttribute("data-blog-startup", "failed");
      assert.equal(await page.locator("html").getAttribute("data-blog-runtime"), null);
      assert.equal(await panel.evaluate(node => getComputedStyle(node).visibility), "visible");
      assert.ok(intercepted > 0, `The ${resource} fault must be injected before startup`);
      const failedRequests = intercepted;
      await page.clock.install();
      await page.clock.runFor(120_000);
      assert.equal(intercepted, failedRequests, "Startup must not retry resources automatically");
      assert.equal(documents, 1, "Startup must not refresh automatically");
      await expect(panel).toHaveCount(1);
      await page.unroute(pattern, injectFailure);
      await page.clock.resume();
      await panel.getByRole("button", { name: "Reload page", exact: true }).focus();
      await panel.getByRole("button", { name: "Reload page", exact: true }).press("Enter");
      await expect(page.locator("html")).toHaveAttribute("data-blog-startup", "ready", { timeout: 30_000 });
      await expect(page.locator("html")).toHaveAttribute("data-blog-runtime", "react");
      await expect(panel).toHaveCount(0);
      assert.equal(documents, 2, "Exactly one explicit retry should reload the page");
      console.log(`${browser.browserType().name()}: ${resource} failure visible; no automatic retries; keyboard reload recovered`);
    } finally { await context.close(); }
  }
}

export async function verifyStartupTimeout(browser, url, preparePage = async () => {}, contextOptions = {}) {
  const context = await browser.newContext({ ...contextOptions, locale: "en-US" });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    const page = await context.newPage();
    await preparePage(page);
    await page.clock.install();
    await page.route(routeModule, async route => { await gate; await route.continue(); });
    await page.goto(url, { waitUntil: "commit" });
    await expect(page.locator("html")).toHaveAttribute("data-blog-startup", "pending", { timeout: 30_000 });
    await page.clock.runFor(30_001);
    await expect(page.locator("#blog-startup-error")).toBeVisible();
    await expect(page.locator("#blog-startup-error")).toHaveAttribute("data-stage", "timeout");
    const lateResponse = page.waitForResponse(routeModule);
    release();
    await (await lateResponse).finished();
    await page.clock.runFor(1_000);
    await expect(page.locator("html")).toHaveAttribute("data-blog-startup", "failed");
    assert.equal(await page.locator("html").getAttribute("data-blog-runtime"), null);
    console.log(`${browser.browserType().name()}: bounded module wait; late completion preserves the visible failure`);
  } finally { release(); await context.close(); }
}

// Font failures and indefinitely pending font downloads must leave a usable app.
export async function verifyDecorativeFonts(browser, url, preparePage = async () => {}, contextOptions = {}) {
  for (const delayed of [false, true]) {
    const context = await browser.newContext({ ...contextOptions, locale: "en-US" });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    try {
      const page = await context.newPage();
      await preparePage(page);
      const fontResponses = [];
      await page.route(/\.woff2(?:\?|$)/u, route => {
        const response = (delayed ? gate : Promise.resolve()).then(() => route.fulfill({
          status: 503, contentType: "text/plain", body: "font unavailable fixture",
        }));
        fontResponses.push(response);
        return response;
      });
      const start = performance.now();
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await expect(page.locator("html")).toHaveAttribute("data-blog-startup", "ready", { timeout: 30_000 });
      await expect(page.locator("html")).toHaveAttribute("data-blog-runtime", "react");
      await expect.poll(() => fontResponses.length).toBeGreaterThan(0);
      assert.equal(await page.locator("body").evaluate(node => getComputedStyle(node).visibility), "visible");
      await expect(page.locator("#root")).not.toBeEmpty();
      await expect(page.locator("#blog-startup-error")).toHaveCount(0);
      await page.clock.install();
      await page.clock.fastForward(31_000);
      await expect(page.locator("html")).toHaveAttribute("data-blog-startup", "ready");
      console.log(`${browser.browserType().name()}: ${delayed ? "pending" : "failed"} fonts do not block visible runtime (${Math.round(performance.now() - start)} ms)`);
      release();
      await page.clock.resume();
      await Promise.all(fontResponses);
    } finally { release(); await context.close(); }
  }
}
