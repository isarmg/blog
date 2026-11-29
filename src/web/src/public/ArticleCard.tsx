import {
  createServerCornerGeometry,
  offsetServerCornerPath,
} from "@xcss/web/admin-ui/server-corners";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { languageHref } from "../shared/language";

export function ArticleCard({ className, id, children }: {
  className: "article-card" | "original-list-card";
  id: number;
  children: ReactNode;
}) {
  const card = useRef<HTMLAnchorElement>(null);

  useLayoutEffect(() => {
    const element = card.current;
    if (!element || !CSS.supports("clip-path", 'path(evenodd, "M0 0H1V1Z")')) return;

    const observer = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize?.[0];
      if (!box || box.inlineSize <= 0 || box.blockSize <= 0) return;
      const { inlineSize: width, blockSize: height } = box;

      const style = getComputedStyle(element);
      const extent = Number.parseFloat(style.getPropertyValue("--article-card-corner"));
      const border = Number.parseFloat(style.borderTopWidth);
      const contour = createServerCornerGeometry({ width, height, extent, tolerance: 0.02 });
      const inside = offsetServerCornerPath(contour, -border);
      element.style.setProperty("--article-card-clip", `path("${contour.path}")`);
      element.style.setProperty("--article-card-outline", `path(evenodd, "${contour.path}${inside}")`);
      element.style.setProperty("--article-card-outline-inset", `${-border}px`);
      element.setAttribute("data-article-card-contour", "");
    });
    observer.observe(element, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  return (
    <a ref={card} className={className} href={languageHref(`/article/${id}`)}>
      {children}
    </a>
  );
}
