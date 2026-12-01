import { resolve } from 'node:path';
import { chromium } from './dependencies.mjs';
import { article, fixtureImage, mockApi, pageOf, summary } from './browser-fixtures.mjs';
import { preview } from '../tools/assets/test-preview.mjs';

const categories = Array.from({ length: 12 }, (_, index) => ({
  id: index + 1, sort_name: `Category ${index + 1}`, sort_description: 'Collected posts',
  priority: index, article_count: 12,
}));
const sections = [
  { id: 1, title: 'Latest posts', kind: 'latest', sort_id: null, priority: 0, enabled: true },
  { id: 2, title: 'Recommended posts', kind: 'recommended', sort_id: null, priority: 1, enabled: true },
  ...categories.slice(0, 3).map(({ id, sort_name }) => ({
    id: id + 2, title: sort_name, kind: 'category', sort_id: id, priority: id + 1, enabled: true,
  })),
];
const summaries = Array.from({ length: 36 }, (_, index) => ({
  ...summary, id: index + 1, article_title: `第 ${index + 1} 篇记录 · Article title`, article_cover: fixtureImage,
}));
const paragraph = 'Some detailed words about an everyday experience. 整理日常阅读记录与生活故事。'.repeat(3);
const longArticle = { ...article, article_content: Array.from({ length: 240 }, (_, index) =>
  `## Section ${index + 1}\n\n${paragraph}\n\n${paragraph}`).join('\n\n') };
const tasks = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration'];

async function mainThreadTimes(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const values = new Map(metrics.map(({ name, value }) => [name, value]));
  return Object.fromEntries(tasks.map(name => [name, Math.round(values.get(name) * 1000)]));
}

async function measure(browser, server, workload) {
  const page = await browser.newPage({ locale: 'en', viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const home = workload === 'home';
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.addInitScript(() => {
      window.headingRects = 0;
      const original = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function () {
        if (/^H[234]$/.test(this.tagName) && this.id.startsWith('section-')) window.headingRects++;
        return original.call(this);
      };
    });
    await mockApi(page, { authenticated: false });
    if (home) {
      await page.route('**/api/v1/home-sections', route => route.fulfill({ json: sections }));
      await page.route('**/api/v1/categories', route => route.fulfill({ json: categories }));
      await page.route('**/api/v1/articles?*', route =>
        route.fulfill({ json: pageOf(summaries, new URL(route.request().url())) }));
    } else {
      await page.route('**/api/v1/articles/1', route => route.fulfill({ json: longArticle }));
    }

    const started = performance.now();
    await page.goto(new URL(home ? '/?lang=en' : '/article/1?lang=en', server.url).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(home
      ? () => document.querySelectorAll('.article-grid .article-card').length === 30
      : () => document.querySelectorAll('.article-markdown h2').length === 240);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const readyMs = Math.round(performance.now() - started);
    const startupMs = await mainThreadTimes(cdp);
    const scroll = await page.evaluate(async home => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const start = home ? 0 : document.querySelector('.article-markdown').getBoundingClientRect().top + scrollY;
      scrollTo({ top: start, behavior: 'instant' });
      await frame();
      await frame();
      const initialRects = window.headingRects;
      const samples = [];
      let previous = await frame();
      for (let index = 1; index <= 72; index++) {
        scrollTo({ top: start + index * (home ? 28 : 55), behavior: 'instant' });
        const now = await frame();
        samples.push(now - previous);
        previous = now;
      }
      await frame();
      await frame();
      samples.sort((left, right) => left - right);
      return {
        p95FrameMs: Number(samples[Math.ceil(samples.length * 0.95) - 1].toFixed(1)),
        framesOver25ms: samples.filter(ms => ms > 25).length,
        headingRects: window.headingRects - initialRects,
      };
    }, home);
    const completedMs = await mainThreadTimes(cdp);
    const scrollMs = Object.fromEntries(tasks.map(name => [name, completedMs[name] - startupMs[name]]));
    return { workload, readyMs, startupMs, scrollMs, ...scroll };
  } finally { await page.close(); }
}

const [baseline] = process.argv.slice(2);
const builds = baseline ? [['baseline', resolve(baseline)], ['current']] : [['current']];
const browser = await chromium.launch();
try {
  for (const [build, dist] of builds) {
    const server = await preview(dist);
    try {
      for (let sample = 1; sample <= 2; sample++) {
        for (const workload of ['home', 'article']) {
          console.log(JSON.stringify({ build, sample, ...await measure(browser, server, workload) }));
        }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }
