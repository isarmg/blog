import { isDeleted } from "../../api/admin-contracts";
import { formatUtcTime } from "../../shared/utc-time";
import { isArticlePage } from "../../api/contracts";
import { t } from "../../shared/i18n";
import { useEffect, useRef, useState } from "react";
import { HeaderActions, useAdminApplication } from "../shell";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Table,
} from "../ui";
import { AdminPager, useAdminPage } from "../pagination";
import "../../styles/admin-articles.css";

export function ArticleListPage({ initialPage, onEdit }: {
  initialPage: number;
  onEdit: (id: number, page: number) => void;
}) {
  const { client, notify } = useAdminApplication();
  const { data, pagination, loadFailure, busy, currentPage, setCurrentPage, reload } = useAdminPage(
    client,
    "/api/v1/content/articles",
    isArticlePage,
    t("文章加载失败", "Unable to load articles"),
    { size: 15, initialPage },
  );
  const [failure, setFailure] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deletePending = useRef<AbortController | null>(null);
  useEffect(() => {
    setDeleting(false);
    setFailure("");
    return () => {
      deletePending.current?.abort();
      deletePending.current = null;
    };
  }, [client]);
  function refresh() {
    setFailure("");
    reload();
  }
  async function remove(id: number) {
    if (
      deletePending.current ||
      !window.confirm(t("确定删除这篇文章？", "Delete this article?"))
    )
      return;
    const controller = new AbortController();
    deletePending.current = controller;
    setDeleting(true);
    setFailure("");
    try {
      await client.request(`/api/v1/content/articles/${id}`, isDeleted, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      notify(t("文章已删除", "Article deleted"));
      refresh();
    } catch {
      if (!controller.signal.aborted)
        setFailure(
          t("删除失败，请刷新后重试", "Delete failed. Refresh and try again."),
        );
    } finally {
      if (deletePending.current === controller) {
        deletePending.current = null;
        setDeleting(false);
      }
    }
  }
  return (
    <section className="blog-content-stack admin-article-list">
      <HeaderActions>
        <Button aria-label={t("新增文章", "Add article")} title={t("新增文章", "Add article")} onClick={() => {
          window.location.hash = "new";
        }}>+</Button>
        <Button aria-label={t("刷新", "Refresh")} title={t("刷新", "Refresh")} disabled={busy} onClick={refresh}>↻</Button>
      </HeaderActions>
      <PageHeader>
        <div>
          <h1>{t("文章管理", "Articles")}</h1>
          <p>
            {t("加密文章标题仍公开显示。", "Titles of password-protected articles remain visible to readers.")}
          </p>
        </div>
      </PageHeader>
      {(failure || loadFailure) && (
        <ErrorState onRetry={refresh}>{failure || loadFailure}</ErrorState>
      )}
      {busy ? (
        <LoadingState />
      ) : data?.items.length ? (
        <Table className="article-list-table" aria-label={t("文章列表", "Article list")}>
          <thead>
            <tr>
              <th scope="col" className="article-id-cell">ID</th>
              <th>{t("标题", "Title")}</th>
              <th>{t("状态", "Status")}</th>
              <th>{t("浏览", "Views")}</th>
              <th>{t("创建时间", "Created at")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td className="article-id-cell">#{item.id}</td>
                <td className="admin-wrapping-cell">
                  <strong>{item.article_title}</strong>
                </td>
                <td>
                  <span
                    className={item.view_status ? "badge success" : "badge"}
                  >
                    {item.view_status
                      ? t("公开", "Public")
                      : t("加密", "Password protected")}
                  </span>
                </td>
                <td>{item.view_count}</td>
                <td>{formatUtcTime(item.create_time) || "—"}</td>
                <td>
                  <div className="blog-actions">
                    <Button onClick={() => onEdit(item.id, currentPage)}>
                      {t("编辑", "Edit")}
                    </Button>
                    <Button
                      className="blog-danger"
                      disabled={deleting}
                      onClick={() => void remove(item.id)}
                    >
                      {t("删除", "Delete")}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        data && (
          <EmptyState>
            {t(
              "还没有文章。点击“新增文章”开始创作。",
              "No articles yet. Select “Add article” to begin writing.",
            )}
          </EmptyState>
        )
      )}
      <AdminPager
        pagination={pagination}
        onPage={(next) => {
          setFailure("");
          setCurrentPage(next);
        }}
        summary={(page, total) => t("第 {0} 页 · 共 {1} 篇", "Page {0} · {1} articles", [page, total])}
      />
    </section>
  );
}
