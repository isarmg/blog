import { isStatistics } from "../../api/admin-contracts";
import { t } from "../../shared/i18n";
import { useAdminApplication } from "../shell";
import { ErrorState, LoadingState, PageHeader, Table } from "../ui";
import { adminNavigationGroups } from "../AdminWorkspace";
import { useResource } from "../../shared/use-resource";

export function DashboardPage() {
  const { client } = useAdminApplication();
  const { value: stats, error: failure, retry: reload } = useResource(
    "/api/v1/content/statistics",
    isStatistics,
    t("统计信息加载失败", "Unable to load statistics"),
    { read: client.request },
  );
  const metrics = stats
    ? ([
        [t("文章", "Articles"), stats.articles],
        [t("评论", "Comments"), stats.comments],
        [t("用户", "Users"), stats.members],
        [t("分类", "Categories"), stats.categories],
      ] as const)
    : [];
  return (
    <section className="blog-content-stack">
      <PageHeader>
        <div>
          <h1>{t("总览", "Overview")}</h1>
          <p>
            {t("网站内容与社区状态。", "Site content and community status.")}
          </p>
        </div>
      </PageHeader>
      {failure && (
        <ErrorState onRetry={reload}>
          {failure}
        </ErrorState>
      )}
      {stats ? (
        <Table
          className="blog-statistics-table"
          aria-label={t("网站统计", "Site statistics")}
        >
          <thead>
            <tr>
              <th scope="col">{t("指标", "Metric")}</th>
              <th scope="col">{t("数量", "Count")}</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{value.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        !failure && <LoadingState />
      )}
      <div className="dashboard-panels">
        {adminNavigationGroups.map((group) => (
          <section className="blog-content-panel" key={group.id}>
            <h2>{group.title}</h2>
            <nav aria-label={group.title}>
              {group.pages.map((item) => (
                <a key={item.id} href={`#${item.id}`} className="blog-button">
                  {item.label}
                </a>
              ))}
            </nav>
          </section>
        ))}
      </div>
    </section>
  );
}
