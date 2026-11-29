import { formatUtcTime } from "../../shared/utc-time";
import {
  isArticlePage,
  isCategories,
  isPublicLabels,
  type ArticleSummary,
} from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { PublicChrome } from "../PublicChrome";
import { languageHref } from "../../shared/language";
import {
  useBrowseParams,
  browsePage,
  pageParam,
  useCorrectedPage,
  useBrowseData,
} from "../browse";
import { safeHttpUrl } from "../http-url";

function articleExcerpt(
  value: string | null | undefined,
  limit = 115,
): string {
  if (!value) return "";
  const plain = value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_`~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > limit ? `${plain.slice(0, limit).trimEnd()}…` : plain;
}

function ArticleListCard({ item }: { item: ArticleSummary }) {
  const cover = safeHttpUrl(item.article_cover);
  const excerpt = articleExcerpt(item.search_snippet || item.excerpt, 140);
  return (
    <a className="original-list-card" href={languageHref(`/article/${item.id}`)}>
      <div className="original-list-cover">
        {cover ? (
          <img src={cover} alt="" loading="lazy" />
        ) : (
          <span>
            {t("遇事不决，可问春风", "Let the spring breeze guide you")}
          </span>
        )}
      </div>
      <div className="original-list-body">
        <small>
          {t("📅 发布于 ", "📅 Published ")}
          {formatUtcTime(item.create_time) || t("最近", "Recently")}
        </small>
        <h3>{item.article_title}</h3>
        <p className="original-list-stats">
          🔥 {item.view_count}
          {t(" 热度 📝 ", " views 📝 ")}
          {item.comment_count}
          {t(" 条评论 🧡 ", " comments 🧡 ")}
          {item.like_count}
          {t(" 点赞", " likes")}
        </p>
        {excerpt && <p className="original-list-excerpt">{excerpt}</p>}
        <span className="original-list-tags">
          <span>📁 {item.sort_name || t("记录", "Articles")}</span>
          {item.label_name && <span>🏷 {item.label_name}</span>}
          {item.view_status === 0 && (
            <span>{t("🔒 需要密码", "🔒 Password required")}</span>
          )}
        </span>
      </div>
    </a>
  );
}

// Keep each result tied to its request, including same-query retries.

export function CategoriesPage() {
  const { params, navigate } = useBrowseParams();
  const initial =
    params.get("recommended") === "1" ? -1 : Number(params.get("sort_id") || 0);
  const initialLabel = Number(params.get("label_id") || 0);
  const selected = Number.isInteger(initial) ? initial : 0,
    label = Number.isInteger(initialLabel) ? initialLabel : 0;
  const page = browsePage(params),
    setPage = (value: number) => navigate({ page: pageParam(value) });
  const categoryData = useBrowseData(
    "/api/v1/categories",
    isCategories,
    t("分类加载失败", "Unable to load categories"),
  );
  const labelData = useBrowseData(
    selected > 0 ? `/api/v1/labels?sort_id=${selected}` : null,
    isPublicLabels,
    t("标签加载失败", "Unable to load tags"),
  );
  const filter =
    selected === -1
      ? "&recommended=true"
      : selected > 0
        ? `&sort_id=${selected}${label > 0 ? `&label_id=${label}` : ""}`
        : "";
  const articleData = useBrowseData(
    `/api/v1/articles?page=${page}&size=12${filter}`,
    isArticlePage,
    t("文章加载失败", "Unable to load articles"),
  );
  const categories = categoryData.value || [],
    labels = labelData.value || [],
    articles = articleData.value;
  useCorrectedPage(articles, page, navigate);
  function choose(value: number) {
    navigate({
      sort_id: value > 0 ? String(value) : null,
      recommended: value === -1 ? "1" : null,
      label_id: null,
      page: null,
    });
  }
  function chooseLabel(value: number) {
    navigate({ label_id: value > 0 ? String(value) : null, page: null });
  }
  return (
    <PublicChrome
      title={
        categories.find((item) => item.id === selected)?.sort_name ||
        t("文章分类", "Article categories")
      }
      subtitle={t(
        "就算风吹散了冰雪，想念也会留下来。",
        "Memories remain after the snow has melted.",
      )}
    >
      <div className="original-tag-panel original-category-panel">
        <button
          className={selected === 0 ? "active" : ""}
          onClick={() => choose(0)}
        >
          {t("全部 ", "All ")}
          <small>
            {categories.reduce((sum, item) => sum + item.article_count, 0)}
          </small>
        </button>
        <button
          className={selected === -1 ? "active" : ""}
          onClick={() => choose(-1)}
        >
          {t("推荐", "Recommended")}
        </button>
        {categories.map((item) => (
          <button
            className={selected === item.id ? "active" : ""}
            key={item.id}
            onClick={() => choose(item.id)}
          >
            {item.sort_name} <small>{item.article_count}</small>
          </button>
        ))}
      </div>
      {selected > 0 && labels.length > 0 && (
        <div className="original-tag-panel original-label-panel">
          <button
            className={label === 0 ? "active" : ""}
            onClick={() => chooseLabel(0)}
          >
            {t("全部标签 ", "All tags ")}
            <small>
              {categories.find((item) => item.id === selected)?.article_count ||
                0}
            </small>
          </button>
          {labels.map((item) => (
            <button
              className={label === item.id ? "active" : ""}
              onClick={() => chooseLabel(item.id)}
              key={item.id}
            >
              {item.label_name} <small>{item.article_count}</small>
            </button>
          ))}
        </div>
      )}
      {[categoryData, labelData, articleData].map(
        (data, index) =>
          data.error && (
            <p role="alert" key={index}>
              {data.error}{" "}
              <button type="button" onClick={data.retry}>
                {t("重试", "Try again")}
              </button>
            </p>
          ),
      )}
      {articleData.busy && (
        <p role="status">{t("正在加载文章…", "Loading articles…")}</p>
      )}
      <div className="original-article-list">
        <h2>{t("🍃 发现", "🍃 Discover")}</h2>
        {articles?.items.map((item) => (
          <ArticleListCard item={item} key={item.id} />
        ))}
        {articles?.items.length === 0 && (
          <div className="original-empty-articles">
            <span aria-hidden="true">✿</span>
            <h3>{t("还没有文章", "No articles yet")}</h3>
            <p>
              {selected > 0
                ? t(
                    "这个分类的故事还在路上。",
                    "Stories for this category are on their way.",
                  )
                : t("第一篇记录正在路上。", "The first story is on its way.")}
            </p>
            <a href={languageHref("/")}>{t("回到首页", "Back to home")}</a>
          </div>
        )}
        {articles && (articles.total > 0 || page > 1) && (
          <div className="pager">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              {t("上一页", "Previous page")}
            </button>
            <span>
              {t("第 {0} 页 · 共 {1} 篇", "Page {0} · {1} articles", [
                page,
                articles.total,
              ])}
            </span>
            <button
              disabled={page * 12 >= articles.total}
              onClick={() => setPage(page + 1)}
            >
              {t("下一页", "Next page")}
            </button>
          </div>
        )}
      </div>
    </PublicChrome>
  );
}
