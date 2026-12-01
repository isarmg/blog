import { createServerCornerGeometry } from "@xcss/web/admin-ui/server-corners";
import { useMemo, type Ref, type RefCallback } from "react";
import { createCornerRef } from "../shared/corners";

// Each corner occupies at most this many pixels and this share of the shorter edge.
const extents = {
  photo: [24, .24],
  control: [13, .4],
  header: [17, .45],
  menu: [24, .32],
  panel: [22, .25],
  card: [28, .22],
  dialog: [32, .22],
} as const;
export type PublicCornerRole = keyof typeof extents;

export function createPublicCornerGeometry(role: PublicCornerRole, width: number, height: number, tolerance = .05) {
  const [maximum, ratio] = extents[role];
  return createServerCornerGeometry({
    width, height, extent: Math.min(maximum, Math.min(width, height) * ratio), tolerance,
  });
}

function cornerRef(role: PublicCornerRole) {
  return createCornerRef("public", role, (width, height) => createPublicCornerGeometry(role, width, height));
}

export const publicCorner = {
  photo: cornerRef("photo"),
  control: cornerRef("control"),
  header: cornerRef("header"),
  menu: cornerRef("menu"),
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
