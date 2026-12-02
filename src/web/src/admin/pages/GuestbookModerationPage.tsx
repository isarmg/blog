import { isDeleted, isTreePage } from "../../api/admin-contracts";
import { formatUtcTime } from "../../shared/utc-time";
import { t } from "@xcss/web/admin-ui/i18n";
import { memo, useState } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Table,
} from "@xcss/web/admin-ui";
import { ImageLightbox } from "../../shared/MediaPreview";
import { ModerationPhoto } from "../media/ModerationPhoto";
import { AdminPager, useAdminPage } from "../pagination";
import { useRowMutation } from "../row-mutation";

const MessageThumbnail = memo(ModerationPhoto);

export function GuestbookModerationPage() {
  const { client, notify } = useAdminApplication();
  const mutate = useRowMutation(client);
  const [failure, setFailure] = useState("");
  const {
    data,
    loadFailure,
    pagination,
    setCurrentPage,
    reload,
  } = useAdminPage(
    client,
    "/api/v1/content/tree-hole",
    isTreePage,
    t("留言加载失败", "Unable to load messages"),
  );
  const [lightbox, setLightbox] = useState<string | null>(null);
  function remove(id: number) {
    return mutate(id, async (signal) => {
      if (!window.confirm(t("确定删除这条留言？", "Delete this message?"))) return;
      setFailure("");
      try {
        await client.request(`/api/v1/content/tree-hole/${id}`, isDeleted, { method: "DELETE", signal });
        if (signal.aborted) return;
        reload();
        notify(t("留言已删除", "Message deleted"));
      } catch {
        if (!signal.aborted) setFailure(t("删除留言失败", "Unable to delete message"));
      }
    });
  }
  return (
    <section className="xcss-content-stack">
      <PageHeader>
        <div>
          <h1>{t("留言板管理", "Message board")}</h1>
        </div>
      </PageHeader>
      {failure && <ErrorState>{failure}</ErrorState>}
      {loadFailure && <ErrorState onRetry={reload}>{loadFailure}</ErrorState>}
      {data?.items.length ? (
        <Table aria-label={t("留言列表", "Message list")}>
          <thead>
            <tr>
              <th>ID</th>
              <th>{t("作者", "Author")}</th>
              <th>{t("内容", "Content")}</th>
              <th>{t("图片", "Image")}</th>
              <th>{t("时间", "Time")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td>{item.id}</td>
                <td>
                  <span className="guestbook-author">
                    {item.username ||
                      (item.user_id
                        ? t("用户 {0}", "User {0}", [item.user_id])
                        : t("匿名访客", "Anonymous guest"))}
                  </span>
                </td>
                <td className="comment-cell">{item.message || t("图片留言", "Image message")}</td>
                <td>
                  <MessageThumbnail
                    src={item.image_path}
                    label={t("查看留言图片", "View message image")}
                    onOpen={setLightbox}
                  />
                </td>
                <td>{formatUtcTime(item.create_time) || "—"}</td>
                <td>
                  <Button
                    className="xcss-danger"
                    onClick={() => void remove(item.id)}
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
            ? t("暂无留言", "No messages yet")
            : t("本页暂无留言", "No messages on this page")}
        </EmptyState>
      ) : (
        !loadFailure && <LoadingState />
      )}
      <AdminPager pagination={pagination} onPage={setCurrentPage} />
      <ImageLightbox src={lightbox} onClose={() => setLightbox(null)} />
    </section>
  );
}
