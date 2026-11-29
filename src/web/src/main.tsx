import { renderMarkdown, videoMarkup } from "./markdown";
import { safeMediaUrl } from "./site-media";
import { formatUtcTime } from "./utc-time";
import {
  isArticle,
  isArticleAccess,
  isArticlePage,
  isCategories,
  isHomeSections,
  isPublicLabels,
  isSiteInfo,
  isSiteStats,
  isWallPosts,
  type HomeSection,
} from "./public-contracts";
import {
  publicErrorMessage,
  request,
  type Article,
  type ArticleSummary,
  type Category,
  type Page,
  type PublicLabel,
  type SiteInfo,
} from "./api";
import { isApiClientError } from "@xcss/web/http-client";
import { t } from "@xcss/web/admin-ui/i18n";
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "@xcss/web/design-tokens/tokens.css";
import "@xcss/web/design-tokens/tokens.dark.css";
import "@xcss/web/admin-ui/styles.css";
import "@xcss/web/design-tokens/reset.css";
import "@xcss/web/design-tokens/accessibility.css";
import "./fonts.css";
import { startServerCorners } from "@xcss/web/admin-ui/server-corners";
import "./style.css";
import "./public-original.css";
import "./public-layout.css";
import "./admin.css";
import { SlidingTitle } from "./SlidingTitle";
import { languageHref, preserveLinkLanguage } from "./language";
import { PublicExtras } from "./PublicExtras";
import { PublicChrome } from "./PublicChrome";
import { PublicComments } from "./PublicComments";
import { ArticleNews } from "./ArticleNews";
import { ImageLightbox, PublicDialog } from "./MediaPreview";
import { AdminApp } from "./admin/AdminApp";

function ArticleVideo({ url, poster }: { url: string; poster: string | null }) {
  const html = videoMarkup(url, poster);
  return html ? <div className="article-featured-media" dangerouslySetInnerHTML={{ __html: html }} /> : null;
}

