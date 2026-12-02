// The zxs-g4 profile from the final WASM admin, commit 72306fcb.
const circularArcRatio = 0.4;
const maximumCurvature = 1.486024529088757;
const radius = 1 / maximumCurvature;
const transitionAngle = Math.PI * (1 - circularArcRatio) / 2;
const transitionLength = transitionAngle * radius;
const transitionFraction = 0.375;
const speed = (2 * transitionAngle + Math.PI * circularArcRatio / 2) * radius;
const integrationIntervals = 512;
const pathTolerance = 0.02;

interface Point {
  x: number;
  y: number;
}

function headingAt(u: number) {
  return transitionAngle * u ** 4 * (u * (u - 3) + 2.5);
}

function simpson(start: number, end: number): Point {
  const first = headingAt(start);
  const middle = headingAt((start + end) / 2);
  const last = headingAt(end);
  const scale = (end - start) / 6;
  return {
    x: scale * (Math.cos(first) + 4 * Math.cos(middle) + Math.cos(last)),
    y: scale * (Math.sin(first) + 4 * Math.sin(middle) + Math.sin(last)),
  };
}

const integrals: Point[] = [{ x: 0, y: 0 }];
for (let index = 1; index <= integrationIntervals; index++) {
  const previous = integrals[index - 1];
  const cell = simpson((index - 1) / integrationIntervals, index / integrationIntervals);
  integrals.push({ x: previous.x + cell.x, y: previous.y + cell.y });
}

function transition(t: number) {
  const u = t / transitionFraction;
  const index = Math.floor(u * integrationIntervals);
  const point = integrals[index];
  const remainder = simpson(index / integrationIntervals, u);
  return {
    x: (point.x + remainder.x) * transitionLength,
    y: (point.y + remainder.y) * transitionLength,
    heading: headingAt(u),
  };
}

const join = transition(transitionFraction);
const joinSine = Math.sin(join.heading);
const joinCosine = Math.cos(join.heading);

function profile(t: number) {
  if (t <= transitionFraction) return transition(t);
  if (t >= 1 - transitionFraction) {
    const reflected = transition(1 - t);
    return { x: 1 - reflected.y, y: 1 - reflected.x, heading: Math.PI / 2 - reflected.heading };
  }
  const heading = join.heading + speed * maximumCurvature * (t - transitionFraction);
  return {
    x: join.x + radius * (Math.sin(heading) - joinSine),
    y: join.y + radius * (joinCosine - Math.cos(heading)),
    heading,
  };
}

function sampleCorner(extent: number, inset: number) {
  const offset = inset / extent;
  const maximumCurvatureDerivative = maximumCurvature ** 2 / transitionAngle * 1.875;
  const secondDerivativeBound = speed ** 2 * (
    maximumCurvature * (1 + offset * maximumCurvature) + offset * maximumCurvatureDerivative
  );
  // The WASM tessellator bisects the whole parameter interval until its
  // second-derivative bound meets half the coordinate error budget.
  const budget = pathTolerance / (2 * extent);
  let count = 1;
  while (secondDerivativeBound / (8 * count ** 2) * (1 + 1e-10) > budget) count *= 2;
  return Array.from({ length: count + 1 }, (_, index) => {
    const { x, y, heading } = profile(index / count);
    return {
      x: x * extent - inset * Math.sin(heading),
      y: y * extent + inset * Math.cos(heading) - inset,
    };
  });
}

function pair(x: number, y: number) {
  return `${Number(x.toFixed(6))} ${Number(y.toFixed(6))}`;
}

function contour(width: number, height: number, extent: number, inset = 0) {
  const points = sampleCorner(extent, inset);
  const right = width - inset;
  const bottom = height - inset;
  const corners = [
    points.map(({ x, y }) => pair(width - extent + x, inset + y)),
    points.map(({ x, y }) => pair(right - y, height - extent + x)),
    points.map(({ x, y }) => pair(extent - x, bottom - y)),
    points.map(({ x, y }) => pair(inset + y, extent - x)),
  ];
  return {
    corners,
    path: `M${pair(extent, inset)}L${corners.flat().join("L")}Z`,
  };
}

export function adminCornerPaths(width: number, height: number, extent: number, border: number) {
  const { corners, path } = contour(width, height, extent);
  const bounds = [[width, 0], [width, height], [0, height], [0, 0]];
  const cuts = corners.map((arc, index) => `M${pair(...bounds[index] as [number, number])}L${arc.join("L")}Z`);
  const padding = 96;
  const clear = `M-${padding} -${padding}H${width + padding}V${height + padding}H-${padding}Z`;
  // Transparent corners, with space for keyboard outlines and external shadows.
  const cornerClips = `path(evenodd, "${clear}${cuts.join("")}")`;
  const inset = border > 0 && border < radius * extent && 2 * border < Math.min(width, height)
    ? contour(width, height, extent, border).path
    : "";
  return { clip: `path("${path}")`, cornerClips, ring: inset ? path + inset : "" };
}
