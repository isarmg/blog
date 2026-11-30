import {
  createServerCornerGeometry,
  offsetServerCornerPath,
} from "@xcss/web/admin-ui/server-corners";
import { t } from "@xcss/web/admin-ui/i18n";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { ArticleSummary } from "../api/contracts";
import { languageHref } from "../shared/language";

export function ArticleCard({ className, article, children }: {
  className: "article-card" | "original-list-card";
  article: Pick<ArticleSummary, "id" | "article_title" | "view_status">;
  children: ReactNode;
}) {
  const card = useRef<HTMLAnchorElement>(null);
  const surface = useRef<SVGPathElement>(null);
  const outline = useRef<SVGPathElement>(null);

  useLayoutEffect(() => {
    const element = card.current;
    const surfacePath = surface.current;
    const outlinePath = outline.current;
    if (!element || !surfacePath || !outlinePath || !CSS.supports("clip-path", 'path("M0 0H1V1Z")')) return;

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
      element.style.setProperty("--article-card-frame-inset", `${-border}px`);
      surfacePath.setAttribute("d", contour.path);
      outlinePath.setAttribute("d", `${contour.path}${inside}`);
      element.setAttribute("data-article-card-contour", "");
    });
    observer.observe(element, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  return (
    <a
      ref={card}
      className={className}
      href={languageHref(`/article/${article.id}`)}
      aria-label={article.article_title}
      aria-description={article.view_status === 0
        ? t("需要访问密码", "Access password required")
        : undefined}
    >
      <svg className="article-card-surface" aria-hidden="true" focusable="false">
        <path ref={surface} />
      </svg>
      {children}
      <svg className="article-card-outline" aria-hidden="true" focusable="false">
        <path ref={outline} fillRule="evenodd" />
      </svg>
    </a>
  );
}
