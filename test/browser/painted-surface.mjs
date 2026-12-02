import { expect } from './dependencies.mjs';

export async function expectRoundedSurface(locator) {
  await expect(locator).toHaveCSS('clip-path', /^path\((?:evenodd, )?"M.+Z"\)$/i);
  await expect(locator).toHaveCSS('border-top-left-radius', '0px');
}

export function paintedSurfaceColor(locator) {
  return locator.evaluate(element => getComputedStyle(element).backgroundColor);
}
