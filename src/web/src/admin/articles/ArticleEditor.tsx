import {
  insertVideoBlock,
  rebaseSelection,
  renderMarkdown,
  videoMarkup,
  type TextSelection,
} from "../../shared/markdown";
import { imageTypes, uploadMedia, videoTypes } from "../media/upload-media";
import { articlePasswordError } from "./article-password";
import { isArticle, isCategories, isEditorLabels, type Category } from "../../api/contracts";
import { publicErrorMessage, request } from "../../api/client";
import type { ArticleInput } from "../../api/admin-contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import {
  Button,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  Select,
  TextField,
} from "@xcss/web/admin-ui";
import { FilePicker } from "../media/FilePicker";
import { categoryOptions } from "../category-options";
import { ArticleNewsEditor } from "./ArticleNewsEditor";

const emptyArticle: ArticleInput = {
  article_title: "",
  article_content: "",
  article_cover: null,
  video_url: null,
  sort_id: 0,
  label_id: 0,
  view_status: true,
  recommend_status: false,
  comment_status: true,
  password: null,
  tips: null,
};
export function ArticleEditor({ id }: { id?: number }) {
  const { client, notify } = useAdminApplication();
  const [article, setArticle] = useState<ArticleInput>(emptyArticle);
  const [hasExistingPassword, setHasExistingPassword] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [labels, setLabels] = useState<
    { id: number; sort_id: number; label_name: string }[]
  >([]);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const previewId = useId();
  const previewGroup = useRef<HTMLDivElement>(null);
  const [contentVideo, setContentVideo] = useState("");
  const [invalidContentVideo, setInvalidContentVideo] = useState(false);
  const contentVideoGroup = useRef<HTMLDivElement>(null);
  const contentField = useRef<HTMLTextAreaElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const uploadRequest = useRef<AbortController | null>(null),
    saveRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setUploading(false);
    setSaving(false);
    return () => {
      uploadRequest.current?.abort();
      saveRequest.current?.abort();
      uploadRequest.current = null;
      saveRequest.current = null;
    };
  }, [id]);
  const [failure, setFailure] = useState("");
  const [previewDraft, setPreviewDraft] = useState("");
  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => setPreviewDraft(article.article_content), 200);
    return () => window.clearTimeout(timer);
  }, [preview, article.article_content]);
  useLayoutEffect(() => {
    if (preview) {
      previewGroup.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [preview]);
  useLayoutEffect(() => {
    if (invalidContentVideo) {
      contentVideoGroup.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [invalidContentVideo]);
  const previewHtml = useMemo(() => preview ? renderMarkdown(previewDraft) : "", [preview, previewDraft]);
  const [loadedId, setLoadedId] = useState<number | null | undefined>(
    id ? null : undefined,
  );
  const [loadFailure, setLoadFailure] = useState(""),
    [loadAttempt, setLoadAttempt] = useState(0);
  const articleReady = loadedId === id;
  const [categoryFailure, setCategoryFailure] = useState(""),
    [categoryAttempt, setCategoryAttempt] = useState(0);
  const [labelFailure, setLabelFailure] = useState(""),
    [labelAttempt, setLabelAttempt] = useState(0);
  const creation = useRef<{ key: string; id?: number }>({
    key: crypto.randomUUID(),
  });
  useEffect(() => {
    const controller = new AbortController();
    setCategoryFailure("");
    void request("/api/v1/categories", isCategories, {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setCategories(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setCategoryFailure(t("分类加载失败", "Unable to load categories"));
      });
    return () => controller.abort();
  }, [categoryAttempt]);
  useEffect(() => {
    const controller = new AbortController();
    setLabelFailure("");
    void client
      .request("/api/v1/content/labels", isEditorLabels, {
        signal: controller.signal,
      })
      .then((value) => {
        if (!controller.signal.aborted) setLabels(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLabelFailure(t("标签加载失败", "Unable to load tags"));
      });
    return () => controller.abort();
  }, [client, labelAttempt]);
  useEffect(() => {
    const controller = new AbortController();
    setLoadFailure("");
    setFailure("");
    if (!id) {
      setArticle(emptyArticle);
      setHasExistingPassword(false);
      setLoadedId(undefined);
      return () => controller.abort();
    }
    setLoadedId(null);
    void client
      .request(`/api/v1/content/articles/${id}`, isArticle, {
        signal: controller.signal,
      })
      .then((value) => {
        if (controller.signal.aborted) return;
        setHasExistingPassword(value.password_required === 1);
        setArticle({
          article_title: value.article_title,
          article_content: value.article_content,
          article_cover: value.article_cover,
          video_url: value.video_url,
          sort_id: value.sort_id,
          label_id: value.label_id,
          view_status: Boolean(value.view_status),
          recommend_status: Boolean(value.recommend_status),
          comment_status: Boolean(value.comment_status),
          password: null,
          tips: value.tips,
        });
        setLoadedId(id);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLoadFailure(t("文章加载失败", "Unable to load article"));
      });
    return () => controller.abort();
  }, [client, id, loadAttempt]);
  function change<K extends keyof ArticleInput>(
    key: K,
    value: ArticleInput[K],
  ) {
    setArticle((current) => ({ ...current, [key]: value }));
  }
  function insertVideo(url: string, selected?: TextSelection) {
    const field = contentField.current;
    if (!field) return;
    if (!videoMarkup(url)) {
      setInvalidContentVideo(true);
      return;
    }
    const selection = selected ? rebaseSelection(selected, field.value) : {
      start: field.selectionStart, end: field.selectionEnd,
    };
    const inserted = insertVideoBlock(field.value, selection.start, selection.end, url);
    if (!inserted) {
      setFailure(t("当前格式尚未结束，请先补全格式或把光标移到完整段落之间。", "The current formatting is unfinished. Complete it or place the cursor between complete paragraphs."));
      return;
    }
    change("article_content", inserted.text);
    setContentVideo("");
    setInvalidContentVideo(false);
    setFailure("");
    requestAnimationFrame(() => {
      if (contentField.current === field) {
        field.focus();
        field.setSelectionRange(inserted.cursor, inserted.cursor);
      }
    });
  }

  async function upload(file: File | undefined, target: "cover" | "image" | "attachment" | "body") {
    if (!articleReady || !file || uploadRequest.current || saveRequest.current) return;
    const controller = new AbortController();
    uploadRequest.current = controller;
    setUploading(true);
    setFailure("");
    const kind = target === "attachment" || target === "body" ? "video" : "image";
    const field = contentField.current;
    const selected = target === "body" && field ? {
      text: field.value, start: field.selectionStart, end: field.selectionEnd,
    } : undefined;
    try {
      const result = await uploadMedia(client, kind, file, controller.signal);
      if (controller.signal.aborted || uploadRequest.current !== controller) return;
      switch (target) {
        case "cover": change("article_cover", result.path); break;
        case "attachment": change("video_url", result.path); break;
        case "body": insertVideo(result.path, selected); break;
        case "image": change("article_content", `${contentField.current?.value ?? article.article_content}\n\n![${file.name.replace(/[\[\]]/g, "")}](${result.path})\n`); break;
      }
      notify(t("媒体已上传", "Media uploaded"));
    } catch (reason) {
      if (!controller.signal.aborted) setFailure(publicErrorMessage(reason, t("上传失败", "Unable to upload")));
    } finally {
      if (uploadRequest.current === controller) {
        uploadRequest.current = null;
        setUploading(false);
      }
    }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!articleReady || uploadRequest.current || saveRequest.current) return;
    const passwordIssue = article.view_status
      ? null
      : articlePasswordError(article.password, hasExistingPassword);
    if (passwordIssue) {
      setFailure(passwordIssue);
      return;
    }
    const controller = new AbortController();
    saveRequest.current = controller;
    setSaving(true);
    setFailure("");
    try {
      const targetId = id ?? creation.current.id;
      const saved = await client.request(
        targetId
          ? `/api/v1/content/articles/${targetId}`
          : "/api/v1/content/articles",
        isArticle,
        {
          method: targetId ? "PUT" : "POST",
          headers: targetId
            ? undefined
            : { "Idempotency-Key": creation.current.key },
          body: JSON.stringify(article),
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted || saveRequest.current !== controller)
        return;
      if (!id) creation.current.id = saved.id;
      setHasExistingPassword(saved.password_required === 1);
      notify(t("文章已保存", "Article saved"));
      window.location.hash = "articles";
    } catch (reason) {
      if (!controller.signal.aborted) {
        const status =
          reason && typeof reason === "object" && "status" in reason
            ? reason.status
            : undefined;
        setFailure(
          status === 409 && !id && !creation.current.id
            ? t(
                "创建请求内容冲突，请返回文章列表确认是否已创建。",
                "This creation request conflicts with an earlier attempt. Check the article list to confirm whether it was created.",
              )
            : publicErrorMessage(
                reason,
                !id && !creation.current.id
                  ? t(
                      "尚未确认文章是否已创建，请保留原内容重试。",
                      "Article creation is not yet confirmed. Retry with the original content unchanged.",
                    )
                  : t(
                      "文章保存失败，请重试。",
                      "Unable to save article. Please retry.",
                    ),
              ),
        );
      }
    } finally {
      if (saveRequest.current === controller) {
        saveRequest.current = null;
        setSaving(false);
      }
    }
  }
  const accessPasswordIssue = !article.view_status
    && articlePasswordError(article.password, hasExistingPassword);
  const accessPasswordDescription = [
    hasExistingPassword && "xocs-article-password-help",
    accessPasswordIssue && "xocs-article-password-error",
  ].filter(Boolean).join(" ") || undefined;
  return (
    <section className="xcss-content-stack">
      <PageHeader>
        <div>
          <h1>
            {id ? t("编辑文章", "Edit article") : t("新增文章", "Add article")}
          </h1>
          <p>
            {t(
              "支持 Markdown 正文，发布后可从网站访问。",
              "Write in Markdown. Published articles are available on the site.",
            )}
          </p>
        </div>
      </PageHeader>
      {categoryFailure && (
        <ErrorState onRetry={() => setCategoryAttempt((value) => value + 1)}>
          {categoryFailure}
        </ErrorState>
      )}
      {labelFailure && (
        <ErrorState onRetry={() => setLabelAttempt((value) => value + 1)}>
          {labelFailure}
        </ErrorState>
      )}
      {failure && <ErrorState>{failure}</ErrorState>}
      {!articleReady ? (
        <>
          {loadFailure ? (
            <ErrorState onRetry={() => setLoadAttempt((value) => value + 1)}>
              {loadFailure}
            </ErrorState>
          ) : (
            <LoadingState />
          )}
          <Button
            onClick={() => {
              window.location.hash = "articles";
            }}
          >
            {t("取消", "Cancel")}
          </Button>
        </>
      ) : (
        <>
          <form className="editor-form" onSubmit={(event) => void save(event)}>
            <fieldset className="xocs-fieldset" disabled={saving}>
              <FormField label={t("标题", "Title")}>
                <TextField
                  required
                  maxLength={120}
                  value={article.article_title}
                  onChange={(event) =>
                    change("article_title", event.target.value)
                  }
                />
              </FormField>
              <div className="form-grid">
                <FormField label={t("分类", "Category")}>
                  <Select
                    required
                    value={article.sort_id}
                    onChange={(event) => {
                      change("sort_id", Number(event.target.value));
                      change("label_id", 0);
                    }}
                  >
                    {categoryOptions(categories)}
                  </Select>
                </FormField>
                <FormField label={t("标签", "Tags")}>
                  <Select
                    required
                    value={article.label_id}
                    onChange={(event) =>
                      change("label_id", Number(event.target.value))
                    }
                  >
                    <option value={0}>{t("选择标签", "Select a tag")}</option>
                    {labels
                      .filter((item) => item.sort_id === article.sort_id)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label_name}
                        </option>
                      ))}
                  </Select>
                </FormField>
              </div>
              <div className="form-grid">
                <FormField label={t("封面图片地址", "Cover image URL")}>
                  <TextField
                    disabled={uploading}
                    value={article.article_cover || ""}
                    onChange={(event) =>
                      change("article_cover", event.target.value || null)
                    }
                  />
                </FormField>
                <FilePicker
                  label={t("上传封面图片", "Upload cover image")}
                  accept={imageTypes}
                  disabled={uploading || saving}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void upload(file, "cover");
                  }}
                />
              </div>
              <FormField label={t("Markdown 正文", "Markdown content")}>
                <textarea
                  className="xcss-input editor-textarea"
                  aria-label={t("Markdown 正文", "Markdown content")}
                  ref={contentField}
                  required
                  value={article.article_content}
                  onChange={(event) =>
                    change("article_content", event.target.value)
                  }
                />
              </FormField>
              <div ref={previewGroup} className="editor-preview-group">
                <div className="xcss-actions">
                  <Button
                    type="button"
                    aria-expanded={preview}
                    aria-controls={preview ? previewId : undefined}
                    onClick={() => {
                      if (!preview) setPreviewDraft(article.article_content);
                      setPreview(!preview);
                    }}
                  >
                    {preview
                      ? t("收起预览", "Hide preview")
                      : t("预览正文", "Preview content")}
                  </Button>
                  <FilePicker
                    label={t("插入正文图片", "Insert content image")}
                    accept={imageTypes}
                    disabled={uploading || saving}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      void upload(file, "image");
                    }}
                  />
                </div>
                {preview && (
                  <section id={previewId} aria-label={t("正文预览", "Content preview")} className="xcss-content-panel editor-markdown-preview">
                    <div className="article-markdown" dangerouslySetInnerHTML={{ __html: previewHtml }} />
                  </section>
                )}
              </div>
              <div ref={contentVideoGroup} className="form-grid editor-video-group">
                <div>
                  <FormField label={t("正文视频地址", "Content video URL")}>
                    <TextField
                      disabled={uploading}
                      value={contentVideo}
                      aria-invalid={invalidContentVideo || undefined}
                      aria-describedby={invalidContentVideo ? "xocs-content-video-error" : undefined}
                      onChange={event => {
                        setContentVideo(event.target.value);
                        setInvalidContentVideo(false);
                      }}
                      onKeyDown={event => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          insertVideo(contentVideo);
                        }
                      }}
                    />
                  </FormField>
                  {invalidContentVideo && (
                    <p id="xocs-content-video-error" className="xcss-danger" role="alert">
                      {t("请输入 MP4、WebM、YouTube 或哔哩哔哩视频地址。", "Enter an MP4, WebM, YouTube or Bilibili video URL.")}
                    </p>
                  )}
                </div>
                <Button type="button" disabled={uploading || !contentVideo.trim()} onClick={() => insertVideo(contentVideo)}>
                  {t("插入视频", "Insert video")}
                </Button>
                <FilePicker label={t("上传正文视频", "Upload content video")} accept={videoTypes}
                  disabled={uploading} onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    void upload(file, "body");
                  }}
                />
              </div>
              <div className="form-grid">
                <FormField label={t("视频地址", "Video URL")}>
                  <TextField
                    value={article.video_url || ""}
                    onChange={(event) =>
                      change("video_url", event.target.value || null)
                    }
                  />
                </FormField>
                <FilePicker label={t("上传文章视频", "Upload article video")} accept={videoTypes}
                  disabled={uploading} onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    void upload(file, "attachment");
                  }}
                />
              </div>
              <div className="check-row">
                <label>
                  <input
                    type="checkbox"
                    checked={article.view_status}
                    onChange={(event) => {
                      change("view_status", event.target.checked);
                      if (event.target.checked) change("password", null);
                    }}
                  />
                  {t(
                    " 公开访问（关闭后需设置密码）",
                    " Public access (a password is required when disabled)",
                  )}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={article.recommend_status}
                    onChange={(event) =>
                      change("recommend_status", event.target.checked)
                    }
                  />
                  {t(" 推荐", " Recommended")}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={article.comment_status}
                    onChange={(event) =>
                      change("comment_status", event.target.checked)
                    }
                  />
                  {t(" 允许评论", " Allow comments")}
                </label>
              </div>
              {!article.view_status && (
                <div className="form-grid">
                  <div>
                    <FormField label={t("文章访问密码", "Article access password")}>
                      <TextField
                        type="password"
                        aria-describedby={accessPasswordDescription}
                        aria-invalid={!!accessPasswordIssue || undefined}
                        placeholder={hasExistingPassword ? undefined : t("至少 12 字节", "At least 12 bytes")}
                        value={article.password || ""}
                        onChange={(event) =>
                          change("password", event.target.value || null)
                        }
                      />
                    </FormField>
                    {hasExistingPassword && (
                      <span id="xocs-article-password-help" className="xocs-field-help">
                        {t("留空则保留原密码", "Leave empty to keep the current password")}
                      </span>
                    )}
                    {accessPasswordIssue && (
                      <p id="xocs-article-password-error" role="alert">
                        {accessPasswordIssue}
                      </p>
                    )}
                  </div>
                  <FormField label={t("密码提示", "Password hint")}>
                    <TextField
                      value={article.tips || ""}
                      onChange={(event) =>
                        change("tips", event.target.value || null)
                      }
                    />
                    <span className="xocs-field-help">
                      {t(
                        "显示在文章访问密码输入页。",
                        "Displayed on the article access password screen.",
                      )}
                    </span>
                  </FormField>
                </div>
              )}
              <div className="xcss-actions">
                <Button
                  disabled={saving}
                  onClick={() => {
                    uploadRequest.current?.abort();
                    uploadRequest.current = null;
                    setUploading(false);
                    window.location.hash = "articles";
                  }}
                >
                  {t("取消", "Cancel")}
                </Button>
                <Button type="submit" disabled={saving || uploading}>
                  {uploading
                    ? t("上传中…", "Uploading…")
                    : saving
                      ? t("保存中…", "Saving…")
                      : t("保存文章", "Save article")}
                </Button>
              </div>
            </fieldset>
          </form>
          {id && <ArticleNewsEditor key={id} id={id} />}
        </>
      )}
    </section>
  );
}
