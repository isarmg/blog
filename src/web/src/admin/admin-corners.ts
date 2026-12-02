import type { RefCallback } from "react";
import { observeCornerBox, uniformSolidBorder } from "../shared/corners";
import { adminCornerPaths } from "./admin-corner-profile";

const controls = ".blog-button, .blog-navigation a, .image-lightbox-close";
const previews = ".site-media-preview, .moderation-photo img, .editor-markdown-preview :is(img, .article-media)";
// Form fields draw the background and border together with the browser's native radius.
const targets = `:is(${[
  controls, previews,
  ".blog-auth-card", ".blog-content-card", ".blog-content-panel", ".blog-table-scroll",
  ".blog-dialog", ".blog-select-panel", ".blog-error", ".blog-empty", ".blog-loading", ".blog-toast",
  ".editor-form", ".admin-padded-inline-form", ".home-sections-editor > .admin-form-fieldset",
  ".editor-markdown-preview pre", "[data-blog-server-corner-extent]",
].join(", ")}):not(.blog-input, [role="combobox"])`;

const extentAttribute = "data-blog-server-corner-extent";
const modeAttribute = "data-blog-server-corner";
const roleAttribute = "data-admin-corner";
const clipProperty = "--admin-corner-clip";
const borderProperty = "--admin-corner-border";

interface CornerBox {
  width: number;
  height: number;
  key: string;
  release?: () => void;
}

function clearCorner(element: HTMLElement, box: CornerBox) {
  if (!box.key) return;
  box.key = "";
  element.removeAttribute(roleAttribute);
  element.style.removeProperty(clipProperty);
  element.style.removeProperty(borderProperty);
}

function prepareCorner(element: HTMLElement, box: CornerBox, forcedColors: boolean) {
  if (forcedColors || !box.width || !box.height) return () => clearCorner(element, box);
  const { width, height } = box;
  const style = getComputedStyle(element);
  const mode = element.getAttribute(modeAttribute) ?? style.getPropertyValue("--blog-server-corner-mode").trim();
  const size = element.getAttribute(extentAttribute) ?? style.getPropertyValue("--blog-server-corner-extent").trim();
  const preferred = parseFloat(size) * (size.endsWith("%") ? Math.min(width, height) / 100 : 1);
  const extent = Math.min(preferred, width / 2, height / 2);
  if (mode === "none" || !(extent > 0)) return () => clearCorner(element, box);
  if (["table", "table-row", "table-cell"].includes(style.display) || element.getClientRects().length !== 1) {
    return () => clearCorner(element, box);
  }

  const role = element.matches(previews) ? "photo" : element.matches(controls) ? "control" : "panel";
  const showFocusOutline = role === "control" && element.matches(":focus-visible");
  const clip = !showFocusOutline && (mode === "clip" || role === "photo"
    || [style.overflowX, style.overflowY].some(overflow => /^(auto|scroll|clip|hidden)$/.test(overflow)));
  const { width: border, color: stroke } = uniformSolidBorder(style);
  if (role === "control" && !border && style.backgroundColor === "rgba(0, 0, 0, 0)"
      && style.backgroundImage === "none" && style.boxShadow === "none") {
    return () => clearCorner(element, box);
  }
  const key = [width, height, extent, role, clip, border, stroke].join("|");
  if (box.key === key) return;
  const paths = adminCornerPaths(width, height, extent, border);
  const image = paths.ring
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path fill="${stroke}" fill-rule="evenodd" d="${paths.ring}"/></svg>`
    : "";
  return () => {
    box.key = key;
    element.setAttribute(roleAttribute, role);
    element.style.setProperty(clipProperty, clip ? paths.clip : paths.cornerClips);
    if (image) {
      element.style.setProperty(borderProperty, `url("data:image/svg+xml,${encodeURIComponent(image)}") 50% / 50%`);
    } else {
      element.style.removeProperty(borderProperty);
    }
  };
}

export const observeAdminCorners: RefCallback<HTMLDivElement> = element => {
  if (!element || !CSS.supports("clip-path", 'path(evenodd, "M0 0H1V1Z")')) return;
  const root = element;
  const boxes = new Map<HTMLElement, CornerBox>();
  const pending = new Set<HTMLElement>();
  const forcedColors = matchMedia("(forced-colors: active)");
  const html = root.ownerDocument.documentElement;
  let frame = 0;
  let scan = true;

  function reconcile() {
    for (const [element, box] of boxes) {
      if (root.contains(element) && element.matches(targets)) continue;
      box.release?.();
      clearCorner(element, box);
      boxes.delete(element);
    }
    for (const element of root.querySelectorAll<HTMLElement>(targets)) {
      if (boxes.has(element)) continue;
      const box: CornerBox = { width: 0, height: 0, key: "" };
      boxes.set(element, box);
      box.release = observeCornerBox(element, (width, height) => {
        box.width = width;
        box.height = height;
        return prepareCorner(element, box, forcedColors.matches);
      });
    }
  }

  function flush() {
    frame = 0;
    if (scan) {
      scan = false;
      reconcile();
    }
    const paint: (() => void)[] = [];
    for (const element of pending) {
      const box = boxes.get(element);
      const update = box && prepareCorner(element, box, forcedColors.matches);
      if (update) paint.push(update);
    }
    pending.clear();
    for (const update of paint) update();
  }

  const schedule = () => { frame ||= requestAnimationFrame(flush); };
  function refreshAll() {
    for (const element of boxes.keys()) pending.add(element);
    schedule();
  }
  function refreshTarget(event: Event) {
    if (event.target instanceof HTMLElement && boxes.has(event.target)) {
      pending.add(event.target);
      schedule();
    }
  }
  const observer = new MutationObserver(records => {
    for (const { type, target, attributeName } of records) {
      if (target === html) {
        refreshAll();
        continue;
      }
      if (type === "childList" || attributeName === "class" || attributeName === extentAttribute) scan = true;
      if (target instanceof HTMLElement && boxes.has(target)) pending.add(target);
    }
    if (scan || pending.size) schedule();
  });

  observer.observe(html, { attributes: true, attributeFilter: ["data-theme", "data-blog-appearance"] });
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "open", "disabled", "aria-expanded", "aria-invalid", "aria-pressed", extentAttribute, modeAttribute],
  });
  root.addEventListener("focusin", refreshTarget);
  root.addEventListener("focusout", refreshTarget);
  forcedColors.addEventListener("change", refreshAll);
  flush();

  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    root.removeEventListener("focusin", refreshTarget);
    root.removeEventListener("focusout", refreshTarget);
    forcedColors.removeEventListener("change", refreshAll);
    for (const [element, box] of boxes) {
      box.release?.();
      clearCorner(element, box);
    }
  };
};
