import { isDeleted, isNotesPage, isUploadedImage } from "../../api/admin-contracts";
import { formatUtcTime } from "../../shared/utc-time";
import { isNote, type Note } from "../../api/contracts";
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
  PageHeader,
  Table,
} from "@xcss/web/admin-ui";
import { FilePicker } from "../media/FilePicker";
import { ImageLightbox, safeImageUrl } from "../../shared/MediaPreview";
import { uploadFilename } from "../media/upload-filename";
import { AdminPager, useAdminPage } from "../pagination";
import { shouldConfirmCreation, type CreationRequest } from "../creation-request";
import { isTextLengthValid } from "../text-length";

export function NotesPage() {
  const { client, notify } = useAdminApplication();
  const [failure, setFailure] = useState("");
  const {
    data,
    loadFailure,
    pagination,
    setCurrentPage,
    reload,
  } = useAdminPage(
    client,
    "/api/v1/content/notes",
    isNotesPage,
    t("随笔加载失败", "Unable to load notes"),
  );
  const [draft, setDraft] = useState(""),
    [isPublic, setIsPublic] = useState(true),
    [imagePath, setImagePath] = useState<string | null>(null);
  const [invalidDraft, setInvalidDraft] = useState(false);
  const draftInput = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState<Note | null>(null),
    [lightbox, setLightbox] = useState<string | null>(null),
    [filename, setFilename] = useState("");
  const [saving, setSaving] = useState(false),
    [uploading, setUploading] = useState(false);
  const [pendingCreation, setPendingCreation] = useState<CreationRequest | null>(null);
  const savePending = useRef<AbortController | null>(null),
    uploadPending = useRef<AbortController | null>(null);
  const busy = saving || uploading;
  const dirty =
    draft !== (editing?.content ?? "") ||
    imagePath !== (editing?.image_path ?? null) ||
    isPublic !== (editing ? editing.is_public === 1 : true);
  useEffect(
    () => () => {
      savePending.current?.abort();
      uploadPending.current?.abort();
      savePending.current = null;
      uploadPending.current = null;
    },
    [client],
  );
  function reset() {
    uploadPending.current?.abort();
    uploadPending.current = null;
    setUploading(false);
    setEditing(null);
    setDraft("");
    setInvalidDraft(false);
    setImagePath(null);
    setFilename("");
    setIsPublic(true);
  }
  function edit(item: Note) {
    if (
      busy ||
      pendingCreation ||
      (dirty &&
        !window.confirm(
          t(
            "放弃当前未保存的随笔修改？",
            "Discard the current unsaved note changes?",
          ),
        ))
    )
      return;
    setEditing(item);
    setDraft(item.content);
    setInvalidDraft(false);
    setImagePath(item.image_path);
    setIsPublic(item.is_public === 1);
    setFilename("");
    setFailure("");
  }
  async function uploadImage(file: File | undefined) {
    if (!file || savePending.current || uploadPending.current) return;
    if (
      file.size > 10 * 1024 * 1024 ||
      !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(
        file.type,
      )
    ) {
      setFailure(
        t(
          "请选择不超过 10 MB 的 PNG、JPEG、GIF 或 WebP 图片",
          "Choose a PNG, JPEG, GIF, or WebP image up to 10 MB",
        ),
      );
      return;
    }
    const controller = new AbortController();
    uploadPending.current = controller;
    setUploading(true);
    setFailure("");
    try {
      const result = await client.request(
        "/api/v1/content/upload",
        isUploadedImage,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": file.type,
            "X-File-Name": uploadFilename(file.name),
          },
          body: file,
        },
      );
      if (controller.signal.aborted || uploadPending.current !== controller)
        return;
      setImagePath(result.path);
      setFilename(file.name);
      notify(t("图片已上传", "Image uploaded"));
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(
          publicErrorMessage(reason, t("图片上传失败", "Image upload failed")),
        );
    } finally {
      if (uploadPending.current === controller) {
        uploadPending.current = null;
        setUploading(false);
      }
    }
  }
  async function save(retry?: CreationRequest) {
    if (savePending.current || uploadPending.current || (pendingCreation && !retry)) return;
    if (!retry && !isTextLengthValid(draft, 1024)) {
      setFailure("");
      setInvalidDraft(true);
      draftInput.current?.focus();
      return;
    }
    const input = {
      content: draft,
      image_path: imagePath,
      is_public: isPublic,
    };
    const body = JSON.stringify(input);
    const creation = editing ? null : retry ?? { key: crypto.randomUUID(), body };
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    setFailure("");
    try {
      const saved = await client.request(
        editing
          ? `/api/v1/content/notes/${editing.id}`
          : "/api/v1/content/notes",
        (value): value is Note =>
          isNote(value) &&
          (retry !== undefined ||
            ((!editing || value.id === editing.id) &&
              value.content === input.content.trim() &&
              value.image_path === input.image_path &&
              value.is_public === Number(input.is_public))),
        {
          method: editing ? "PUT" : "POST",
          headers: creation ? { "Idempotency-Key": creation.key } : undefined,
          signal: controller.signal,
          body: creation?.body ?? body,
        },
      );
      if (controller.signal.aborted) return;
      setPendingCreation(null);
      if (retry && body !== retry.body) setEditing(saved);
      else reset();
      setCurrentPage(1);
      notify(t("随笔已保存", "Note saved"));
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (creation && shouldConfirmCreation(reason, retry !== undefined)) {
        setPendingCreation(creation);
        return;
      }
      setPendingCreation(null);
      setFailure(
        publicErrorMessage(reason, t("保存随笔失败", "Unable to save note")),
      );
    } finally {
      if (savePending.current === controller) {
        savePending.current = null;
        setSaving(false);
      }
    }
  }
  async function toggle(item: Note) {
    if (savePending.current || uploadPending.current) return;
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    setFailure("");
    const visible = item.is_public !== 1;
    try {
      const saved = await client.request(
        `/api/v1/content/notes/${item.id}`,
        (value): value is Note =>
          isNote(value) &&
          value.id === item.id &&
          value.is_public === Number(visible) &&
          value.content === item.content.trim() &&
          value.image_path === item.image_path,
        {
          method: "PUT",
          signal: controller.signal,
          body: JSON.stringify({
            content: item.content,
            image_path: item.image_path,
            is_public: visible,
          }),
        },
      );
      if (controller.signal.aborted) return;
      if (editing?.id === item.id) {
        setEditing(saved);
        setIsPublic(visible);
      }
      reload();
      notify(
        visible
          ? t("随笔已公开", "Note published")
          : t("随笔已隐藏", "Note hidden"),
      );
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(
          publicErrorMessage(
            reason,
            t("修改随笔状态失败", "Unable to change note visibility"),
          ),
        );
    } finally {
      if (savePending.current === controller) {
        savePending.current = null;
        setSaving(false);
      }
    }
  }
  async function remove(id: number) {
    if (
      savePending.current ||
      uploadPending.current ||
      !window.confirm(t("确定删除这条随笔？", "Delete this note?"))
    )
      return;
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    setFailure("");
    try {
      await client.request(`/api/v1/content/notes/${id}`, isDeleted, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (editing?.id === id) reset();
      reload();
      notify(t("随笔已删除", "Note deleted"));
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(
          publicErrorMessage(
            reason,
            t("删除随笔失败", "Unable to delete note"),
          ),
        );
    } finally {
      if (savePending.current === controller) {
        savePending.current = null;
        setSaving(false);
      }
    }
  }
  return (
    <section className="xcss-content-stack">
      <PageHeader>
        <div>
          <h1>{t("随笔管理", "Notes")}</h1>
          <p>
            {t(
              "维护随笔及恋爱日常中的内容。",
              "Manage notes shown in the journal and everyday moments.",
            )}
          </p>
        </div>
      </PageHeader>
      {failure && <ErrorState>{failure}</ErrorState>}
      {pendingCreation && (
        <ErrorState
          onRetry={busy ? undefined : () => void save(pendingCreation)}
          retryLabel={t("确认原随笔", "Confirm original note")}
        >
          {t("随笔提交结果尚未确认。请确认原提交。", "Your note submission is not yet confirmed. Confirm the original submission.")}
        </ErrorState>
      )}
      {loadFailure && <ErrorState onRetry={reload}>{loadFailure}</ErrorState>}
      <form className="editor-form" onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}>
        <fieldset className="xocs-fieldset" disabled={saving}>
          <h2>
            {editing ? t("编辑随笔", "Edit note") : t("新增随笔", "Add note")}
          </h2>
          <FormField label={t("随笔正文", "Note content")}>
            <textarea
              ref={draftInput}
              className="xcss-input"
              aria-label={t("随笔正文", "Note content")}
              aria-invalid={invalidDraft || undefined}
              aria-describedby={invalidDraft ? "xocs-note-content-error" : undefined}
              maxLength={2048}
              required
              value={draft}
              onChange={(event) => {
                const content = event.target.value;
                setDraft(content);
                if (invalidDraft && isTextLengthValid(content, 1024)) setInvalidDraft(false);
              }}
            />
          </FormField>
          {invalidDraft && (
            <p id="xocs-note-content-error" className="xcss-error" role="alert">
              {t("随笔正文须为 1–1024 个字符", "Note content must contain 1–1024 characters")}
            </p>
          )}
          <FilePicker
            label={t("随笔图片", "Note image")}
            filename={filename}
            disabled={busy}
            accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void uploadImage(file);
            }}
          />
          {imagePath && (
            <div>
              <button
                type="button"
                className="moderation-photo"
                onClick={() => setLightbox(safeImageUrl(imagePath))}
              >
                <img
                  src={imagePath}
                  alt={t("查看随笔图片", "View note image")}
                />
              </button>
              <Button
                disabled={busy}
                onClick={() => {
                  setImagePath(null);
                  setFilename("");
                }}
              >
                {t("移除图片", "Remove image")}
              </Button>
            </div>
          )}
          <label>
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(event) => setIsPublic(event.target.checked)}
            />
            {t(" 公开可见", " Publicly visible")}
          </label>
          <div className="xcss-actions">
            <Button type="submit" disabled={busy || pendingCreation !== null}>
              {uploading
                ? t("图片上传中…", "Uploading image…")
                : saving
                  ? t("保存中…", "Saving…")
                  : editing
                    ? t("保存修改", "Save changes")
                    : t("发布", "Publish")}
            </Button>
            {(editing || dirty || uploading) && (
              <Button
                disabled={saving}
                onClick={() => {
                  if (
                    !dirty ||
                    window.confirm(
                      t(
                        "放弃当前未保存的随笔修改？",
                        "Discard the current unsaved note changes?",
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
        <Table aria-label={t("随笔列表", "Note list")}>
          <thead>
            <tr>
              <th>{t("作者", "Author")}</th>
              <th>{t("内容", "Content")}</th>
              <th>{t("图片", "Image")}</th>
              <th>{t("状态", "Status")}</th>
              <th>{t("时间", "Time")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td>{item.username || t("站长", "Site owner")}</td>
                <td className="comment-cell">{item.content}</td>
                <td>
                  {safeImageUrl(item.image_path) && (
                    <button
                      type="button"
                      className="moderation-photo"
                      onClick={() => setLightbox(safeImageUrl(item.image_path))}
                    >
                      <img
                        src={safeImageUrl(item.image_path)!}
                        alt={t("查看随笔图片", "View note image")}
                      />
                    </button>
                  )}
                </td>
                <td>
                  {item.is_public ? t("公开", "Public") : t("私密", "Private")}
                </td>
                <td>{formatUtcTime(item.create_time) || "—"}</td>
                <td>
                  <div className="xcss-actions">
                    <Button disabled={busy || pendingCreation !== null} onClick={() => edit(item)}>
                      {t("编辑", "Edit")}
                    </Button>
                    <Button
                      disabled={busy || (editing?.id === item.id && dirty)}
                      onClick={() => void toggle(item)}
                    >
                      {item.is_public
                        ? t("隐藏", "Hide")
                        : t("公开", "Publish")}
                    </Button>
                    <Button
                      className="xcss-danger"
                      disabled={busy}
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
      ) : data ? (
        <EmptyState>
          {data.total === 0
            ? t("暂无随笔", "No notes yet")
            : t("本页暂无随笔", "No notes on this page")}
        </EmptyState>
      ) : (
        !loadFailure && <LoadingState />
      )}
      <AdminPager
        pagination={pagination}
        onPage={setCurrentPage}
        disabled={busy}
      />
      <ImageLightbox src={lightbox} onClose={() => setLightbox(null)} />
    </section>
  );
}
