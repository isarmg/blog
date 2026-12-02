import { usePageResource } from "../../shared/page-resource";
import { formatUtcTime } from "../../shared/utc-time";
import { safeHttpUrl } from "../../shared/site-media";
import { isArticlePage } from "../../api/contracts";
import { t } from "../../shared/i18n";
import { BrowseError, BrowsePager, useBrowseFocus } from "../BrowsePager";
import { PublicPageLayout } from "../PublicPageLayout";
import { languageHref } from "../../shared/language";
import { FallingPetals } from "../FallingPetals";
import { useBrowseParams, useCorrectedPage } from "../browse";

import { publicCorner } from "../public-corners";

export function JourneyPage() {
  const title = t("游记", "Travels");
  const { navigate, page, setPage } = useBrowseParams();
  const data = usePageResource(
    `/api/v1/articles?page=${page}&size=20`,
    isArticlePage,
    page, 20,
    t("游记加载失败", "Unable to load travels"),
  );
  const result = data.value;
  const { resultsRef, pagerRef, retryProps } = useBrowseFocus(data);
  useCorrectedPage(result, page, navigate);
  return (
    <PublicPageLayout plainHeader title={title}>
      <FallingPetals />
      <section
        ref={resultsRef}
        className="journey-page"
        tabIndex={-1}
        aria-label={t("游记时间线", "Travel timeline")}
      >
        <header>
          <h1 className="public-compact-page-title">{title}</h1>
          <small>{t("灵魂在路上", "The soul is walking")}</small>
        </header>
        <BrowseError error={data.error} {...retryProps} />
        {data.busy && (
          <p role="status">{t("正在加载文章…", "Loading articles…")}</p>
        )}
        <div className="journey-grid">
          {result?.items.map((item, index) => {
            const row = Math.floor(index / 5),
              column = index % 5,
              reverse = row % 2 === 1,
              turn = column === 4,
              more = index < result.items.length - 1;
            const cover = safeHttpUrl(item.article_cover);
            return (
              <a
                href={languageHref(`/article/${item.id}`)}
                className={`journey-item${reverse ? " journey-reverse" : ""}`}
                key={item.id}
                style={{
                  gridColumn: reverse ? 5 - column : column + 1,
                  gridRow: row + 1,
                }}
              >
                <span className="journey-image">
                  <span ref={publicCorner.photo} className="journey-picture">
                    {cover && <img src={cover} alt="" loading="lazy" />}
                  </span>
                </span>
                {more && (
                  <span
                    className={`journey-connector${turn ? " journey-turn" : ""}`}
                    aria-hidden="true"
                  />
                )}
                <strong>{item.article_title}</strong>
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
        {result?.total === 0 && (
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
    </PublicPageLayout>
  );
}
