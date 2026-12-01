import { formatUtcTime } from "../../shared/utc-time";
import { isNews } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { BrowseError } from "../BrowsePager";
import { useBrowseData } from "../browse";
import { publicCorner } from "../public-corners";

export function ArticleNews({ articleId }: { articleId: number }) {
  const { value: items, error, retry } = useBrowseData(
    `/api/v1/articles/${articleId}/news`,
    isNews,
    t("最新进展加载失败", "Unable to load recent updates"),
    true,
  );
  if (!items?.length && !error) return null;
  return (
    <section className="article-news" ref={publicCorner.card}>
      <h2>{t("最新进展", "Recent updates")}</h2>
      <BrowseError error={error} onRetry={retry} />
      {items?.length ? (
        <ol>
          {items.map((item) => (
            <li key={item.id}>
              <time>
                {formatUtcTime(item.create_time) ||
                  t("最近", "Recently")}
              </time>
              <p>{item.content}</p>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
