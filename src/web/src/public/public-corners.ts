import {
  createServerCornerGeometry,
  SERVER_CORNER_PHOTO_EXTENT,
} from "@xcss/web/admin-ui/server-corners";
import { useMemo, type Ref, type RefCallback } from "react";

type PrepareCorner = (width: number, height: number) => () => void;
const targets = new WeakMap<Element, PrepareCorner>();
let observer: ResizeObserver | undefined;

export function observePublicCorner(element: HTMLElement, prepare: PrepareCorner) {
  if (!CSS.supports("clip-path", 'path(evenodd, "M0 0H1V1Z")')) return;
  const corners = observer ??= new ResizeObserver(entries => {
    // Read all changed boxes before updating any paths.
    const updates: (() => void)[] = [];
    for (const { target, borderBoxSize: [box] } of entries) {
      const prepare = targets.get(target);
      if (prepare && box && box.inlineSize > 0 && box.blockSize > 0) {
        updates.push(prepare(box.inlineSize, box.blockSize));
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

const extents = {
  photo: 24,
  control: 14,
  panel: 28,
  card: 32,
  dialog: 36,
} as const;
export type PublicCornerRole = keyof typeof extents;

function cornerRef(role: PublicCornerRole): RefCallback<HTMLElement> {
  return element => {
    if (!element) return;
    const unobserve = observePublicCorner(element, (width, height) => {
      const shortSide = Math.min(width, height);
      const relativeExtent = shortSide * (role === "photo" ? SERVER_CORNER_PHOTO_EXTENT : .4);
      const geometry = createServerCornerGeometry({
        width, height, extent: Math.min(extents[role], relativeExtent), tolerance: .05,
      });
      // Only trim the four corners of surfaces. Leave room outside the box
      // for native focus rings, shadows, and positioned descendants.
      const clip = role === "photo"
        ? `path("${geometry.path}")`
        : `path(evenodd, "M-96 -96H${width + 96}V${height + 96}H-96ZM0 0H${width}V${height}H0Z${geometry.path}")`;
      return () => {
        element.style.setProperty("--public-corner-clip", clip);
        element.style.setProperty("--public-corner-shadow-radius", `${geometry.extent / 2}px`);
        element.dataset.publicCorner = role;
      };
    });
    if (!unobserve) return;
    return () => {
      unobserve();
      delete element.dataset.publicCorner;
      element.style.removeProperty("--public-corner-clip");
      element.style.removeProperty("--public-corner-shadow-radius");
    };
  };
}

export const publicCorner = {
  photo: cornerRef("photo"),
  control: cornerRef("control"),
  panel: cornerRef("panel"),
  card: cornerRef("card"),
  dialog: cornerRef("dialog"),
};

export function useCornerRef<T extends HTMLElement>(role: PublicCornerRole, ref: Ref<T> | undefined) {
  return useMemo<RefCallback<T>>(() => element => {
    if (!element) return;
    const releaseCorner = publicCorner[role](element);
    if (typeof ref === "function") {
      const releaseRef = ref(element);
      return () => {
        releaseCorner?.();
        if (releaseRef) releaseRef();
        else ref(null);
      };
    }
    if (ref) ref.current = element;
    return () => {
      releaseCorner?.();
      if (ref) ref.current = null;
    };
  }, [role, ref]);
}
