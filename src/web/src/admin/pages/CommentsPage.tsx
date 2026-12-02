import { isCommentPage } from "../../api/admin-contracts";
import { formatUtcTime } from "../../shared/utc-time";
import { t } from "../../shared/i18n";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Table,
} from "../ui";
import { AdminPager } from "../pagination";
import { useModerationPage } from "../useModerationPage";

export function CommentsPage() {
  const {
    data,
    loadFailure,
    pagination,
    setCurrentPage,
    heading,
    failure,
    remove,
    retryLoad,
  } = useModerationPage("/api/v1/content/comments", isCommentPage, {
    load: t("评论加载失败", "Unable to load comments"),
    confirm: t(
      "删除这条评论？如果是顶层评论，会同时删除该楼层的全部回复。",
      "Delete this comment? If it is a top-level comment, all replies in its thread will also be deleted.",
    ),
    deleted: t("评论已删除", "Comment deleted"),
    deleteFailed: t("删除评论失败", "Unable to delete comment"),
  });
  return (
    <section className="blog-content-stack">
      <PageHeader>
        <div>
          <h1 ref={heading} tabIndex={-1}>{t("评论管理", "Comments")}</h1>
        </div>
      </PageHeader>
      {failure && <ErrorState>{failure}</ErrorState>}
      {loadFailure && <ErrorState onRetry={retryLoad}>{loadFailure}</ErrorState>}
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
                    t("祝福板", "Wishes")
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
                    className="blog-danger"
                    onClick={(event) => void remove(comment.id, event.currentTarget)}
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
