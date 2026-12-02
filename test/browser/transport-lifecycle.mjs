import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { chromium, firefox, expect } from './dependencies.mjs';
import { preview } from '../tools/assets/test-preview.mjs';
import { pageOf, session, site } from './browser-fixtures.mjs';

// Keep the real HTTP body open after sending headers the Rust API must reject.
// A UI error alone is insufficient: the server must observe request cancellation
// while the page remains open, without waiting for its request timeout.
const assets = await preview();
const assetBase = assets.url.origin;
const pending = new Set();
let opened = 0;
let canceled = 0;
const cases = [
  { page: '/admin?lang=en#new', status: 200, type: 'text/html' },
  { page: '/sort?lang=en', status: 503, type: 'text/html' },
  { page: '/sort?lang=en', status: 200, type: 'application/json', length: 2 * 1024 * 1024 + 1 },
];
let sample;
const fixture = new Map([
  ['/api/v1/auth/session', session],
  ['/api/v1/site', site],
  ['/api/v1/content/labels', []],
  ['/api/v1/labels', []],
]);
const server = createServer((incoming, outgoing) => {
  const url = new URL(incoming.url, assetBase);
  if (url.pathname === '/api/v1/categories') {
    opened += 1;
    pending.add(outgoing);
    const headers = { 'content-type': sample.type, 'cache-control': 'no-store', connection: 'close' };
    if (sample.length) headers['content-length'] = sample.length;
    outgoing.writeHead(sample.status, headers);
    outgoing.write('rejected API response');
    outgoing.once('close', () => {
      pending.delete(outgoing);
      if (!outgoing.writableFinished) canceled += 1;
    });
    return;
  }
  // Serve fixtures over the same connection path as the streamed response.
  // Playwright interception can buffer or delay connection teardown.
  if (url.pathname.startsWith('/api/v1/')) {
    const body = url.pathname === '/api/v1/articles' ? pageOf([], url) : fixture.get(url.pathname);
    outgoing.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' });
    outgoing.end(JSON.stringify(body ?? { code: 'not_found' }));
    return;
  }
  const upstream = request(url, {
    method: incoming.method,
    headers: { ...incoming.headers, host: new URL(assetBase).host },
  }, response => {
    outgoing.writeHead(response.statusCode, response.headers);
    response.pipe(outgoing);
  });
  upstream.on('error', error => outgoing.destroy(error));
  incoming.pipe(upstream);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      for (sample of cases) {
        const page = await browser.newPage({ locale: 'en' });
        try {
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          const expected = opened + 1;
          await page.goto(base + sample.page);
          await expect(page.getByRole('alert').first()).toBeVisible();
          await expect.poll(() => opened).toBe(expected);
          await expect.poll(() => canceled, {
            timeout: 5_000,
            message: `${engine.name()} should close the ${sample.status} ${sample.type} response`,
          }).toBe(expected);
          assert.equal(pending.size, 0, 'rejected headers close the still-streaming response');
          assert.deepEqual(errors, []);
        } finally {
          await page.close();
        }
      }
      console.log(`${engine.name()}: invalid content types and oversized response headers close live HTTP bodies`);
    } finally {
      await browser.close();
    }
  }
} finally {
  for (const response of pending) response.destroy();
  await new Promise(resolve => server.close(resolve));
  await assets.close();
}
