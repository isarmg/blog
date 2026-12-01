import {
  isResourcePage,
  isDeleted,
  type Resource,
} from "../../api/admin-contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Table,
} from "@xcss/web/admin-ui";
import { FilePicker } from "../media/FilePicker";
import { imageTypes, requestMediaUpload } from "../media/upload-media";
import { AdminPager, useAdminPage } from "../pagination";

type ResourceOperation = { kind: "upload" } | { kind: "delete"; id: number };

export function ResourcesPage() {
  const [operation, setOperation] = useState<ResourceOperation | null>(null);
  const pending = useRef<AbortController | null>(null);
  const uploading = operation?.kind === "upload";
  const deleting = operation?.kind === "delete" ? operation.id : null;
  const fileInput = useRef<HTMLInputElement | null>(null);
  const { client, notify } = useAdminApplication();
  const [failure, setFailure] = useState<{
    action: "upload" | "delete";
    message: string;
  } | null>(null);
  const {
    data,
    loadFailure,
    pagination,
    setCurrentPage,
    reload,
  } = useAdminPage(
    client,
    "/api/v1/content/resources",
    isResourcePage,
    t("文件列表加载失败", "Unable to load files"),
  );
  const [file, setFile] = useState<File | null>(null);
  const [uploaded, setUploaded] = useState("");
  useEffect(() => {
    setOperation(null);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [client]);

  function startOperation(next: ResourceOperation) {
    const controller = new AbortController();
    pending.current = controller;
    setOperation(next);
    setFailure(null);
    return controller;
  }
  function finishOperation(controller: AbortController) {
    if (pending.current !== controller) return;
    pending.current = null;
    setOperation(null);
  }

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || pending.current) return;
    if (file.size > 10 * 1024 * 1024) {
      setFailure({
        action: "upload",
        message: t("图片不能超过 10 MB", "Images must not exceed 10 MB"),
      });
      return;
    }
    const controller = startOperation({ kind: "upload" });
    try {
      const result = await requestMediaUpload(client, "image", file, controller.signal);
      if (controller.signal.aborted) return;
      setUploaded(result.path);
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      reload();
      notify(t("图片已上传", "Image uploaded"));
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure({
          action: "upload",
          message: publicErrorMessage(reason, t("上传失败", "Upload failed")),
        });
    } finally {
      finishOperation(controller);
    }
  }
  async function remove(item: Resource) {
    if (
      !item.path ||
      pending.current ||
      !window.confirm(
        t(
          "确定删除这个文件及其图片数据？",
          "Delete this file and its image data?",
        ),
      )
    )
      return;
    const controller = startOperation({ kind: "delete", id: item.id });
    try {
      await client.request(`/api/v1/content/resources/${item.id}`, isDeleted, {
        method: "DELETE",
        signal: controller.signal,
        body: JSON.stringify({ path: item.path }),
      });
      if (controller.signal.aborted) return;
      setUploaded((current) => current === item.path ? "" : current);
      reload();
      notify(t("文件已删除", "File deleted"));
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure({
          action: "delete",
          message:
            typeof reason === "object" &&
            reason !== null &&
            "status" in reason &&
            reason.status === 409
              ? t(
                  "文件仍被引用或记录已变化。请刷新列表，移除引用后再重试。",
                  "This file is referenced or its record has changed. Refresh the list and remove its references before retrying.",
                )
              : publicErrorMessage(
                  reason,
                  t("删除文件失败", "Unable to delete file"),
                ),
        });
    } finally {
      finishOperation(controller);
    }
  }
  return (
    <section className="xcss-content-stack">
      <PageHeader>
        <div>
          <h1>{t("文件管理", "Files")}</h1>
          <p>
            {t(
              "上传图片后复制地址，用于文章封面或内容资源。",
              "Upload an image and copy its URL for article covers or content resources.",
            )}
          </p>
        </div>
      </PageHeader>
      {failure?.action === "delete" && (
        <ErrorState onRetry={reload}>{failure.message}</ErrorState>
      )}
      {loadFailure && <ErrorState onRetry={reload}>{loadFailure}</ErrorState>}
      <fieldset
        className="xocs-fieldset"
        disabled={operation !== null}
      >
        <form className="inline-form" onSubmit={(event) => void upload(event)}>
          <FilePicker
            label={t(
              "上传图片（PNG、JPEG、GIF、WebP）",
              "Upload image (PNG, JPEG, GIF, WebP)",
            )}
            inputRef={fileInput}
            filename={file?.name}
            accept={imageTypes}
            onChange={(event) => setFile(event.target.files?.[0] || null)}
          />
          <Button type="submit" disabled={!file || uploading}>
            {uploading ? t("上传中…", "Uploading…") : t("上传", "Upload")}
          </Button>
        </form>
      </fieldset>
      {failure?.action === "upload" && <ErrorState>{failure.message}</ErrorState>}
      {uploaded && (
        <p>
          {t("新图片地址：", "New image URL: ")}
          <code>{uploaded}</code>
        </p>
      )}
      {data?.items.length ? (
        <Table aria-label={t("文件列表", "File list")}>
          <thead>
            <tr>
              <th>{t("名称", "Name")}</th>
              <th>{t("类型", "Type")}</th>
              <th>{t("大小", "Size")}</th>
              <th>{t("位置", "Location")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td className="xcss-title-cell">
                  {item.original_name || t("文件 {0}", "File {0}", [item.id])}
                </td>
                <td>{item.resource_type || "—"}</td>
                <td>{item.size ?? "—"}</td>
                <td>
                  {item.path && /^https?:\/\/|^\/media\//.test(item.path) ? (
                    <a
                      href={item.path}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t("打开", "Open")}
                    </a>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <Button
                    className="xcss-danger"
                    disabled={!item.path || operation !== null}
                    title={
                      !item.path
                        ? t(
                            "文件地址缺失，无法确认删除对象",
                            "The file address is missing, so the deletion target cannot be verified.",
                          )
                        : undefined
                    }
                    onClick={() => void remove(item)}
                  >
                    {deleting === item.id
                      ? t("删除中…", "Deleting…")
                      : t("删除", "Delete")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : data ? (
        <EmptyState>
          {data.total === 0
            ? t("暂无文件", "No files yet")
            : t("本页暂无文件", "No files on this page")}
        </EmptyState>
      ) : (
        !loadFailure && <LoadingState />
      )}
      <AdminPager
        pagination={pagination}
        onPage={setCurrentPage}
        disabled={operation !== null}
      />
    </section>
  );
}
