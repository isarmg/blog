import { safeMediaUrl } from "../../shared/site-media";
import { formatUtcTime } from "../../shared/utc-time";
import {
  isArticlePage,
  isCategories,
  isHomeSections,
  isPublicLabels,
  isSiteInfo,
  isSiteStats,
  isWallPosts,
  type HomeSection,
  type ArticleSummary,
  type Category,
  type Page,
  type PublicLabel,
  type SiteInfo,
} from "../../api/contracts";
import { request } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useMemo, useState } from "react";
import { SlidingTitle } from "../../shared/SlidingTitle";
import { languageHref } from "../../shared/language";
import { PublicChrome } from "../PublicChrome";
import { PublicDialog } from "../../shared/MediaPreview";

const avatarNameSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : undefined;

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
  const siteName = site?.web_name || "blog";
  const avatar = safeMediaUrl(site?.avatar);
  const avatarName = siteName.trim();
  const initial =
    avatarNameSegmenter?.segment(avatarName).containing(0)?.segment ??
    Array.from(avatarName)[0];
  return (
    <aside className="home-aside" aria-label={t("网站侧栏", "Site sidebar")}>
      <section className="aside-profile">
        <div className="aside-avatar">
          {avatar
            ? <img src={avatar} alt={t("站长头像", "Site owner avatar")} />
            : <span aria-hidden="true">{initial}</span>}
        </div>
        <h2>{siteName}</h2>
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
        <div className="aside-search-field">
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

const recommendationFilter = "&recommended=true";

function articleFilter(section: HomeSection) {
  switch (section.kind) {
    case "latest": return "";
    case "recommended": return recommendationFilter;
    case "category": return `&sort_id=${section.sort_id}`;
  }
}

export function HomePage() {
  const [site, setSite] = useState<SiteInfo | null>(null);
  const [stats, setStats] = useState<{ article_count: number; view_count: number } | null>(null);
  const [sections, setSections] = useState<HomeSection[]>([]);
  const [articlePages, setArticlePages] = useState<Partial<Record<string, Page<ArticleSummary>>>>({});
  const [categories, setCategories] = useState<Category[]>([]);
  const [recommendedArticles, setRecommendedArticles] = useState<ArticleSummary[]>([]);
  const [labels, setLabels] = useState<PublicLabel[]>([]);
  const [messages, setMessages] = useState<{ message: string }[]>([]);
  const [failure, setFailure] = useState("");
  const [pushOpen, setPushOpen] = useState(false);
  const push = useMemo(() => pushNotice(site?.notices), [site?.notices]);
  useEffect(() => {
    if (!push || !safeMediaUrl(push.link)) return;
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
  }, [push]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const recommendations = request(`/api/v1/articles?size=6${recommendationFilter}`, isArticlePage, options);

    async function loadSections() {
      const loaded = await request("/api/v1/home-sections", isHomeSections, options).catch(() => {
        if (!options.signal.aborted)
          setFailure(t("首页栏目加载失败", "Unable to load home sections"));
        return null;
      });
      if (!loaded || options.signal.aborted) return;
      setSections(loaded);

      // Publish each source as it arrives, including the sidebar's shared recommendations.
      for (const filter of new Set(loaded.map(articleFilter))) {
        const page = filter === recommendationFilter
          ? recommendations
          : request(`/api/v1/articles?size=6${filter}`, isArticlePage, options);
        void page.then((result) => {
          if (!options.signal.aborted)
            setArticlePages((pages) => ({ ...pages, [filter]: result }));
        }).catch(() => {
          if (!options.signal.aborted)
            setFailure(t("首页文章加载失败", "Unable to load home articles"));
        });
      }
    }

    void request("/api/v1/site", isSiteInfo, options)
      .then(setSite)
      .catch(() => {
        if (!options.signal.aborted)
          setFailure(t("网站信息加载失败", "Unable to load site information"));
      });
    // Sidebar sections fall back to their initial values when optional data is unavailable.
    void request("/api/v1/site/stats", isSiteStats, options).then(setStats).catch(() => {});
    void request("/api/v1/categories", isCategories, options).then(setCategories).catch(() => {});
    void recommendations
      .then((result) => {
        if (!options.signal.aborted) setRecommendedArticles(result.items.slice(0, 5));
      })
      .catch(() => {});
    void request("/api/v1/labels", isPublicLabels, options).then(setLabels).catch(() => {});
    void request("/api/v1/tree-hole?size=9", isWallPosts, options).then(setMessages).catch(() => {});
    void loadSections();
    return () => controller.abort();
  }, []);
  return (
    <PublicChrome site={site} home>
      {failure && <p role="alert">{failure}</p>}
      <div className="home-layout">
        <HomeAside
          site={site}
          categories={categories}
          recommendedArticles={recommendedArticles}
          labels={labels}
          messages={messages}
          articleTotal={stats?.article_count ?? articlePages[""]?.total ?? 0}
          viewTotal={stats?.view_count || 0}
        />
        <div className="home-content">
          <div className="announcement">
            <span aria-hidden="true">🔊</span>
            <p>{noticeText(site?.notices)}</p>
          </div>
          {sections.map((section) => {
            const page = articlePages[articleFilter(section)];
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
