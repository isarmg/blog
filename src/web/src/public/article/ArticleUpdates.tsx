import { formatUtcTime } from "../../shared/utc-time";
import { isArticleUpdates } from "../../api/contracts";
import { t } from "../../shared/i18n";
import { BrowseError } from "../BrowsePager";
import { useResource } from "../../shared/use-resource";
import { publicCorner } from "../public-corners";

export function ArticleUpdates({ articleId }: { articleId: number }) {
  const { value: items, error, retry } = useResource(
    `/api/v1/articles/${articleId}/news`,
    isArticleUpdates,
    t("最新进展加载失败", "Unable to load recent updates"),
    { detailedErrors: true },
  );
  if (!items?.length && !error) return null;
  return (
    <section className="article-updates" ref={publicCorner.card}>
      <h2>{t("最新进展", "Recent updates")}</h2>
      <BrowseError error={error} onRetry={retry} />
      {items?.length ? (
        <ol>
          {items.map((item) => (
            <li key={item.id}>
              <time dateTime={item.create_time || undefined}>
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
