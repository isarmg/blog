import { createServerCornerGeometry, offsetServerCornerPath } from "../shared/surface-geometry";
import { useMemo, type Ref, type RefCallback } from "react";
import { clipCornerSurface, observeCornerBox, uniformSolidBorder } from "../shared/corners";

// Each corner occupies at most this many pixels and this share of the shorter edge.
const extents = {
  photo: [24, .24],
  control: [13, .4],
  panel: [22, .25],
  card: [28, .22],
  dialog: [32, .22],
} as const;
type PublicCornerRole = keyof typeof extents;

export function createPublicCornerGeometry(role: PublicCornerRole, width: number, height: number, tolerance = .05) {
  const [maximum, ratio] = extents[role];
  return createServerCornerGeometry({
    width, height, extent: Math.min(maximum, Math.min(width, height) * ratio), tolerance,
  });
}

function cornerRef(role: PublicCornerRole): RefCallback<HTMLElement> {
  return element => {
    if (!element) return;
    const release = observeCornerBox(element, (width, height) => {
      const geometry = createPublicCornerGeometry(role, width, height);
      const outer = `path("${geometry.path}")`;
      const clip = role === "photo" ? outer : clipCornerSurface(geometry);
      const border = role === "photo" ? 0 : uniformSolidBorder(getComputedStyle(element)).width;
      const inner = border > 0 && border < geometry.radius
        ? offsetServerCornerPath(geometry, -border)
        : "";
      return () => {
        element.style.setProperty("--public-corner-clip", clip);
        element.style.setProperty("--public-corner-radius", `${geometry.extent / 2}px`);
        element.setAttribute("data-public-corner", role);
        if (border) {
          element.setAttribute("data-public-corner-border", inner ? "shaped" : "native");
        } else {
          element.removeAttribute("data-public-corner-border");
        }
        if (inner) {
          element.style.setProperty("--public-corner-border-shape", `${outer} border-box path("${inner}") border-box`);
        } else {
          element.style.removeProperty("--public-corner-border-shape");
        }
      };
    });
    if (!release) return;
    return () => {
      release();
      element.removeAttribute("data-public-corner");
      element.removeAttribute("data-public-corner-border");
      element.style.removeProperty("--public-corner-clip");
      element.style.removeProperty("--public-corner-radius");
      element.style.removeProperty("--public-corner-border-shape");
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
