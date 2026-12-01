import { formatUtcTime } from "../../shared/utc-time";
import {
  isArticlePage,
  isCategories,
  isPublicLabels,
  type ArticleSummary,
} from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { ArticleCard } from "../ArticleCard";
import { ArticleCardCover } from "../ArticleCardCover";
import { BrowseError, BrowsePager, useBrowseFocus } from "../BrowsePager";
import { PublicChrome } from "../PublicChrome";
import { publicCorner, useCornerRef } from "../public-corners";
import { languageHref } from "../../shared/language";
import {
  useBrowseParams,
  browsePage,
  pageParam,
  useCorrectedPage,
  useBrowseData,
} from "../browse";
import { safeHttpUrl } from "../http-url";

function articleExcerpt(value: string | null): string {
  if (!value) return "";
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_`~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(.{140}).+$/u, (_, prefix: string) => `${prefix.trimEnd()}…`);
}

function ArticleListCard({ item }: { item: ArticleSummary }) {
  const excerpt = articleExcerpt(item.search_snippet || item.excerpt);
  return (
    <ArticleCard className="original-list-card" article={item}>
      <ArticleCardCover
        className="original-list-cover"
        src={safeHttpUrl(item.article_cover)}
      />
      <div className="original-list-body">
        <small>
          {t("📅 发布于 ", "📅 Published ")}
          <span>{formatUtcTime(item.create_time) || t("最近", "Recently")}</span>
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
    </ArticleCard>
  );
}

function FilterLoadError({ data, waitingTarget, filters }: {
  data: { busy: boolean; error: string; retry: () => void };
  waitingTarget: RefObject<HTMLDivElement | null>;
  filters: RefObject<HTMLDivElement | null>;
}) {
  const retryButton = useRef<HTMLButtonElement>(null);
  const restoreFrom = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (data.busy) return;
    const target = restoreFrom.current;
    restoreFrom.current = null;
    if (!target || document.activeElement !== target) return;
    if (data.error) retryButton.current?.focus();
    else filters.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
  }, [data.busy, data.error, filters]);
  return (
    <BrowseError
      error={data.error}
      buttonRef={retryButton}
      onRetry={(event) => {
        if (event.currentTarget.matches(":focus-visible")) {
          restoreFrom.current = waitingTarget.current;
          restoreFrom.current?.focus();
        }
        data.retry();
      }}
    />
  );
}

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
  const category = categories.find((item) => item.id === selected);
  const missingCategory = selected > 0 && categoryData.value !== null && !category;
  const missingLabel = Boolean(category) && label > 0 && labelData.value !== null &&
    !labels.some((item) => item.id === label);
  const checkingFilter = selected > 0 && (categoryData.busy || (label > 0 && labelData.busy));
  const settlingFilter = checkingFilter || missingCategory || missingLabel;
  useEffect(() => {
    if (missingCategory) navigate({ sort_id: null, label_id: null, page: null }, true);
    else if (missingLabel) navigate({ label_id: null, page: null }, true);
  }, [missingCategory, missingLabel, navigate]);
  const categoryFilters = useRef<HTMLDivElement>(null);
  const labelFilters = useRef<HTMLDivElement>(null);
  const categoryPanelRef = useCornerRef("panel", categoryFilters);
  const labelPanelRef = useCornerRef("panel", labelFilters);
  const { resultsRef, pagerRef, retryProps } = useBrowseFocus(articleData);
  useCorrectedPage(settlingFilter ? null : articles, page, navigate);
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
      title={category?.sort_name || t("文章分类", "Article categories")}
      subtitle={t(
        "就算风吹散了冰雪，想念也会留下来。",
        "Memories remain after the snow has melted.",
      )}
    >
      <div
        ref={categoryPanelRef}
        className="original-tag-panel original-category-panel"
        role="group"
        aria-label={t("文章分类", "Article categories")}
        tabIndex={-1}
      >
        <button
          type="button"
          ref={publicCorner.control}
          className={selected === 0 ? "active" : ""}
          aria-pressed={selected === 0}
          onClick={() => choose(0)}
        >
          {t("全部 ", "All ")}
          <small>
            {categories.reduce((sum, item) => sum + item.article_count, 0)}
          </small>
        </button>
        <button
          type="button"
          ref={publicCorner.control}
          className={selected === -1 ? "active" : ""}
          aria-pressed={selected === -1}
          onClick={() => choose(-1)}
        >
          {t("推荐", "Recommended")}
        </button>
        {categories.map((item) => (
          <button
            type="button"
            ref={publicCorner.control}
            className={selected === item.id ? "active" : ""}
            aria-pressed={selected === item.id}
            key={item.id}
            onClick={() => choose(item.id)}
          >
            {item.sort_name} <small>{item.article_count}</small>
          </button>
        ))}
      </div>
      {selected > 0 && labels.length > 0 && (
        <div
          ref={labelPanelRef}
          className="original-tag-panel original-label-panel"
          role="group"
          aria-label={t("文章标签", "Article tags")}
        >
          <button
            type="button"
            ref={publicCorner.control}
            className={label === 0 ? "active" : ""}
            aria-pressed={label === 0}
            onClick={() => chooseLabel(0)}
          >
            {t("全部标签 ", "All tags ")}
            <small>{category?.article_count ?? 0}</small>
          </button>
          {labels.map((item) => (
            <button
              type="button"
              ref={publicCorner.control}
              className={label === item.id ? "active" : ""}
              aria-pressed={label === item.id}
              onClick={() => chooseLabel(item.id)}
              key={item.id}
            >
              {item.label_name} <small>{item.article_count}</small>
            </button>
          ))}
        </div>
      )}
      <FilterLoadError data={categoryData} waitingTarget={categoryFilters} filters={categoryFilters} />
      <FilterLoadError data={labelData} waitingTarget={categoryFilters} filters={labelFilters} />
      <BrowseError error={articleData.error} {...retryProps} />
      {(articleData.busy || (settlingFilter && articles?.total === 0)) && (
        <p role="status">{t("正在加载文章…", "Loading articles…")}</p>
      )}
      <section
        ref={resultsRef}
        className="original-article-list"
        tabIndex={-1}
        aria-label={t("文章列表", "Article list")}
      >
        <h2>{t("🍃 发现", "🍃 Discover")}</h2>
        {articles?.items.map((item) => (
          <ArticleListCard item={item} key={item.id} />
        ))}
        {!settlingFilter && articles?.total === 0 && (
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
        <BrowsePager
          ref={pagerRef}
          data={articleData}
          page={page}
          visible={page > 1 || Boolean(articles?.total)}
          label={t("文章分页", "Article pages")}
          onPageChange={setPage}
        >
          {articles && t("第 {0} 页 · 共 {1} 篇", "Page {0} · {1} articles", [page, articles.total])}
        </BrowsePager>
      </section>
    </PublicChrome>
  );
}