function ReadingArticle({ article }: { article: Article }) {
  const readingRef = useRef<HTMLElement | null>(null);
  const [progress, setProgress] = useState(0);
  const [active, setActive] = useState("");
  const [copyrightOpen, setCopyrightOpen] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const rendered = useMemo(() => {
    const holder = document.createElement("template");
    holder.innerHTML = renderMarkdown(article.article_content);
    const headings = Array.from(holder.content.querySelectorAll("h2,h3,h4")).map(
      (node, index) => {
        const id = `section-${index + 1}`;
        node.id = id;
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
      const button = document.createElement("button");
      button.type = "button";
      button.className = "article-copy-code";
      button.textContent = t("复制代码", "Copy code");
      pre.prepend(button);
    });
    holder.content.querySelectorAll("img").forEach((img) => {
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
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
  async function articleAction(target: EventTarget | null) {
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
    const img = target.closest("img");
    if (img && img.closest(".article-markdown"))
      setLightbox(safeMediaUrl(img.getAttribute("src")) ?? null);
  }
  useEffect(() => {
    let frame = 0;
    function update() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const card = readingRef.current;
        if (!card) return;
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
        for (const heading of rendered.headings) {
          const target = document.getElementById(heading.id);
          if (target && target.getBoundingClientRect().top <= 150)
            current = heading.id;
        }
        setActive(current);
      });
    }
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
        <article className="reading-card reading-article" ref={readingRef}>
          <a href={languageHref("/")}>{t("← 返回文章", "← Back to articles")}</a>
          {article.video_url && <ArticleVideo url={article.video_url} poster={article.article_cover} /> }
          {article.password_required === 0 && (
            <ArticleNews articleId={article.id} />
          )}
          <div
            className="article-markdown"
            onClick={(event) => {
              if (event.target instanceof HTMLImageElement) event.preventDefault();
              void articleAction(event.target);
            }}
            onKeyDown={(event) => {
              if (
                (event.key === "Enter" || event.key === " ") &&
                event.target instanceof HTMLImageElement
              ) {
                event.preventDefault();
                void articleAction(event.target);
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
      <ImageLightbox src={lightbox} onClose={() => setLightbox(null)} />
    </>
  );
}

function HomeArticleCard({ item }: { item: ArticleSummary }) {
  return (
    <a className="article-card" href={languageHref(`/article/${item.id}`)}>
      <div className="article-card-cover">
        {safeMediaUrl(item.article_cover) ? (
          <img
            src={safeMediaUrl(item.article_cover) || ""}
            alt=""
            loading="lazy"
          />
        ) : (
          <span>
            {t("遇事不决，可问春风", "Let the spring breeze guide you")}
          </span>
        )}
      </div>
      <div className="article-card-body">
        <small>
          {t("📅 发布于 ", "📅 Published ")}
          {formatUtcTime(item.create_time) || t("最近", "Recently")}
        </small>
        <h3>
          <SlidingTitle text={item.article_title} />
        </h3>
        <p className="article-card-stats">
          🔥 {item.view_count}
          {t(" 热度 💬 ", " views 💬 ")}
          {item.comment_count}
          {t(" 评论 🧡 ", " comments 🧡 ")}
          {item.like_count}
          {t(" 点赞", " likes")}
        </p>
        <span className="article-card-tags">
          {item.sort_name && <span>📁 {item.sort_name}</span>}
          {item.label_name && <span>🏷 {item.label_name}</span>}
          {item.view_status === 0 && (
            <span>{t("🔒 密码文章", "🔒 Password protected")}</span>
          )}
        </span>
      </div>
    </a>
  );
}

function noticeList(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed))
      return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    /* Plain text notice. */
  }
  return value
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);
}
function noticeText(value: string | null | undefined) {
  return (
    noticeList(value)
      .filter(
        (item) =>
          !["推送标题：", "推送封面：", "推送链接："].some((prefix) =>
            item.startsWith(prefix),
          ),
      )
      .join(" · ") || t("欢迎光临", "Welcome")
  );
}
function pushNotice(value: string | null | undefined) {
  const lines = noticeList(value);
  const title = lines.find((item) => item.startsWith("推送标题："))?.slice(5);
  const cover = lines.find((item) => item.startsWith("推送封面："))?.slice(5);
  const link = lines.find((item) => item.startsWith("推送链接："))?.slice(5);
  return title && link ? { title, cover, link } : null;
}

function HomeAside({
  site,
  categories,
  recommendedArticles,
  labels,
  messages,
  articleTotal,
  viewTotal,
}: {
  site: SiteInfo | null;
  categories: Category[];
  recommendedArticles: ArticleSummary[];
  labels: PublicLabel[];
  messages: { message: string }[];
  articleTotal: number;
  viewTotal: number;
}) {
  const searchLanguage = new URLSearchParams(window.location.search).get(
    "lang",
  );
  return (
    <aside className="home-aside" aria-label={t("网站侧栏", "Site sidebar")}>
      <section className="aside-profile">
        <div className="aside-avatar">
          {safeMediaUrl(site?.avatar)
            ? <img src={safeMediaUrl(site?.avatar)} alt={t("站长头像", "Site owner avatar")} />
            : <span aria-hidden="true">{(site?.web_name || "blog").trim()[0]}</span>}
        </div>
        <h2>{site?.web_name || "blog"}</h2>
        <div className="aside-stats">
          <span>
            {t("📖 文章", "📖 Articles")}
            <strong>{articleTotal}</strong>
          </span>
          <span>
            {t("📒 分类", "📒 Categories")}
            <strong>{categories.length}</strong>
          </span>
          <span>
            {t("🔥 访问量", "🔥 Views")}
            <strong>{viewTotal}</strong>
          </span>
        </div>
      </section>
      <form className="aside-search" action="/search" method="get">
        {searchLanguage && (
          <input type="hidden" name="lang" value={searchLanguage} />
        )}
        <label htmlFor="home-search">{t("搜索", "Search")}</label>
        <div>
          <input
            id="home-search"
            name="q"
            maxLength={200}
            placeholder={t("搜索文章", "Search articles")}
          />
          <button type="submit" aria-label={t("搜索", "Search")}>
            ⌕
          </button>
        </div>
      </form>
      {recommendedArticles.length > 0 && (
        <section className="aside-featured">
          <h2>{t("✧ 推荐位", "✧ Featured")}</h2>
          {recommendedArticles.slice(0, 2).map((item) => (
            <a key={item.id} href={languageHref(`/article/${item.id}`)}>
              {safeMediaUrl(item.article_cover) && (
                <img
                  src={safeMediaUrl(item.article_cover) || ""}
                  alt=""
                  loading="lazy"
                />
              )}
              <strong>{item.article_title}</strong>
            </a>
          ))}
        </section>
      )}
      {recommendedArticles.length > 0 && (
        <section className="aside-recommended">
          <h2>{t("🔥 推荐文章", "🔥 Recommended articles")}</h2>
          {recommendedArticles.map((item) => (
            <a href={languageHref(`/article/${item.id}`)} key={item.id}>
              {safeMediaUrl(item.article_cover) ? (
                <img
                  src={safeMediaUrl(item.article_cover) || ""}
                  alt=""
                  loading="lazy"
                />
              ) : (
                <span className="aside-recommend-cover">
                  {t("诗意生活", "A poetic life")}
                </span>
              )}
              <span>
                {item.article_title}
                <small>
                  ◷ {formatUtcTime(item.create_time) || t("最近", "Recently")}
                </small>
              </span>
            </a>
          ))}
        </section>
      )}
      {labels.length > 0 && (
        <section className="aside-labels">
          <h2>{t("🏷 标签", "🏷 Tags")}</h2>
          <div>
            {labels.slice(0, 28).map((item) => (
              <a
                key={item.id}
                href={languageHref(`/sort?sort_id=${item.sort_id}&label_id=${item.id}`)}
              >
                {item.label_name}
              </a>
            ))}
          </div>
        </section>
      )}
      {messages.length > 0 && (
        <section className="aside-latest">
          <h2>{t("💬 最新弹幕", "💬 Recent messages")}</h2>
          <div>
            {messages.slice(0, 9).map((item, index) => (
              <p key={index}>{item.message}</p>
            ))}
          </div>
        </section>
      )}
      {categories.length > 0 && (
        <section
          className="aside-categories"
          aria-label={t("分类速览", "Category overview")}
        >
          {categories.map((item, index) => (
            <a
              key={item.id}
              href={languageHref(`/sort?sort_id=${item.id}`)}
              style={{
                background: [
                  "linear-gradient(110deg,#358bff,#15c6ff)",
                  "linear-gradient(110deg,#18c9a7,#1eebeb)",
                  "linear-gradient(110deg,#ff6655,#ffbf37)",
                  "linear-gradient(110deg,#8c72e9,#d3a4f4)",
                ][index % 4],
              }}
            >
              <small>{t("速览", "Overview")}</small>
              <strong>{item.sort_name}</strong>
              <span>
                {item.sort_description ||
                  t("查看更多文章 →", "More articles →")}
              </span>
            </a>
          ))}
        </section>
      )}
    </aside>
  );
}

function Site() {
  const [site, setSite] = useState<SiteInfo | null>(null);
  const [stats, setStats] = useState<{
    article_count: number;
    view_count: number;
  } | null>(null);
  const [sections, setSections] = useState<HomeSection[]>([]);
  const [sectionItems, setSectionItems] = useState<
    Record<number, Page<ArticleSummary>>
  >({});
  const [article, setArticle] = useState<Article | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [recommendedArticles, setRecommendedArticles] = useState<
    ArticleSummary[]
  >([]);
  const [labels, setLabels] = useState<PublicLabel[]>([]);
  const [messages, setMessages] = useState<{ message: string }[]>([]);
  const [failure, setFailure] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [articleRead, setArticleRead] = useState<{ step: "detail" | "access" }>({ step: "detail" });
  const [articleFailure, setArticleFailure] = useState<{ message: string; retry: "detail" | "access" } | null>(null);
  const unlocking = useRef<AbortController | null>(null);
  const [accessTips, setAccessTips] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [pushOpen, setPushOpen] = useState(false);
  const articleId = /^\/article\/(\d+)$/.exec(window.location.pathname)?.[1];
  const push = useMemo(() => pushNotice(site?.notices), [site?.notices]);
  useEffect(() => {
    if (articleId || !push || !safeMediaUrl(push.link)) return;
    const key = `xocs-push:${push.link}`;
    try {
      if (window.localStorage.getItem(key) === "seen") return;
    } catch {
      /* Storage may be disabled. */
    }
    const timer = window.setTimeout(() => {
      setPushOpen(true);
      try {
        window.localStorage.setItem(key, "seen");
      } catch {
        /* Storage may be disabled. */
      }
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [articleId, push]);
  useEffect(() => {
    const controller = new AbortController();
    void request("/api/v1/site", isSiteInfo, { signal: controller.signal })
      .then(setSite)
      .catch(() => {
        if (!articleId && !controller.signal.aborted) {
          setFailure(t("网站信息加载失败", "Unable to load site information"));
        }
      });
    void request("/api/v1/site/stats", isSiteStats, {
      signal: controller.signal,
    })
      .then(setStats)
      .catch(() => {});
    void request("/api/v1/categories", isCategories, {
      signal: controller.signal,
    })
      .then(setCategories)
      .catch(() => {});
    if (!articleId)
      void request("/api/v1/articles?size=5&recommended=true", isArticlePage, {
        signal: controller.signal,
      })
        .then((result) => setRecommendedArticles(result.items))
        .catch(() => {});
    if (!articleId) {
      void request("/api/v1/labels", isPublicLabels, {
        signal: controller.signal,
      })
        .then(setLabels)
        .catch(() => {});
      void request("/api/v1/tree-hole?size=9", isWallPosts, {
        signal: controller.signal,
      })
        .then(setMessages)
        .catch(() => {});
    }
    if (!articleId)
      void request("/api/v1/home-sections", isHomeSections, {
        signal: controller.signal,
      })
        .then(setSections)
        .catch(() =>
          setFailure(t("首页栏目加载失败", "Unable to load home sections")),
        );
    return () => controller.abort();
  }, [articleId]);
  useEffect(() => {
    if (articleId || !sections.length) return;
    const controller = new AbortController();
    void Promise.all(
      sections.map(async (section) => {
        const filter =
          section.kind === "recommended"
            ? "&recommended=true"
            : section.kind === "category"
              ? `&sort_id=${section.sort_id}`
              : "";
        const result = await request(
          `/api/v1/articles?size=6${filter}`,
          isArticlePage,
          { signal: controller.signal },
        );
        return [section.id, result] as const;
      }),
    )
      .then((results) => {
        if (!controller.signal.aborted)
          setSectionItems(Object.fromEntries(results));
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setFailure(t("首页文章加载失败", "Unable to load home articles"));
      });
    return () => controller.abort();
  }, [articleId, sections]);
  useEffect(() => {
    if (!articleId) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setArticleFailure(null);
    const path = `/api/v1/articles/${articleId}`;
    async function readAccess() {
      try {
        const result = await request(`${path}/access`, isArticleAccess, options);
        if (controller.signal.aborted) return;
        if (result.password_required) {
          setNeedsPassword(true);
          setAccessTips(result.tips);
        } else {
          setArticleFailure({ message: t("文章加载失败", "Unable to load the article"), retry: "detail" });
        }
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (isApiClientError(reason) && reason.status === 404) {
          setArticleFailure({ message: t("文章不存在", "Article not found"), retry: "detail" });
        } else {
          setArticleFailure({ message: publicErrorMessage(reason), retry: "access" });
        }
      }
    }
    if (articleRead.step === "access") {
      void readAccess();
    } else {
      void request(path, isArticle, options)
        .then(value => { if (!controller.signal.aborted) setArticle(value); })
        .catch(reason => {
          if (controller.signal.aborted) return;
          if (isApiClientError(reason) && reason.status === 404) {
            void readAccess();
          } else {
            setArticleFailure({ message: publicErrorMessage(reason), retry: "detail" });
          }
        });
    }
    return () => {
      controller.abort();
      unlocking.current?.abort();
    };
  }, [articleId, articleRead]);

  async function unlock(event: React.FormEvent) {
    event.preventDefault();
    if (unlocking.current) return;
    const controller = new AbortController();
    unlocking.current = controller;
    try {
      const found = await request(
        `/api/v1/articles/${articleId}/unlock`,
        isArticle,
        { method: "POST", body: JSON.stringify({ password }), signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setArticle(found);
      setNeedsPassword(false);
      setFailure("");
      setPassword("");
    } catch (reason) {
      if (!controller.signal.aborted) setFailure(
        isApiClientError(reason) && [401, 403, 404].includes(reason.status)
          ? t("访问密码错误或文章不可用", "Incorrect password or article unavailable")
          : publicErrorMessage(reason),
      );
    } finally {
      if (unlocking.current === controller) unlocking.current = null;
    }
  }
  const latest = sections.find((section) => section.kind === "latest");
  return (
    <PublicChrome
      site={site}
      home={!articleId}
      title={article?.article_title || t("文章", "Articles")}
      cover={article?.article_cover}
      articleMeta={
        article
          ? {
              author: article.username,
              date: article.create_time,
              views: article.view_count,
              comments: article.comment_count,
              likes: article.like_count,
            }
          : undefined
      }
    >
      {failure && <p role="alert">{failure}</p>}
      {articleFailure && <p role="alert">
        {articleFailure.message}{" "}
        <button type="button" onClick={() => setArticleRead({ step: articleFailure.retry })}>
          {t("重试", "Try again")}
        </button>
      </p>}
      {articleId ? (
        article ? (
          <ReadingArticle article={article} />
        ) : needsPassword ? (
          <form
            className="reading-card password-form"
            onSubmit={(event) => void unlock(event)}
          >
            <h2>
              {t(
                "这篇文章需要访问密码",
                "This article requires an access password",
              )}
            </h2>
            {accessTips && <p>{accessTips}</p>}
            <label>
              {t("访问密码", "Access password")}
              <input
                type="password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <button type="submit">{t("阅读文章", "Read article")}</button>
          </form>
        ) : articleFailure ? null : (
          <p>{t("正在加载文章…", "Loading article…")}</p>
        )
      ) : (
        <div className="home-layout">
          <HomeAside
            site={site}
            categories={categories}
            recommendedArticles={recommendedArticles}
            labels={labels}
            messages={messages}
            articleTotal={
              stats?.article_count ??
              (latest ? sectionItems[latest.id]?.total || 0 : 0)
            }
            viewTotal={stats?.view_count || 0}
          />
          <div className="home-content">
            <div className="announcement">
              <span aria-hidden="true">🔊</span>
              <p>{noticeText(site?.notices)}</p>
            </div>
            {sections.map((section) => {
              const page = sectionItems[section.id];
              const more =
                section.kind === "category"
                  ? `/sort?sort_id=${section.sort_id}`
                  : section.kind === "recommended"
                    ? "/sort?recommended=1"
                    : "/sort";
              return (
                <section
                  className="home-section"
                  key={section.id}
                  aria-label={section.title}
                >
                  <div className="section-heading">
                    <h2>
                      <span className="section-squares" aria-hidden="true" />
                      {section.title}
                    </h2>
                    <a href={languageHref(more)}>
                      <span className="more-chevrons" aria-hidden="true">
                        ❯❯
                      </span>{" "}
                      {t("更多", "More")}
                    </a>
                  </div>
                  <div className="article-grid">
                    {page?.items.map((item) => (
                      <HomeArticleCard item={item} key={item.id} />
                    ))}
                  </div>
                  {page && page.items.length === 0 && (
                    <div className="public-empty-state home-empty-section">
                      <span aria-hidden="true">✎</span>
                      <h3>
                        {t(
                          "这个栏目还没有文章。",
                          "No articles in this section yet.",
                        )}
                      </h3>
                      <p>
                        {t(
                          "浏览其它分类，或到留言页分享你的想法。",
                          "Browse other categories, or leave a thought on the message wall.",
                        )}
                      </p>
                      <div>
                        <a href={languageHref("/sort")}>
                          {t("浏览文章", "Browse articles")}{" "}
                          <span aria-hidden="true">↗</span>
                        </a>
                        <a href={languageHref("/message")}>
                          {t("给我留言", "Leave a message")}{" "}
                          <span aria-hidden="true">↗</span>
                        </a>
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}
      {pushOpen && push && safeMediaUrl(push.link) && (
        <PublicDialog className="push-dialog" label={t("每日推荐", "Daily recommendation")}
          onClose={() => setPushOpen(false)}>
            <button
              className="push-close"
              type="button"
              aria-label={t("关闭每日推荐", "Close daily recommendation")}
              onClick={() => setPushOpen(false)}
            >
              ×
            </button>
            <h2>{t("每日推荐", "Daily recommendation")}</h2>
            <h3>{push.title}</h3>
            {safeMediaUrl(push.cover || null) && (
              <img
                src={safeMediaUrl(push.cover || null) || ""}
                alt={t("推荐封面", "Recommended cover")}
              />
            )}
            <a
              href={safeMediaUrl(push.link) || undefined}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setPushOpen(false)}
            >
              {t("立即前往 →", "Visit now →")}
            </a>
        </PublicDialog>
      )}
    </PublicChrome>
  );
}

function NotFoundPage() {
  return (
    <PublicChrome title={t("页面不存在", "Page not found")}>
      <section className="public-empty-state">
        <h2>{t("页面不存在", "Page not found")}</h2>
        <a href={languageHref("/")}>{t("返回首页", "Back to home")}</a>
      </section>
    </PublicChrome>
  );
}

export function mountApplication() {
  startServerCorners(document);
  const target = document.getElementById("root");
  if (!target) throw new Error("Missing Blog root element");
  const root = createRoot(target);
  flushSync(() =>
    root.render(
      <StrictMode>
        <div
          style={{ display: "contents" }}
          onClickCapture={preserveLinkLanguage}
        >
          {window.location.pathname.startsWith("/admin") ? (
            <div className="xocs-admin-app" data-xcss-scope="">
              <AdminApp />
            </div>
          ) : [
              "/jotting",
              "/menory",
              "/message",
              "/favorite",
              "/travel",
              "/love",
              "/sort",
              "/search",
              "/letter",
            ].includes(window.location.pathname) ? (
            <PublicExtras />
          ) : window.location.pathname === "/" ||
            /^\/article\/[^/]+$/.test(window.location.pathname) ? (
            <Site />
          ) : (
            <NotFoundPage />
          )}
        </div>
      </StrictMode>,
    ),
  );
  document.documentElement.dataset.blogRuntime = "react";
}
