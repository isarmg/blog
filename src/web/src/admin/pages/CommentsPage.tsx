import { useEffect, useRef, useState } from "react";
import { isCommentPage, isDeleted } from "../../api/admin-contracts";
import { formatUtcTime } from "../../shared/utc-time";
import { t } from "@xcss/web/admin-ui/i18n";
import { useAdminApplication } from "@xcss/web/admin-shell";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Table,
} from "@xcss/web/admin-ui";
import { AdminPager, useAdminPage } from "../pagination";

export function CommentsPage() {
  const { client, notify } = useAdminApplication();
  const heading = useRef<HTMLHeadingElement>(null);
  const deletePending = useRef(new Map<number, AbortController>());
  const [failure, setFailure] = useState("");
  const {
    data,
    loadFailure,
    pagination,
    setCurrentPage,
    reload,
  } = useAdminPage(
    client,
    "/api/v1/content/comments",
    isCommentPage,
    t("评论加载失败", "Unable to load comments"),
  );
  useEffect(() => {
    const pending = deletePending.current;
    return () => {
      for (const controller of pending.values()) controller.abort();
      pending.clear();
    };
  }, [client]);

  async function remove(id: number) {
    const pending = deletePending.current;
    if (
      pending.has(id) ||
      !window.confirm(
        t(
          "删除这条评论？如果是顶层评论，会同时删除该楼层的全部回复。",
          "Delete this comment? If it is a top-level comment, all replies in its thread will also be deleted.",
        ),
      )
    )
      return;
    const controller = new AbortController();
    pending.set(id, controller);
    setFailure("");
    try {
      await client.request(`/api/v1/content/comments/${id}`, isDeleted, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      notify(t("评论已删除", "Comment deleted"));
      reload();
    } catch {
      if (!controller.signal.aborted)
        setFailure(t("删除评论失败", "Unable to delete comment"));
    } finally {
      if (pending.get(id) === controller) pending.delete(id);
    }
  }
  return (
    <section className="xcss-content-stack">
      <PageHeader>
        <div>
          <h1 ref={heading} tabIndex={-1}>{t("评论管理", "Comments")}</h1>
        </div>
      </PageHeader>
      {failure && <ErrorState>{failure}</ErrorState>}
      {loadFailure && (
        <div
          style={{ display: "contents" }}
          onClickCapture={(event) => {
            if (event.detail === 0 && event.currentTarget.contains(document.activeElement)) {
              heading.current?.focus();
            }
          }}
        >
          <ErrorState onRetry={reload}>{loadFailure}</ErrorState>
        </div>
      )}
      {data?.items.length ? (
        <Table aria-label={t("评论列表", "Comment list")}>
          <thead>
            <tr>
              <th>{t("来源", "Source")}</th>
              <th>{t("用户", "Users")}</th>
              <th>{t("内容", "Content")}</th>
              <th>{t("时间", "Time")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((comment) => (
              <tr key={comment.id}>
                <td>
                  {comment.comment_type === "message" ? (
                    t("留言板", "Message board")
                  ) : comment.comment_type === "love" ? (
                    <a href="/love" target="_blank" rel="noopener noreferrer">
                      {t("祝福板", "Wishes")}
                    </a>
                  ) : (
                    <a
                      href={`/article/${comment.source}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t("文章 #", "Article #")}
                      {comment.source}
                    </a>
                  )}
                </td>
                <td>
                  {comment.username ||
                    comment.user_id ||
                    t("匿名访客", "Anonymous guest")}
                </td>
                <td className="comment-cell">{comment.comment_content}</td>
                <td>{formatUtcTime(comment.create_time) || "—"}</td>
                <td>
                  <Button
                    className="xcss-danger"
                    onClick={() => void remove(comment.id)}
                  >
                    {t("删除", "Delete")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : data ? (
        <EmptyState>
          {data.total === 0
            ? t("暂无评论", "No comments yet")
            : t("本页暂无评论", "No comments on this page")}
        </EmptyState>
      ) : (
        !loadFailure && <LoadingState />
      )}
      <AdminPager pagination={pagination} onPage={setCurrentPage} />
    </section>
  );
}
