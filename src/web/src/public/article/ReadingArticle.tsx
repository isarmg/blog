import { renderMarkdown, videoMarkup } from "../../shared/markdown";
import { safeMediaUrl } from "../../shared/site-media";
import { formatUtcTime } from "../../shared/utc-time";
import type { Article } from "../../api/contracts";
import { t } from "../../shared/i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { languageHref } from "../../shared/language";
import { PublicComments } from "../PublicComments";
import { publicCorner } from "../public-corners";
import { ArticleUpdates } from "./ArticleUpdates";
import { ReadingLayout } from "./ReadingLayout";
import { ImageLightbox, PublicDialog, type ImagePreview } from "../../shared/MediaPreview";

function articleListHref() {
  const source = new URL(document.referrer, window.location.origin);
  if (source.origin === window.location.origin &&
      ["/sort", "/search", "/menory"].includes(source.pathname)) {
    return languageHref(source.pathname + source.search);
  }
  return languageHref("/sort");
}

export function ReadingArticle({ article, focusAfterUnlock = false }: { article: Article; focusAfterUnlock?: boolean }) {
  const readingRef = useRef<HTMLElement | null>(null);
  const markdown = useRef<HTMLDivElement>(null);
  const [copyrightOpen, setCopyrightOpen] = useState(false);
  const [lightbox, setLightbox] = useState<ImagePreview | null>(null);
  const cover = safeMediaUrl(article.article_cover);
  const video = videoMarkup(article.video_url, article.article_cover);
  const clearCopyStatus = useRef<(() => void) | null>(null);
  useEffect(() => () => clearCopyStatus.current?.(), []);
  useLayoutEffect(() => {
    if (focusAfterUnlock) {
      readingRef.current?.focus({ preventScroll: Boolean(window.location.hash) });
    }
  }, [focusAfterUnlock]);
  const rendered = useMemo(() => {
    const holder = document.createElement("template");
    holder.innerHTML = renderMarkdown(article.article_content);
    const headings = Array.from(holder.content.querySelectorAll("h2,h3,h4")).map(
      (node, index) => {
        const id = `section-${index + 1}`;
        node.id = id;
        node.setAttribute("tabindex", "-1");
        return {
          id,
          title:
            node.textContent?.trim() ||
            t("第 {0} 节", "Section {0}", [index + 1]),
          level: Number(node.tagName[1]),
        };
      },
    );
    holder.content.querySelectorAll("pre").forEach((pre) => {
      const panel = document.createElement("div");
      panel.className = "article-code-panel";
      const actions = document.createElement("div");
      actions.className = "article-code-actions";
      const status = document.createElement("span");
      status.className = "article-copy-status";
      status.setAttribute("role", "status");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "article-copy-code";
      button.textContent = t("复制代码", "Copy code");
      pre.tabIndex = 0;
      pre.setAttribute("role", "region");
      pre.setAttribute("aria-label", t("代码块", "Code block"));
      pre.before(panel);
      actions.append(status, button);
      panel.append(actions, pre);
    });
    holder.content.querySelectorAll("table").forEach((table) => {
      const scroll = document.createElement("div");
      scroll.className = "article-table-scroll";
      scroll.tabIndex = 0;
      scroll.setAttribute("role", "region");
      scroll.setAttribute("aria-label", t("文章表格", "Article table"));
      table.before(scroll);
      scroll.append(table);
    });
    holder.content.querySelectorAll("img").forEach((img) => {
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
      if (img.closest("a[href]") || !safeMediaUrl(img.getAttribute("src"), document.baseURI)) return;
      img.setAttribute("role", "button");
      img.setAttribute("tabindex", "0");
      img.setAttribute(
        "aria-label",
        t("查看图片：{0}", "View image: {0}", [
          img.alt || t("文章插图", "Article illustration"),
        ]),
      );
    });
    return { html: holder.innerHTML, headings };
  }, [article.article_content]);
  useLayoutEffect(() => {
    const content = markdown.current;
    if (!content) return;
    const release = Array.from(
      content.querySelectorAll<HTMLElement>("img, .article-media, blockquote, .article-code-panel, .article-copy-code"),
      element => {
        if (element.matches("img, .article-media")) return publicCorner.photo(element);
        if (element.matches("button")) return publicCorner.control(element);
        return publicCorner.panel(element);
      },
    );
    return () => release.forEach(cleanup => cleanup?.());
  }, [rendered.html]);
  async function articleAction(event: SyntheticEvent) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest(".article-copy-code");
    if (button) {
      const panel = button.closest(".article-code-panel");
      const status = panel?.querySelector(".article-copy-status");
      if (!status) return;
      const code = panel?.querySelector("code")?.textContent || "";
      let message = t("代码已复制", "Code copied");
      try {
        await navigator.clipboard.writeText(code);
      } catch {
        message = t("复制失败，请手动选中代码", "Copy failed. Select the code manually.");
      }
      if (!status.isConnected) return;
      clearCopyStatus.current?.();
      status.textContent = message;
      const clear = () => { status.textContent = ""; };
      const timer = window.setTimeout(clear, 3000);
      clearCopyStatus.current = () => { window.clearTimeout(timer); clear(); };
      return;
    }
    if (target instanceof HTMLImageElement && target.getAttribute("role") === "button") {
      const src = safeMediaUrl(target.getAttribute("src"), document.baseURI);
      if (!src) return;
      event.preventDefault();
      setLightbox({ src, alt: target.alt });
    }
  }
  return (
    <>
      <ReadingLayout readingRef={readingRef} headings={rendered.headings}>
        <article
          className="reading-card reading-article"
          ref={readingRef}
          tabIndex={focusAfterUnlock ? -1 : undefined}
          aria-label={focusAfterUnlock ? article.article_title : undefined}
        >
          <a href={articleListHref()}>{t("← 返回文章", "← Back to articles")}</a>
          {video
            ? <div className="article-featured-media" dangerouslySetInnerHTML={{ __html: video }} />
            : cover && <img className="article-cover-photo" src={cover} ref={publicCorner.photo} alt="" />}
          {article.password_required === 0 && (
            <ArticleUpdates articleId={article.id} />
          )}
          <div
            className="article-markdown"
            ref={markdown}
            onClick={(event) => void articleAction(event)}
            onKeyDown={(event) => {
              if (
                (event.key === "Enter" || event.key === " ") &&
                event.target instanceof HTMLImageElement
              ) {
                void articleAction(event);
              }
            }}
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
          <div className="article-end-info">
            <p>
              {t("文章最后更新于 ", "Last updated ")}
              {formatUtcTime(article.update_time || article.create_time) ||
                t("最近", "Recently")}
            </p>
            <a
              ref={publicCorner.control}
              href={languageHref(`/sort?sort_id=${article.sort_id}&label_id=${article.label_id}`)}
            >
              {article.sort_name || t("分类", "Category")} ▶{" "}
              {article.label_name || t("标签", "Tags")}
            </a>
            <blockquote ref={publicCorner.panel}>
              {t("作者：", "Author: ")}
              {article.username || t("站长", "Site owner")}
              <br />
              {t("版权与许可请详阅 ", "For copyright and licensing, see ")}
              <button type="button" onClick={() => setCopyrightOpen(true)}>
                {t("版权声明", "Copyright notice")}
              </button>
            </blockquote>
          </div>
          {article.comment_status === 1 && article.password_required === 0 && (
            <PublicComments articleId={article.id} />
          )}
        </article>
      </ReadingLayout>
      {copyrightOpen && (
        <PublicDialog className="article-copyright-dialog" cornerRef={publicCorner.dialog} label={t("版权声明", "Copyright notice")}
          onClose={() => setCopyrightOpen(false)}>
            <button
              type="button"
              ref={publicCorner.control}
              aria-label={t("关闭版权声明", "Close copyright notice")}
              onClick={() => setCopyrightOpen(false)}
            >
              ×
            </button>
            <h2>{t("版权声明", "Copyright notice")}</h2>
            <p>
              {t(
                "文章、图片和视频的著作权归各自原作者所有。转载或使用内容时，请遵守原作者的许可要求；本站原创内容采用署名－非商业性使用－相同方式共享 4.0 国际许可协议。",
                "Articles, images, and videos belong to their respective authors. Follow their license terms when using or republishing content. Original content on this site is licensed under CC BY-NC-SA 4.0 International.",
              )}
            </p>
            <p>
              <a
                href="https://creativecommons.org/licenses/by-nc-sa/4.0/"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("查看许可协议", "View license")}
              </a>
            </p>
        </PublicDialog>
      )}
      <ImageLightbox src={lightbox?.src ?? null} alt={lightbox?.alt} onClose={() => setLightbox(null)} />
    </>
  );
}
