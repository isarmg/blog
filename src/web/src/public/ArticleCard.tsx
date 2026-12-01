import { offsetServerCornerPath } from "@xcss/web/admin-ui/server-corners";
import { t } from "@xcss/web/admin-ui/i18n";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import type { ArticleSummary } from "../api/contracts";
import { languageHref } from "../shared/language";
import { safeHttpUrl } from "../shared/site-media";
import { ArticleCardCover } from "./ArticleCardCover";
import { observeCornerBox } from "../shared/corners";
import { createPublicCornerGeometry } from "./public-corners";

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
    return observeCornerBox(element, (width, height) => {
      const border = Number.parseFloat(getComputedStyle(element).borderTopWidth);
      if (Math.min(width, height) <= 2 * border) return;
      const contour = createPublicCornerGeometry("card", width, height, .02);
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

export function ArticleListCard({ article, children }: {
  article: ArticleSummary;
  children: ReactNode;
}) {
  return (
    <ArticleCard className="original-list-card" article={article}>
      <ArticleCardCover className="original-list-cover" src={safeHttpUrl(article.article_cover)} />
      <div className="original-list-body">{children}</div>
    </ArticleCard>
  );
}
