import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageUrl = new URL('../../../src/web/package.json', import.meta.url);
const requireWeb = createRequire(packageUrl);
const web = fileURLToPath(new URL('./', packageUrl));

export async function preview(dist = process.env.BLOG_WEB_DIST) {
  const { preview: serve } = await import(pathToFileURL(requireWeb.resolve('vite')).href);
  const server = await serve({
    root: web,
    ...(dist ? { build: { outDir: resolve(web, dist) } } : {}),
    preview: { host: '127.0.0.1', port: 0, strictPort: true },
    logLevel: 'silent',
  });
  const address = server.httpServer.address();
  if (!address || typeof address === 'string') {
    await server.close();
    throw new Error('Vite preview has no TCP address');
  }
  return {
    url: new URL(`http://127.0.0.1:${address.port}`),
    close: () => server.close(),
  };
}
