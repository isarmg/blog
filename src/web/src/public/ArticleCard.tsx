import {
  createServerCornerGeometry,
  offsetServerCornerPath,
} from "@xcss/web/admin-ui/server-corners";
import { t } from "@xcss/web/admin-ui/i18n";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import type { ArticleSummary } from "../api/contracts";
import { languageHref } from "../shared/language";
import { observePublicCorner } from "./public-corners";

export function ArticleCard({ className, article, children }: {
  className: "article-card" | "original-list-card";
  article: Pick<ArticleSummary, "id" | "article_title" | "view_status">;
  children: ReactNode;
}) {
  const card = useRef<HTMLAnchorElement>(null);
  const outline = useRef<SVGPathElement>(null);
  const coverClip = useRef<SVGPathElement>(null);
  const clipId = useId();

  useLayoutEffect(() => {
    const element = card.current;
    const outlinePath = outline.current;
    const coverPath = coverClip.current;
    if (!element || !outlinePath || !coverPath) return;
    return observePublicCorner(element, (width, height) => {
      const style = getComputedStyle(element);
      const extent = Number.parseFloat(style.getPropertyValue("--article-card-corner"));
      const border = Number.parseFloat(style.borderTopWidth);
      if (Math.min(width, height) <= 2 * border) return;
      const contour = createServerCornerGeometry({ width, height, extent, tolerance: .02 });
      if (border >= contour.radius) return;
      const inside = offsetServerCornerPath(contour, -border);
      // The card clips the outer edge once. Extend the outline past it so
      // separate antialiasing passes cannot darken the shared curved edge.
      const outside = `M-1 -1H${width + 1}V${height + 1}H-1Z`;
      return () => {
        element.style.setProperty("--article-card-clip", `path("${contour.path}")`);
        element.style.setProperty("--article-card-frame-inset", `${-border}px`);
        element.style.setProperty("--article-card-cover-clip", `url("#${clipId}")`);
        coverPath.setAttribute("d", inside);
        coverPath.setAttribute("transform", `translate(${-border} ${-border})`);
        outlinePath.setAttribute("d", outside + inside);
        element.setAttribute("data-article-card-contour", "");
      };
    });
  }, [clipId]);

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
      {children}
      <svg className="article-card-outline" aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={clipId}><path ref={coverClip} /></clipPath>
        </defs>
        <path ref={outline} fillRule="evenodd" />
      </svg>
    </a>
  );
}
