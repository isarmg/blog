import { formatUtcTime } from "../../shared/utc-time";
import { isArticlePage } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { ArticleCard } from "../ArticleCard";
import { ArticleCardCover } from "../ArticleCardCover";
import { BrowseError, BrowsePager, useBrowseFocus } from "../BrowsePager";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { PublicChrome } from "../PublicChrome";
import { publicCorner } from "../public-corners";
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

function SearchForm({ term, onSearch }: { term: string; onSearch: (term: string) => void }) {
  const [draft, setDraft] = useState(term);
  useEffect(() => setDraft(term), [term]);
  function submit(event: FormEvent) {
    event.preventDefault();
    onSearch(draft.trim());
  }
  return (
    <form className="search-form" onSubmit={submit}>
      <input
        ref={publicCorner.control}
        aria-label={t("搜索标题或正文", "Search titles or content")}
        value={draft}
        maxLength={200}
        placeholder={t("搜索标题或正文", "Search titles or content")}
        onChange={(event) => setDraft(event.target.value)}
      />
      <button ref={publicCorner.control} type="submit">{t("搜索", "Search")}</button>
    </form>
  );
}

function rememberOpenedResult(event: MouseEvent<HTMLElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
  const href = event.target.closest<HTMLAnchorElement>("a.original-list-card")?.href;
  if (href) window.history.replaceState({ ...window.history.state, searchReturnHref: href }, "");
}

export function SearchPage() {
  const { params, navigate } = useBrowseParams();
  const term = (params.get("q") || "").trim(),
    page = browsePage(params),
    setPage = (value: number) => navigate({ page: pageParam(value) });
  const data = useBrowseData(
    term
      ? `/api/v1/articles?search=${encodeURIComponent(term)}&page=${page}&size=12`
      : null,
    isArticlePage,
    t("搜索失败", "Search failed"),
  );
  const result = data.value;
  const { resultsRef, pagerRef, retryProps } = useBrowseFocus(data);
  const returnHandled = useRef(false);
  useLayoutEffect(() => {
    if (!result || returnHandled.current) return;
    returnHandled.current = true;
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const href: unknown = window.history.state?.searchReturnHref;
    if (navigation?.type !== "back_forward" || typeof href !== "string" ||
        document.activeElement !== document.body) return;
    const links = resultsRef.current?.querySelectorAll<HTMLAnchorElement>("a.original-list-card");
    const opened = links && [...links].find(link => link.href === href);
    opened?.focus({ preventScroll: true });
    opened?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  }, [result, resultsRef]);
  const matchTerm = result?.items.length ? term : "";
  const pattern = useMemo(
    () => matchTerm ? new RegExp(matchTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu") : null,
    [matchTerm],
  );
  useCorrectedPage(result, page, navigate);
  function search(next: string) {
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
      <SearchForm term={term} onSearch={search} />
      <BrowseError error={data.error} {...retryProps} />
      <div role="status" aria-atomic="true">
        {data.busy && <p>{t("正在搜索…", "Searching…")}</p>}
        {term && result && (
          <p className="original-search-count">
            “{term}
            {t("” 找到 ", "” found ")}
            {result.total}
            {t(" 篇文章；标题匹配优先。", " articles; title matches come first.")}
          </p>
        )}
      </div>
      <section
        ref={resultsRef}
        onClick={rememberOpenedResult}
        className="original-article-list"
        tabIndex={-1}
        aria-label={t("搜索结果", "Search results")}
      >
        <h2>{t("🍃 发现", "🍃 Discover")}</h2>
        {(!term || result?.items.length === 0) && (
          <div className="public-empty-state search-empty-state" ref={publicCorner.card}>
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
          <ArticleCard className="original-list-card" article={item} key={item.id}>
            <ArticleCardCover
              className="original-list-cover"
              src={safeHttpUrl(item.article_cover)}
            />
            <div className="original-list-body">
              <small>
                {item.search_snippet
                  ? t("正文匹配", "Content match")
                  : t("标题匹配", "Title match")}{" "}
                · <span>{formatUtcTime(item.create_time) || "—"}</span>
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
          </ArticleCard>
        ))}
        <BrowsePager
          ref={pagerRef}
          data={data}
          page={page}
          visible={Boolean(term && (result || page > 1))}
          label={t("搜索结果分页", "Search result pages")}
          onPageChange={setPage}
        />
      </section>
    </PublicChrome>
  );
}
