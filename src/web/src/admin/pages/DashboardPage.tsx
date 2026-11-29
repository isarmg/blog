import { isStatistics, type Statistics } from "../../api/admin-contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useState } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import { ErrorState, LoadingState, PageHeader, Table } from "@xcss/web/admin-ui";
import { adminGroups } from "../AdminLayout";

export function DashboardPage() {
  const { client } = useAdminApplication();
  const [stats, setStats] = useState<Statistics | null>(null);
  const [failure, setFailure] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailure("");
    void client
      .request("/api/v1/content/statistics", isStatistics, {
        signal: controller.signal,
      })
      .then((value) => {
        if (!controller.signal.aborted) setStats(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setFailure(t("统计信息加载失败", "Unable to load statistics"));
      });
    return () => controller.abort();
  }, [client, version]);
  const metrics = stats
    ? ([
        [t("文章", "Articles"), stats.articles],
        [t("评论", "Comments"), stats.comments],
        [t("用户", "Users"), stats.members],
        [t("分类", "Categories"), stats.categories],
      ] as const)
    : [];
  return (
    <section className="xcss-content-stack">
      <PageHeader>
        <div>
          <h1>{t("总览", "Overview")}</h1>
          <p>
            {t("网站内容与社区状态。", "Site content and community status.")}
          </p>
        </div>
      </PageHeader>
      {failure && (
        <ErrorState onRetry={() => setVersion((value) => value + 1)}>
          {failure}
        </ErrorState>
      )}
      {stats ? (
        <Table
          className="xcss-statistics-table"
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
      <div className="xocs-dashboard-sections">
        {adminGroups
          .filter((group) => group.id !== "overview")
          .map((group) => (
            <section className="xcss-content-panel" key={group.id}>
              <h2>{group.title}</h2>
              <nav aria-label={group.title}>
                {group.pages.map((item) => (
                  <a key={item.id} href={`/admin#${item.id}`}>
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
