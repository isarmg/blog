import { expect } from '../dependencies.mjs';

export const unavailable = route => route.fulfill({ status: 503, json: { code: 'service_unavailable', retryable: true } });

export const absent = route => route.fulfill({ status: 404, json: { code: 'not_found', retryable: false } });

export const rounded = /^[1-9]\d*(?:\.\d+)?(?:px|%)$/;

export const curvedSurface = /^path\(evenodd, "M.+Z"\)$/i;

export async function expectCurvedBorderedSurface(surface) {
  await expect(surface).toHaveAttribute('data-public-corner-border', 'shaped');
  const supportsContour = await surface.evaluate(() => CSS.supports(
    'border-shape', 'path("M0 0H1V1Z") border-box path("M0 0H1V1Z") border-box'));
  if (supportsContour) await expect(surface).toHaveCSS('border-shape', /path\("M.+Z"\)/i);
  else await expect(surface).toHaveCSS('border-top-left-radius', rounded);
}
