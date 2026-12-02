import { isArticleUpdatePage, isDeleted } from "../../api/admin-contracts";
import { formatUtcTime, utcIsoTime } from "../../shared/utc-time";
import { isArticleUpdate, type ArticleUpdate } from "../../api/contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAdminApplication } from "../shell";
import {
  Button,
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  Table,
  TextField,
} from "../ui";
import { PagerControls, useAdminPage } from "../pagination";
import { shouldConfirmCreation, type CreationRequest } from "../creation-request";
import { isTrimmedTextWithinLimit, normalizeText } from "../../shared/text-input";

type UpdateCreation = CreationRequest & Readonly<{ content: string; date: string }>;

function editableUpdate({ id, content, create_time }: ArticleUpdate) {
  return { id, content, date: utcIsoTime(create_time)?.slice(0, 19) ?? "" };
}

export const ArticleUpdateEditor = memo(function ArticleUpdateEditor({
  articleId,
  onUnfinishedChange,
}: {
  articleId: number;
  onUnfinishedChange: (unfinished: boolean) => void;
}) {
  const { client, notify } = useAdminApplication();
  const updatesPath = `/api/v1/content/articles/${articleId}/news`;
  const { data, pagination, loadFailure, busy, currentPage: page, setCurrentPage, reload } = useAdminPage(
    client,
    updatesPath,
    isArticleUpdatePage,
    t("文章进展加载失败", "Unable to load article updates"),
  );
  const [content, setContent] = useState(""),
    [date, setDate] = useState(""),
    [editing, setEditing] = useState<ReturnType<typeof editableUpdate> | null>(null),
    [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const [pendingCreation, setPendingCreation] = useState<UpdateCreation | null>(null);
  const editorForm = useRef<HTMLFormElement>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const savePending = useRef<AbortController | null>(null);
  const ready = data !== null;
  const dirty =
    content !== (editing?.content ?? "") ||
    date !== (editing?.date ?? "");
  const unfinished = dirty || saving || pendingCreation !== null;
  useLayoutEffect(() => {
    onUnfinishedChange(unfinished);
  }, [unfinished, onUnfinishedChange]);
  function reset() {
    setContent("");
    setDate("");
    setEditing(null);
    setFailure("");
  }
  useEffect(() => {
    reset();
    setSaving(false);
    setPendingCreation(null);
    return () => {
      savePending.current?.abort();
      savePending.current = null;
    };
  }, [client, articleId]);
  function edit(item: ArticleUpdate) {
    if (
      savePending.current ||
      pendingCreation ||
      (dirty &&
        !window.confirm(
          t(
            "放弃当前未保存的进展修改？",
            "Discard the current unsaved update changes?",
          ),
        ))
    )
      return;
    const original = editableUpdate(item);
    setEditing(original);
    setContent(original.content);
    setDate(original.date);
    setFailure("");
    editorForm.current?.focus({ preventScroll: true });
    editorHeading.current?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  }
  async function publish(retry?: UpdateCreation) {
    if (savePending.current || (!retry && (!ready || pendingCreation))) return;
    if (!retry && !isTrimmedTextWithinLimit(content, 1024)) {
      setFailure(
        t(
          "进展正文须为 1–1024 个字符",
          "Update content must contain 1–1024 characters",
        ),
      );
      return;
    }
    const createTime = retry ? null : utcIsoTime(date);
    if (!retry && date && (!createTime || !/^\d{4}-/.test(createTime))) {
      setFailure(t("请填写有效的 UTC 时间。", "Enter a valid UTC date and time."));
      return;
    }
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    setFailure("");
    let creation: UpdateCreation | undefined;
    try {
      const body = retry?.body ?? JSON.stringify({
        content,
        create_time: createTime,
      });
      if (!editing) creation = retry ?? { key: crypto.randomUUID(), body, content, date };
      const saved = await client.request(
        `${updatesPath}${editing ? `/${editing.id}` : ""}`,
        (value): value is ArticleUpdate =>
          isArticleUpdate(value) &&
          (retry !== undefined ||
            ((!editing || value.id === editing.id) && value.content === normalizeText(content))),
        {
          method: editing ? "PUT" : "POST",
          headers: creation ? { "Idempotency-Key": creation.key } : undefined,
          signal: controller.signal,
          body,
        },
      );
      if (controller.signal.aborted || savePending.current !== controller)
        return;
      setPendingCreation(null);
      if (retry && (content !== retry.content || date !== retry.date)) setEditing(editableUpdate(saved));
      else reset();
      setCurrentPage(1);
      notify(
        editing
          ? t("文章进展已保存", "Article update saved")
          : t("文章进展已发布", "Article update published"),
      );
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (creation && shouldConfirmCreation(reason, retry !== undefined)) {
        setPendingCreation(creation);
        return;
      }
      setPendingCreation(null);
      setFailure(publicErrorMessage(reason, t("保存进展失败", "Unable to save update")));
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
        `${updatesPath}/${entryId}`,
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
    <section className="editor-form article-update-editor">
      <h2>{t("最新进展", "Recent updates")}</h2>
      {loadFailure && (
        <ErrorState onRetry={reload}>{loadFailure}</ErrorState>
      )}
      {busy && <LoadingState />}
      {failure && <ErrorState>{failure}</ErrorState>}
      {pendingCreation && (
        <ErrorState
          onRetry={saving ? undefined : () => void publish(pendingCreation)}
          retryLabel={t("确认原进展", "Confirm original update")}
        >
          {t("进展提交结果尚未确认。请确认原提交。", "Your update submission is not yet confirmed. Confirm the original submission.")}
        </ErrorState>
      )}
      <form
        ref={editorForm}
        className="editor-form"
        aria-label={t("文章进展表单", "Article update form")}
        tabIndex={-1}
        onSubmit={(event) => {
          event.preventDefault();
          void publish();
        }}
      >
        <fieldset className="admin-form-fieldset" disabled={saving || !ready}>
          <h3 ref={editorHeading}>
            {editing
              ? t("编辑进展", "Edit update")
              : t("新增进展", "Add update")}
          </h3>
          <FormField label={t("进展内容", "Update content")}>
            <textarea
              className="blog-input"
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
          <p className="admin-field-help">
            {t(
              "新增时留空使用当前 UTC；编辑时留空保留原时间。",
              "Leave blank to use current UTC for a new update, or keep its existing time when editing.",
            )}
          </p>
          <div className="blog-actions article-update-actions">
            <Button type="submit" disabled={saving || !ready || pendingCreation !== null}>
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
                <td>{formatUtcTime(item.create_time) || "—"}</td>
                <td className="comment-cell">{item.content}</td>
                <td>
                  <div className="blog-actions">
                    <Button disabled={saving || pendingCreation !== null} onClick={() => edit(item)}>
                      {t("编辑", "Edit")}
                    </Button>
                    <Button
                      className="blog-danger"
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
      {(page > 1 || (pagination && pagination.total > pagination.size)) && (
        <PagerControls
          label={t("进展分页", "Update pages")}
          page={page}
          summary={t("第 {0} 页", "Page {0}", [page])}
          ready={ready}
          previousDisabled={saving || page <= 1}
          nextDisabled={saving || !data || page * data.size >= data.total}
          onPage={setCurrentPage}
        />
      )}
    </section>
  );
});
