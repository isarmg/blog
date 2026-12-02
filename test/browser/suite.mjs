import { after, before, describe, it } from 'node:test';
import { preview } from '../tools/assets/test-preview.mjs';
import { chromium, firefox } from './dependencies.mjs';

export function browserSuite(name, scenarios) {
  describe(name, () => {
    let server;
    before(async () => { server = await preview(); });
    after(async () => { await server?.close(); });

    for (const engine of [chromium, firefox]) {
      describe(engine.name(), () => {
        let browser;
        before(async () => { browser = await engine.launch(); });
        after(async () => { await browser?.close(); });

        for (const [title, run] of Object.entries(scenarios)) {
          it(title, { timeout: 90_000 }, async () => {
            await run(browser, server.url.origin);
          });
        }
      });
    }
  });
}
