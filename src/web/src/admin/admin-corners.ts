import { createServerCornerGeometry } from "@xcss/web/admin-ui/server-corners";
import type { RefCallback } from "react";
import { createCornerRef } from "../shared/corners";

function corner(role: "panel" | "photo", maximum: number, ratio: number) {
  return createCornerRef("admin", role, (width, height) => createServerCornerGeometry({
    width, height, extent: Math.min(maximum, Math.min(width, height) * ratio),
  }));
}

export const adminPanelCorner = corner("panel", 28, .25);
export const adminPhotoCorner = corner("photo", 20, .24);
const loginCorner = corner("panel", 32, .25);

export const observeAdminLogin: RefCallback<HTMLDivElement> = root => {
  if (!root) return;
  let release: ReturnType<typeof loginCorner>;
  const update = () => {
    release?.();
    release = loginCorner(root.querySelector<HTMLElement>(":scope > .xcss-auth-shell .xcss-auth-card"));
  };
  // The shared shell replaces its direct child when authentication changes.
  const observer = new MutationObserver(update);
  observer.observe(root, { childList: true });
  update();
  return () => {
    observer.disconnect();
    release?.();
  };
};
