import { formatUtcTime } from "../../shared/utc-time";
import { isArticlePage } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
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

function Highlight({ text, pattern }: { text: string; pattern: RegExp | null }) {
  if (!pattern) return text;
  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(start, match.index), <mark key={match.index}>{match[0]}</mark>);
    start = match.index + match[0].length;
  }
  parts.push(text.slice(start));
  return <>{parts}</>;
}

export function SearchPage() {
  const { params, navigate } = useBrowseParams();
  const term = (params.get("q") || "").trim(),
    page = browsePage(params),
    setPage = (value: number) => navigate({ page: pageParam(value) });
  const [draft, setDraft] = useState(term);
  useEffect(() => setDraft(term), [term]);
  const data = useBrowseData(
    term
      ? `/api/v1/articles?search=${encodeURIComponent(term)}&page=${page}&size=12`
      : null,
    isArticlePage,
    t("搜索失败", "Search failed"),
  );
  const result = data.value,
    error = data.error;
  const matchTerm = result?.items.length ? term : "";
  const pattern = useMemo(
    () => matchTerm ? new RegExp(matchTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu") : null,
    [matchTerm],
  );
  useCorrectedPage(result, page, navigate);
  function submit(event: FormEvent) {
    event.preventDefault();
    const next = draft.trim();
    if (next === term && page === 1) data.retry();
    navigate({ q: next || null, page: null });
  }
  return (
    <PublicChrome
      title={t("搜索文章", "Search articles")}
      subtitle={t(
        "在文字里寻找熟悉的故事。",
        "Find familiar stories in these words.",
      )}
    >
      <form className="search-form" onSubmit={submit}>
        <input
          aria-label={t("搜索标题或正文", "Search titles or content")}
          value={draft}
          maxLength={200}
          placeholder={t("搜索标题或正文", "Search titles or content")}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit">{t("搜索", "Search")}</button>
      </form>
      {error && (
        <p role="alert">
          {error}{" "}
          <button type="button" onClick={data.retry}>
            {t("重试", "Try again")}
          </button>
        </p>
      )}
      {data.busy && <p role="status">{t("正在搜索…", "Searching…")}</p>}
      {term && result && (
        <p className="original-search-count">
          “{term}
          {t("” 找到 ", "” found ")}
          {result?.total ?? 0}
          {t(" 篇文章；标题匹配优先。", " articles; title matches come first.")}
        </p>
      )}
      <div className="original-article-list">
        <h2>{t("🍃 发现", "🍃 Discover")}</h2>
        {(!term || result?.items.length === 0) && (
          <div className="public-empty-state search-empty-state">
            <span aria-hidden="true">⌕</span>
            <h3>
              {term
                ? t("没有找到匹配的文章", "No matching articles")
                : t("输入关键词开始搜索", "Enter a keyword to start searching")}
            </h3>
            <p>
              {term
                ? t(
                    "试试其它关键词，或浏览全部文章。",
                    "Try another keyword, or browse all articles.",
                  )
                : t(
                    "可以搜索文章标题，也可以寻找正文里的一句话。",
                    "Search for an article title or a phrase from its content.",
                  )}
            </p>
            <a href={languageHref("/sort")}>
              {t("浏览全部文章", "Browse all articles")}{" "}
              <span aria-hidden="true">↗</span>
            </a>
          </div>
        )}
        {result?.items.map((item) => (
          <a
            className="original-list-card"
            href={languageHref(`/article/${item.id}`)}
            key={item.id}
          >
            <div className="original-list-cover">
              {safeHttpUrl(item.article_cover) ? (
                <img
                  src={safeHttpUrl(item.article_cover) || ""}
                  alt=""
                  loading="lazy"
                />
              ) : (
                <span>
                  {t("遇事不决，可问春风", "Let the spring breeze guide you")}
                </span>
              )}
            </div>
            <div className="original-list-body">
              <small>
                {item.search_snippet
                  ? t("正文匹配", "Content match")
                  : t("标题匹配", "Title match")}{" "}
                · {formatUtcTime(item.create_time) || "—"}
              </small>
              <h3>
                <Highlight text={item.article_title} pattern={pattern} />
              </h3>
              {item.search_snippet && (
                <p className="search-snippet">
                  <Highlight text={item.search_snippet} pattern={pattern} />
                </p>
              )}
              <span className="original-list-tag">
                {item.view_status
                  ? t("公开", "Public")
                  : t("需要访问密码", "Access password required")}
              </span>
            </div>
          </a>
        ))}
        {result && (
          <div className="pager">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              {t("上一页", "Previous page")}
            </button>
            <span>{t("第 {0} 页", "Page {0}", [page])}</span>
            <button
              disabled={page * 12 >= result.total}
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
