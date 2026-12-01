import type { ServerCornerGeometry } from "@xcss/web/admin-ui/server-corners";
import type { RefCallback } from "react";

type PrepareCorner = (width: number, height: number) => (() => void) | undefined;
const targets = new WeakMap<Element, PrepareCorner>();
let observer: ResizeObserver | undefined;

export function observeCornerBox(element: HTMLElement, prepare: PrepareCorner) {
  if (!CSS.supports("clip-path", 'path(evenodd, "M0 0H1V1Z")')) return;
  const corners = observer ??= new ResizeObserver(entries => {
    // Read all changed boxes before updating any paths.
    const updates: (() => void)[] = [];
    for (const { target, borderBoxSize: [box] } of entries) {
      const prepare = targets.get(target);
      if (prepare && box && box.inlineSize > 0 && box.blockSize > 0) {
        const update = prepare(box.inlineSize, box.blockSize);
        if (update) updates.push(update);
      }
    }
    for (const update of updates) update();
  });
  targets.set(element, prepare);
  corners.observe(element, { box: "border-box" });
  return () => {
    corners.unobserve(element);
    targets.delete(element);
  };
}

function clipCornerSurface({ width, height, corners }: ServerCornerGeometry) {
  // Trim only the corners so shadows, focus rings, and positioned children can extend outside.
  const vertices = [[width, 0], [width, height], [0, height], [0, 0]];
  const cuts = corners.map(({ points }, index) => {
    const [x, y] = vertices[index];
    const arc = points.map(point => `L${point.x.toFixed(6)} ${point.y.toFixed(6)}`).join("");
    return `M${x} ${y}${arc}Z`;
  }).join("");
  return `path(evenodd, "M-96 -96H${width + 96}V${height + 96}H-96Z${cuts}")`;
}

export function createCornerRef(
  scope: "public" | "admin",
  role: string,
  createGeometry: (width: number, height: number) => ServerCornerGeometry,
): RefCallback<HTMLElement> {
  const attribute = `data-${scope}-corner`;
  const clipProperty = `--${scope}-corner-clip`;
  const radiusProperty = `--${scope}-corner-radius`;
  return element => {
    if (!element) return;
    const release = observeCornerBox(element, (width, height) => {
      const geometry = createGeometry(width, height);
      const clip = role === "photo" ? `path("${geometry.path}")` : clipCornerSurface(geometry);
      return () => {
        element.style.setProperty(clipProperty, clip);
        element.style.setProperty(radiusProperty, `${geometry.extent / 2}px`);
        element.setAttribute(attribute, role);
      };
    });
    if (!release) return;
    return () => {
      release();
      element.removeAttribute(attribute);
      element.style.removeProperty(clipProperty);
      element.style.removeProperty(radiusProperty);
    };
  };
}
