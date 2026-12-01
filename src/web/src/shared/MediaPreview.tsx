import { t } from "@xcss/web/admin-ui/i18n";
import { useCallback, useLayoutEffect, useRef, type ReactNode, type RefCallback } from "react";

export type ImagePreview = { src: string; alt?: string };

export function safeImageUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    return ["http:", "https:", "blob:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function isInViewport(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  return box.width > 0 && box.height > 0 &&
    box.right > left && box.left < left + (viewport?.width ?? window.innerWidth) &&
    box.bottom > top && box.top < top + (viewport?.height ?? window.innerHeight);
}

export function PublicDialog({ className, label, onClose, children, closeOnSurface = false, cornerRef }: {
  className: string;
  label: string;
  onClose: () => void;
  children: ReactNode;
  closeOnSurface?: boolean;
  cornerRef?: RefCallback<HTMLDialogElement>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const attachDialog = useCallback<RefCallback<HTMLDialogElement>>(node => {
    if (!node) return;
    dialog.current = node;
    const releaseCorner = cornerRef?.(node);
    return () => {
      dialog.current = null;
      releaseCorner?.();
    };
  }, [cornerRef]);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const opener = document.activeElement;
    const openerWasVisible = opener instanceof HTMLElement && isInViewport(opener);
    node.toggleAttribute("data-preserve-scrollbar", window.innerWidth > document.documentElement.clientWidth);
    node.showModal();
    node.querySelector<HTMLElement>("button:not(:disabled), a[href]")?.focus();
    return () => {
      node.close();
      if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
      opener.focus({ preventScroll: true });
      if (openerWasVisible && !isInViewport(opener)) {
        opener.scrollIntoView({ behavior: "instant", block: "nearest", inline: "nearest" });
      }
    };
  }, []);
  return (
    <dialog
      ref={attachDialog}
      className={className}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        const { clientX, clientY } = event;
        if (closeOnSurface || clientX < left || clientX >= right || clientY < top || clientY >= bottom) {
          onClose();
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const elements = event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]");
        const first = elements[0];
        const last = elements[elements.length - 1];
        const edge = event.shiftKey ? first : last;
        if (document.activeElement !== edge) return;
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }}
    >
      {children}
    </dialog>
  );
}

export function ImageLightbox({ src, alt, onClose }: { src: string | null; alt?: string; onClose: () => void }) {
  if (!src) return null;
  return (
    <PublicDialog className="image-lightbox" label={t("查看图片", "View image")} onClose={onClose} closeOnSurface>
      <button
        type="button"
        className="image-lightbox-close"
        onClick={onClose}
        aria-label={t("关闭图片", "Close image")}
      >
        ×
      </button>
      <img src={src} alt={alt || t("放大的图片", "Enlarged image")} />
    </PublicDialog>
  );
}
