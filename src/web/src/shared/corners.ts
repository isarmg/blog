import type { ServerCornerGeometry } from "./surface-geometry";

type PrepareCorner = (width: number, height: number) => (() => void) | undefined;
const targets = new WeakMap<Element, PrepareCorner>();
let observer: ResizeObserver | undefined;

export function uniformSolidBorder(style: CSSStyleDeclaration) {
  const color = style.borderTopColor;
  const width = ["top", "right", "bottom", "left"].every(side =>
    style.getPropertyValue(`border-${side}-style`) === "solid" &&
    style.getPropertyValue(`border-${side}-width`) === style.borderTopWidth &&
    style.getPropertyValue(`border-${side}-color`) === color
  ) ? Number.parseFloat(style.borderTopWidth) : 0;
  return { width, color };
}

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

export function clipCornerSurface({ width, height, corners }: ServerCornerGeometry) {
  // Trim only the corners so shadows, focus rings, and positioned children can extend outside.
  const vertices = [[width, 0], [width, height], [0, height], [0, 0]];
  const cuts = corners.map(({ points }, index) => {
    const [x, y] = vertices[index];
    const arc = points.map(point => `L${point.x.toFixed(6)} ${point.y.toFixed(6)}`).join("");
    return `M${x} ${y}${arc}Z`;
  }).join("");
  return `path(evenodd, "M-96 -96H${width + 96}V${height + 96}H-96Z${cuts}")`;
}
