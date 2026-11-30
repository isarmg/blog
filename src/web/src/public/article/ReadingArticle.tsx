import { renderMarkdown, videoMarkup } from "../../shared/markdown";
import { safeMediaUrl } from "../../shared/site-media";
import { formatUtcTime } from "../../shared/utc-time";
import type { Article } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { languageHref } from "../../shared/language";
import { PublicComments } from "../PublicComments";
import { ArticleNews } from "./ArticleNews";
import { ImageLightbox, PublicDialog, type ImagePreview } from "../../shared/MediaPreview";

function ArticleVideo({ url, poster }: { url: string; poster: string | null }) {
  const html = videoMarkup(url, poster);
  return html ? <div className="article-featured-media" dangerouslySetInnerHTML={{ __html: html }} /> : null;
}

export function ReadingArticle({ article, focusAfterUnlock = false }: { article: Article; focusAfterUnlock?: boolean }) {
  const readingRef = useRef<HTMLElement | null>(null);
  const [progress, setProgress] = useState(0);
  const [active, setActive] = useState("");
  const [copyrightOpen, setCopyrightOpen] = useState(false);
  const [lightbox, setLightbox] = useState<ImagePreview | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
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
      const button = document.createElement("button");
      button.type = "button";
      button.className = "article-copy-code";
      button.textContent = t("复制代码", "Copy code");
      pre.tabIndex = 0;
      pre.setAttribute("role", "region");
      pre.setAttribute("aria-label", t("代码块", "Code block"));
      pre.before(panel);
      panel.append(button, pre);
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
  async function articleAction(event: SyntheticEvent) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest(".article-copy-code");
    if (button) {
      const code =
        button.parentElement?.querySelector("code")?.textContent || "";
      try {
        await navigator.clipboard.writeText(code);
        setCopyStatus(t("代码已复制", "Code copied"));
        window.setTimeout(() => setCopyStatus(""), 2000);
      } catch {
        setCopyStatus(
          t(
            "复制失败，请手动选中代码",
            "Copy failed. Select the code manually.",
          ),
        );
      }
      return;
    }
    if (target instanceof HTMLImageElement && target.getAttribute("role") === "button") {
      const src = safeMediaUrl(target.getAttribute("src"), document.baseURI);
      if (!src) return;
      event.preventDefault();
      setLightbox({ src, alt: target.alt });
    }
  }
  useEffect(() => {
    const card = readingRef.current;
    if (!card) return;
    const headings = Array.from(card.querySelectorAll(".article-markdown :is(h2, h3, h4)[id]"));
    const hash = window.location.hash;
    if (window.scrollY === 0 && hash) {
      let fragment = hash.slice(1);
      try {
        fragment = decodeURIComponent(fragment);
      } catch {
        // A malformed encoding remains a literal fragment.
      }
      const target = headings.find((heading) => heading.id === fragment);
      if (target) {
        // An early fragment lookup can miss the body, and font swaps can move its headings.
        void document.fonts.ready.then(() => {
          if (target.isConnected && window.scrollY === 0 && window.location.hash === hash) {
            target.scrollIntoView();
          }
        });
      }
    }
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const start = card.getBoundingClientRect().top + window.scrollY;
        const end = Math.max(
          start + 1,
          start + card.offsetHeight - window.innerHeight,
        );
        setProgress(
          Math.round(
            Math.min(
              100,
              Math.max(0, ((window.scrollY - start) / (end - start)) * 100),
            ),
          ),
        );
        let current = "";
        for (const heading of headings) {
          if (heading.getBoundingClientRect().top <= 150)
            current = heading.id;
        }
        setActive(current);
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [rendered]);
  const outline = (
    <ol>
      {rendered.headings.map((heading) => (
        <li key={heading.id} className={`toc-level-${heading.level}`}>
          <a
            className={active === heading.id ? "active" : ""}
            href={`#${heading.id}`}
          >
            {heading.title}
          </a>
        </li>
      ))}
    </ol>
  );
  return (
    <>
      <div
        className="reading-progress"
        role="progressbar"
        aria-label={t("阅读进度", "Reading progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
      >
        <span style={{ width: `${progress}%` }} />
      </div>
      <div className="reading-layout">
        {rendered.headings.length > 0 && (
          <aside
            className="reading-toc"
            aria-label={t("文章目录", "Article contents")}
          >
            <nav>
              <h3>{t("目录", "Contents")}</h3>
              {outline}
            </nav>
            <details>
              <summary>
                {t("文章目录 · ", "Contents · ")}
                {progress}%
              </summary>
              {outline}
            </details>
          </aside>
        )}
        <article
          className="reading-card reading-article"
          ref={readingRef}
          tabIndex={focusAfterUnlock ? -1 : undefined}
          aria-label={focusAfterUnlock ? article.article_title : undefined}
        >
          <a href={languageHref("/")}>{t("← 返回文章", "← Back to articles")}</a>
          {article.video_url && <ArticleVideo url={article.video_url} poster={article.article_cover} /> }
          {article.password_required === 0 && (
            <ArticleNews articleId={article.id} />
          )}
          <div
            className="article-markdown"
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
          {copyStatus && (
            <span className="article-copy-status" role="status">
              {copyStatus}
            </span>
          )}
          <div className="article-end-info">
            <p>
              {t("文章最后更新于 ", "Last updated ")}
              {formatUtcTime(article.update_time || article.create_time) ||
                t("最近", "Recently")}
            </p>
            <a
              href={languageHref(`/sort?sort_id=${article.sort_id}&label_id=${article.label_id}`)}
            >
              {article.sort_name || t("分类", "Category")} ▶{" "}
              {article.label_name || t("标签", "Tags")}
            </a>
            <blockquote>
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
      </div>
      {copyrightOpen && (
        <PublicDialog className="article-copyright-dialog" label={t("版权声明", "Copyright notice")}
          onClose={() => setCopyrightOpen(false)}>
            <button
              type="button"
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
