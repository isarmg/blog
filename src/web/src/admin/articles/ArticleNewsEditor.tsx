import { isNewsPage, isDeleted } from "../../api/admin-contracts";
import { parseUtcDate, utcDateTimeInput } from "../../shared/utc-time";
import { formatArticleNewsTime } from "../../shared/article-news-time";
import { isNewsEntry, type NewsEntry } from "../../api/contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useRef, useState } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import {
  Button,
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  Table,
  TextField,
} from "@xcss/web/admin-ui";
import { useAdminPage } from "../pagination";
import { isTextLengthValid } from "../text-length";

export function ArticleNewsEditor({ id }: { id: number }) {
  const { client, notify } = useAdminApplication();
  const path = `/api/v1/content/articles/${id}/news`;
  const { data, loadFailure, busy, currentPage: page, setCurrentPage, reload } = useAdminPage(
    client,
    path,
    isNewsPage,
    t("文章进展加载失败", "Unable to load article updates"),
  );
  const [content, setContent] = useState(""),
    [date, setDate] = useState(""),
    [editing, setEditing] = useState<NewsEntry | null>(null),
    [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const savePending = useRef<AbortController | null>(null);
  const creation = useRef<{ key: string; body: string } | null>(null);
  const ready = data !== null;
  function fieldDate(value: string | null) {
    const timestamp = parseUtcDate(value);
    return Number.isFinite(timestamp)
      ? new Date(timestamp).toISOString().slice(0, 19)
      : "";
  }
  const dirty =
    content !== (editing?.content ?? "") ||
    date !== (editing ? fieldDate(editing.create_time) : "");
  function reset() {
    creation.current = null;
    setContent("");
    setDate("");
    setEditing(null);
    setFailure("");
  }
  useEffect(() => {
    reset();
    setSaving(false);
    return () => {
      savePending.current?.abort();
      savePending.current = null;
    };
  }, [client, id]);
  function edit(item: NewsEntry) {
    if (
      savePending.current ||
      (dirty &&
        !window.confirm(
          t(
            "放弃当前未保存的进展修改？",
            "Discard the current unsaved update changes?",
          ),
        ))
    )
      return;
    setEditing(item);
    setContent(item.content);
    setDate(fieldDate(item.create_time));
    setFailure("");
  }
  async function publish(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || savePending.current) return;
    if (!isTextLengthValid(content, 1024)) {
      setFailure(
        t(
          "进展正文须为 1–1024 个字符",
          "Update content must contain 1–1024 characters",
        ),
      );
      return;
    }
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    setFailure("");
    try {
      const body = JSON.stringify({
        content,
        create_time: utcDateTimeInput(date),
      });
      if (!editing && creation.current?.body !== body)
        creation.current = { key: crypto.randomUUID(), body };
      await client.request(
        `${path}${editing ? `/${editing.id}` : ""}`,
        (value): value is NewsEntry =>
          isNewsEntry(value) &&
          (!editing || value.id === editing.id) &&
          value.content === content.trim(),
        {
          method: editing ? "PUT" : "POST",
          headers: editing
            ? undefined
            : { "Idempotency-Key": creation.current!.key },
          signal: controller.signal,
          body,
        },
      );
      if (controller.signal.aborted || savePending.current !== controller)
        return;
      reset();
      setCurrentPage(1);
      notify(
        editing
          ? t("文章进展已保存", "Article update saved")
          : t("文章进展已发布", "Article update published"),
      );
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(
          publicErrorMessage(
            reason,
            t("保存进展失败", "Unable to save update"),
          ),
        );
    } finally {
      if (savePending.current === controller) {
        savePending.current = null;
        setSaving(false);
      }
    }
  }
  async function remove(entryId: number) {
    if (
      savePending.current ||
      !window.confirm(
        t("确定删除这条文章进展？", "Delete this article update?"),
      )
    )
      return;
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    setFailure("");
    try {
      await client.request(
        `${path}/${entryId}`,
        isDeleted,
        { method: "DELETE", signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (editing?.id === entryId) reset();
      reload();
      notify(t("文章进展已删除", "Article update deleted"));
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(
          publicErrorMessage(reason, t("删除失败", "Unable to delete")),
        );
    } finally {
      if (savePending.current === controller) {
        savePending.current = null;
        setSaving(false);
      }
    }
  }
  return (
    <section className="editor-form">
      <h2>{t("最新进展", "Recent updates")}</h2>
      {loadFailure && (
        <ErrorState onRetry={reload}>{loadFailure}</ErrorState>
      )}
      {busy && <LoadingState />}
      {failure && <ErrorState>{failure}</ErrorState>}
      <form className="editor-form" onSubmit={(event) => void publish(event)}>
        <fieldset className="xocs-fieldset" disabled={saving || !ready}>
          <h3>
            {editing
              ? t("编辑进展", "Edit update")
              : t("新增进展", "Add update")}
          </h3>
          <FormField label={t("进展内容", "Update content")}>
            <textarea
              className="xcss-input"
              aria-label={t("进展内容", "Update content")}
              required
              maxLength={2048}
              value={content}
              onChange={(event) => setContent(event.target.value)}
            />
          </FormField>
          <FormField label={t("进展时间（UTC）", "Update time (UTC)")}>
            <TextField
              type="datetime-local"
              step={1}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </FormField>
          <p className="xocs-field-help">
            {t(
              "新增时留空使用当前 UTC；编辑时留空保留原时间。",
              "Leave blank to use current UTC for a new update, or keep its existing time when editing.",
            )}
          </p>
          <div className="xcss-actions">
            <Button type="submit" disabled={saving || !ready}>
              {saving
                ? t("保存中…", "Saving…")
                : editing
                  ? t("保存修改", "Save changes")
                  : t("发布进展", "Publish update")}
            </Button>
            {(editing || dirty) && (
              <Button
                onClick={() => {
                  if (
                    !dirty ||
                    window.confirm(
                      t(
                        "放弃当前未保存的进展修改？",
                        "Discard the current unsaved update changes?",
                      ),
                    )
                  )
                    reset();
                }}
              >
                {t("取消编辑", "Cancel editing")}
              </Button>
            )}
          </div>
        </fieldset>
      </form>
      {data?.items.length ? (
        <Table aria-label={t("文章进展", "Article updates")}>
          <thead>
            <tr>
              <th>{t("时间", "Time")}</th>
              <th>{t("内容", "Content")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td>{formatArticleNewsTime(item.create_time) || "—"}</td>
                <td className="comment-cell">{item.content}</td>
                <td>
                  <div className="xcss-actions">
                    <Button disabled={saving} onClick={() => edit(item)}>
                      {t("编辑", "Edit")}
                    </Button>
                    <Button
                      className="xcss-danger"
                      disabled={saving}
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
        data && <EmptyState>{t("暂无进展", "No updates yet")}</EmptyState>
      )}
      {(page > 1 || (data && data.total > data.size)) && (
        <nav className="pager" aria-label={t("进展分页", "Update pages")}>
          <Button
            disabled={saving || page <= 1}
            onClick={() => setCurrentPage(page - 1)}
          >
            {t("上一页", "Previous page")}
          </Button>
          <span>{t("第 {0} 页", "Page {0}", [page])}</span>
          <Button
            disabled={saving || !data || page * data.size >= data.total}
            onClick={() => setCurrentPage(page + 1)}
          >
            {t("下一页", "Next page")}
          </Button>
        </nav>
      )}
    </section>
  );
}
