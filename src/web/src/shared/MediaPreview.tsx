import { t } from "@xcss/web/admin-ui/i18n";
import { useLayoutEffect, useRef, type ReactNode } from "react";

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

export function PublicDialog({ className, label, onClose, children, closeOnSurface = false }: {
  className: string;
  label: string;
  onClose: () => void;
  children: ReactNode;
  closeOnSurface?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const opener = document.activeElement;
    node.showModal();
    node.querySelector<HTMLElement>("button:not(:disabled), a[href]")?.focus();
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={dialog}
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

export function ImageLightbox({ src, onClose }: { src: string | null; onClose: () => void }) {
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
      <img src={src} alt={t("放大的图片", "Enlarged image")} />
    </PublicDialog>
  );
}
