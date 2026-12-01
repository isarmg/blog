import { expect } from './dependencies.mjs';

export async function expectRoundedSurface(locator) {
  await expect.poll(() => locator.evaluate(element =>
    parseFloat(getComputedStyle(element).borderTopLeftRadius),
  )).toBeGreaterThan(0);
}

export function paintedSurfaceColor(locator) {
  return locator.evaluate(element => getComputedStyle(element).backgroundColor);
}
