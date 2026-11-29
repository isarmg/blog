import { formatUtcTime } from "../../shared/utc-time";
import { isArticlePage } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { BrowseError, BrowsePager, useBrowseFocus } from "../BrowsePager";
import { PublicChrome } from "../PublicChrome";
import { languageHref } from "../../shared/language";
import { SlidingTitle } from "../../shared/SlidingTitle";
import { ReferencePetals } from "../ReferencePetals";
import { useBrowseParams, browsePage, pageParam, useBrowseData } from "../browse";
import { safeHttpUrl } from "../http-url";

export function JourneyPage() {
  const { params, navigate } = useBrowseParams();
  const page = browsePage(params),
    setPage = (value: number) => navigate({ page: pageParam(value) });
  const data = useBrowseData(
    `/api/v1/articles?page=${page}&size=20`,
    isArticlePage,
    t("游记加载失败", "Unable to load travels"),
  );
  const result = data.value;
  const { resultsRef, pagerRef, retryProps } = useBrowseFocus(data);
  return (
    <PublicChrome title="blog">
      <ReferencePetals />
      <section
        ref={resultsRef}
        className="journey-page"
        tabIndex={-1}
        aria-label={t("游记时间线", "Travel timeline")}
      >
        <header>
          <strong>{t("时间线", "Timeline")}</strong>
          <small>{t("灵魂在路上", "The soul is walking")}</small>
        </header>
        <BrowseError error={data.error} {...retryProps} />
        {data.busy && (
          <p role="status">{t("正在加载文章…", "Loading articles…")}</p>
        )}
        <div className="journey-grid">
          {result?.items.map((item, index) => {
            const row = Math.floor(index / 5),
              reverse = row % 2 === 1,
              turn = index % 5 === 4,
              more = index < result.items.length - 1;
            return (
              <a
                href={languageHref(`/article/${item.id}`)}
                className={`journey-item${reverse ? " journey-reverse" : ""}`}
                key={item.id}
                style={{
                  gridColumn: reverse ? 5 - (index % 5) : (index % 5) + 1,
                  gridRow: row + 1,
                }}
              >
                <span className="journey-image">
                  <span className="journey-picture">
                    {safeHttpUrl(item.article_cover) ? (
                      <img
                        src={safeHttpUrl(item.article_cover) || ""}
                        alt=""
                        loading="lazy"
                      />
                    ) : (
                      <span>xocs</span>
                    )}
                  </span>
                  {more && (
                    <span
                      className={`journey-connector${turn ? " journey-turn" : ""}`}
                      aria-hidden="true"
                    />
                  )}
                </span>
                <strong>
                  <SlidingTitle text={item.article_title} />
                </strong>
                <small>
                  <time dateTime={item.create_time || undefined}>
                    {formatUtcTime(item.create_time) || t("最近", "Recently")}
                  </time>
                  <span>{result.total - index - (page - 1) * result.size}</span>
                </small>
              </a>
            );
          })}
        </div>
        {result?.items.length === 0 && (
          <p className="journey-empty">
            {t("时光里的故事，正在路上。", "More stories are on their way.")}
          </p>
        )}
        <BrowsePager
          ref={pagerRef}
          data={data}
          page={page}
          visible={Boolean(result && (result.total > result.size || page > 1))}
          label={t("游记分页", "Travel pages")}
          onPageChange={setPage}
        />
      </section>
    </PublicChrome>
  );
}
