import { expect } from './dependencies.mjs';

export async function expectSvgCorner(locator, state) {
  await expect(locator).toHaveAttribute('data-xcss-server-corner-state', state);
  const property = state === 'clip' ? 'mask-image' : 'border-image-source';
  await expect(locator).toHaveCSS(property, /^url\(["']?blob:/);
  if (state === 'clip') return;
  const painted = await locator.evaluate(async (element, property) => {
    const value = getComputedStyle(element).getPropertyValue(property);
    const source = /^url\((["']?)(blob:.+)\1\)$/.exec(value)?.[2];
    if (!source) return false;
    const svg = await (await fetch(source)).text();
    return Boolean(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('svg path[d]'));
  }, property);
  expect(painted).toBe(true);
}

// Corner rendering moves an opaque surface background into its SVG border-image.
// Read that actual paint layer; the host background is intentionally transparent.
export async function paintedSurfaceColor(locator) {
  return locator.evaluate(async element => {
    const css = getComputedStyle(element);
    const state = element.getAttribute("data-xcss-server-corner-state");
    if (state !== "paint" && state !== "clip") return css.backgroundColor;
    if (!css.borderImageSlice.split(/\s+/).includes("fill")) {
      throw new Error("Rendered surface has no border-image fill");
    }
    const source = /^url\((["']?)(.*?)\1\)$/.exec(css.borderImageSource)?.[2];
    if (!source?.startsWith("blob:")) {
      throw new Error("Rendered surface has no Blob SVG paint layer");
    }
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("Surface paint image failed to load"));
      image.src = source;
    });
    if (image.naturalWidth < 2 || image.naturalHeight < 2) {
      throw new Error("Surface paint image has no interior");
    }
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    // Copy one interior source pixel, without averaging transparent corner pixels.
    context.drawImage(image, Math.floor(image.naturalWidth / 2), Math.floor(image.naturalHeight / 2), 1, 1, 0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    if (alpha !== 255) throw new Error(`Surface paint is not opaque: ${alpha}`);
    return `rgb(${red}, ${green}, ${blue})`;
  });
}
