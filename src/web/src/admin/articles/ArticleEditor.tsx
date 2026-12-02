import {
  insertVideoBlock,
  rebaseSelection,
  renderMarkdown,
  type TextSelection,
} from "../../shared/markdown";
import { imageTypes, uploadMedia, videoTypes } from "../media/upload-media";
import { articlePasswordError } from "./article-password";
import { isArticle, isEditorLabels, isId, type Article } from "../../api/contracts";
import { publicErrorMessage } from "../../api/client";
import type { ArticleInput } from "../../api/admin-contracts";
import { t } from "../../shared/i18n";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAdminApplication } from "../shell";
import {
  Button,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  Select,
  TextField,
} from "../ui";
import { FilePicker } from "../media/FilePicker";
import { categoryOptions, usePublicCategories } from "../category-options";
import { shouldConfirmCreation, type CreationRequest } from "../creation-request";
import { useResource } from "../../shared/use-resource";
import { exceedsCharacterLimit, normalizeText } from "../../shared/text-input";
import { ArticleUpdateEditor } from "./ArticleUpdateEditor";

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
export function ArticleEditor({ id, onSaved }: { id?: number; onSaved: () => void }) {
  const { client, notify } = useAdminApplication();
  const [article, setArticle] = useState<ArticleInput>(emptyArticle);
  const [hasExistingPassword, setHasExistingPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewDraft, setPreviewDraft] = useState<string | null>(null);
  const preview = previewDraft !== null;
  const previewTimer = useRef<number | undefined>(undefined);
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
  const [saveFailure, setSaveFailure] = useState("");
  const saveFeedback = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const area = saveFeedback.current;
    const focused = document.activeElement;
    if (saveFailure && area && (area.contains(focused) || focused === document.body)) {
      area.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [saveFailure]);
  useEffect(() => () => window.clearTimeout(previewTimer.current), []);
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
  const previewHtml = useMemo(() => previewDraft === null ? "" : renderMarkdown(previewDraft), [previewDraft]);
  useLayoutEffect(() => {
    previewGroup.current?.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((link) => {
      link.target = "_blank";
      link.rel = "noopener";
    });
  }, [previewHtml]);
  const [loadedId, setLoadedId] = useState<number | null | undefined>(
    id ? null : undefined,
  );
  const [loadFailure, setLoadFailure] = useState(""),
    [loadAttempt, setLoadAttempt] = useState(0);
  const articleReady = loadedId === id;
  const [targetId, setTargetId] = useState(id);
  const unfinishedUpdate = useRef(false);
  const onUnfinishedUpdateChange = useCallback((unfinished: boolean) => {
    unfinishedUpdate.current = unfinished;
  }, []);
  const [pendingCreation, setPendingCreation] = useState<CreationRequest | null>(null);
  const { categories, categoryFailure, retryCategories } = usePublicCategories();
  const { value: labels, error: labelFailure, retry: reloadLabels } = useResource(
    "/api/v1/content/labels",
    isEditorLabels,
    t("标签加载失败", "Unable to load tags"),
    { read: client.request },
  );
  useEffect(() => {
    const controller = new AbortController();
    setLoadFailure("");
    setFailure("");
    setSaveFailure("");
    if (!id) {
      setArticle(emptyArticle);
      setHasExistingPassword(false);
      setLoadedId(undefined);
      return () => controller.abort();
    }
    setLoadedId(null);
    void client
      .request(`/api/v1/content/articles/${id}`,
        (value): value is Article => isArticle(value) && value.id === id,
        { signal: controller.signal },
      )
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
  function change<K extends Exclude<keyof ArticleInput, "article_content">>(
    key: K,
    value: ArticleInput[K],
  ) {
    setArticle((current) => ({ ...current, [key]: value }));
  }
  function refreshPreview(content: string) {
    window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(() => {
      setPreviewDraft((current) => current === null ? current : content);
    }, 200);
  }
  function changeContent(field: HTMLTextAreaElement, content: string) {
    field.value = content;
    refreshPreview(content);
  }
  function insertVideo(url: string, selected?: TextSelection) {
    const field = contentField.current;
    if (!field) return;
    const selection = selected ? rebaseSelection(selected, field.value) : {
      start: field.selectionStart, end: field.selectionEnd,
    };
    const inserted = insertVideoBlock(field.value, selection.start, selection.end, url);
    if (inserted === "invalid-url") {
      setInvalidContentVideo(true);
      return;
    }
    if (inserted === "unfinished-markdown") {
      setFailure(t("当前格式尚未结束，请先补全格式或把光标移到完整段落之间。", "The current formatting is unfinished. Complete it or place the cursor between complete paragraphs."));
      return;
    }
    changeContent(field, inserted.text);
    setContentVideo("");
    setInvalidContentVideo(false);
    setFailure("");
    field.focus();
    field.setSelectionRange(inserted.cursor, inserted.cursor);
  }

  async function upload(file: File, target: "cover" | "image" | "attachment" | "body") {
    if (!articleReady || uploadRequest.current || saveRequest.current) return;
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
        case "image":
          if (field) {
            changeContent(field, `${field.value}\n\n![${file.name.replace(/[\[\]]/g, "")}](${result.path})\n`);
          }
          break;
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
  async function save(retry?: CreationRequest) {
    const field = contentField.current;
    if (!articleReady || !field || uploadRequest.current || saveRequest.current || (pendingCreation && !retry)) return;
    setSaveFailure("");
    if (!retry && (!normalizeText(article.article_title) || exceedsCharacterLimit(article.article_title, 120))) {
      setFailure(t("标题须为 1–120 个字符。", "Enter a title. Use no more than 120 characters."));
      return;
    }
    if (!retry && (!isId(article.sort_id) || !isId(article.label_id))) {
      setFailure(t("请选择文章的分类和标签。", "Select a category and tag for the article."));
      return;
    }
    if (!retry && (!normalizeText(field.value) || new TextEncoder().encode(field.value).length > 2_000_000)) {
      setFailure(t("正文须为 1–200 万个 UTF-8 字节。", "Enter article content up to 2,000,000 UTF-8 bytes."));
      return;
    }
    const passwordIssue = article.view_status
      ? null
      : articlePasswordError(article.password, hasExistingPassword);
    if (!retry && passwordIssue) {
      setFailure(passwordIssue);
      return;
    }
    const body = JSON.stringify({ ...article, article_content: field.value });
    let creation: CreationRequest | undefined;
    const controller = new AbortController();
    saveRequest.current = controller;
    setSaving(true);
    setFailure("");
    try {
      if (!targetId) creation = retry ?? { key: crypto.randomUUID(), body };
      const saved = await client.request(
        targetId
          ? `/api/v1/content/articles/${targetId}`
          : "/api/v1/content/articles",
        (value): value is Article => isArticle(value) && (targetId === undefined || value.id === targetId),
        {
          method: targetId ? "PUT" : "POST",
          headers: creation ? { "Idempotency-Key": creation.key } : undefined,
          body: creation?.body ?? body,
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted || saveRequest.current !== controller)
        return;
      setPendingCreation(null);
      setTargetId(saved.id);
      setHasExistingPassword(saved.password_required === 1);
      if (retry && body !== retry.body) {
        notify(t("原文章已确认，当前修改尚未保存。", "Original article confirmed. Your changes are not saved yet."));
      } else {
        notify(t("文章已保存", "Article saved"));
        if (unfinishedUpdate.current) change("password", null);
        else onSaved();
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (creation && shouldConfirmCreation(reason, retry !== undefined)) {
        setPendingCreation(creation);
        return;
      }
      setPendingCreation(null);
      setSaveFailure(publicErrorMessage(reason, t("文章保存失败，请重试。", "Unable to save article. Please retry.")));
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
    hasExistingPassword && "article-password-help",
    accessPasswordIssue && "article-password-error",
  ].filter(Boolean).join(" ") || undefined;
  return (
    <section className="blog-content-stack admin-article-editor">
      <PageHeader>
        <div>
          <h1>
            {targetId ? t("编辑文章", "Edit article") : t("新增文章", "Add article")}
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
        <ErrorState onRetry={retryCategories}>
          {categoryFailure}
        </ErrorState>
      )}
      {labelFailure && (
        <ErrorState onRetry={reloadLabels}>
          {labelFailure}
        </ErrorState>
      )}
      {failure && <ErrorState>{failure}</ErrorState>}
      {pendingCreation && (
        <ErrorState
          onRetry={saving || uploading ? undefined : () => void save(pendingCreation)}
          retryLabel={t("确认原文章提交", "Confirm original article")}
        >
          {t("文章提交结果尚未确认。请确认原提交。", "Article submission is not yet confirmed. Confirm the original submission.")}
        </ErrorState>
      )}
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
          <form className="editor-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <fieldset className="admin-form-fieldset" disabled={saving}>
              <FormField label={t("标题", "Title")}>
                <TextField
                  required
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
                    value={article.sort_id || ""}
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
                    value={article.label_id || ""}
                    onChange={(event) =>
                      change("label_id", Number(event.target.value))
                    }
                  >
                    <option value="">{t("选择标签", "Select a tag")}</option>
                    {labels
                      ?.filter((item) => item.sort_id === article.sort_id)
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
                  onSelect={(file) => void upload(file, "cover")}
                />
              </div>
              <FormField label={t("Markdown 正文", "Markdown content")}>
                <textarea
                  className="blog-input editor-textarea"
                  aria-label={t("Markdown 正文", "Markdown content")}
                  ref={contentField}
                  required
                  defaultValue={article.article_content}
                  onChange={preview ? (event) => refreshPreview(event.target.value) : undefined}
                />
              </FormField>
              <div ref={previewGroup} className="editor-preview-group">
                <div className="blog-actions editor-preview-actions">
                  <Button
                    type="button"
                    aria-expanded={preview}
                    aria-controls={preview ? previewId : undefined}
                    onClick={() => {
                      window.clearTimeout(previewTimer.current);
                      setPreviewDraft(preview ? null : contentField.current?.value ?? "");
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
                    onSelect={(file) => void upload(file, "image")}
                  />
                </div>
                {preview && (
                  <section id={previewId} aria-label={t("正文预览", "Content preview")} className="blog-content-panel editor-markdown-preview">
                    <div className="article-markdown" dangerouslySetInnerHTML={{ __html: previewHtml }} />
                  </section>
                )}
              </div>
              <div ref={contentVideoGroup} className="editor-video-group">
                <div className="form-grid">
                  <div className="editor-video-url">
                    <FormField label={t("正文视频地址", "Content video URL")}>
                      <TextField
                        disabled={uploading}
                        value={contentVideo}
                        aria-invalid={invalidContentVideo || undefined}
                        aria-describedby={invalidContentVideo ? "article-content-video-error" : undefined}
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
                    <Button type="button" disabled={uploading || !contentVideo.trim()} onClick={() => insertVideo(contentVideo)}>
                      {t("插入视频", "Insert video")}
                    </Button>
                    {invalidContentVideo && (
                      <p id="article-content-video-error" className="blog-danger" role="alert">
                        {t("请输入 MP4、WebM、YouTube 或哔哩哔哩视频地址。", "Enter an MP4, WebM, YouTube or Bilibili video URL.")}
                      </p>
                    )}
                  </div>
                  <FilePicker label={t("上传正文视频", "Upload content video")} accept={videoTypes}
                    disabled={uploading} onSelect={(file) => void upload(file, "body")}
                  />
                </div>
                <p className="admin-field-help">
                  {t(
                    "视频插入正文光标处；位于代码或复杂格式内时，放在完整格式之后。支持 MP4 / WebM 地址及 B 站、YouTube 链接，上传最大 50 MB。",
                    "Insert videos at the text cursor, or after the complete block when inside code or formatted content. Use MP4 / WebM URLs or Bilibili / YouTube links. Uploads: up to 50 MB.",
                  )}
                </p>
              </div>
              <div className="form-grid editor-article-video">
                <FormField label={t("视频地址", "Video URL")}>
                  <TextField
                    value={article.video_url || ""}
                    onChange={(event) =>
                      change("video_url", event.target.value || null)
                    }
                  />
                </FormField>
                <FilePicker label={t("上传文章视频", "Upload article video")} accept={videoTypes}
                  disabled={uploading} onSelect={(file) => void upload(file, "attachment")}
                />
                <p className="admin-field-help">
                  {t("显示在正文上方；留空则不显示。", "Displayed above the content. Leave empty to hide.")}
                </p>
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
                      <span id="article-password-help" className="admin-field-help">
                        {t("留空则保留原密码", "Leave empty to keep the current password")}
                      </span>
                    )}
                    {accessPasswordIssue && (
                      <p id="article-password-error" role="alert">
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
                    <span className="admin-field-help">
                      {t(
                        "显示在文章访问密码输入页。",
                        "Displayed on the article access password screen.",
                      )}
                    </span>
                  </FormField>
                </div>
              )}
            </fieldset>
            <div ref={saveFeedback} className="article-save-controls">
              {saveFailure && <ErrorState>{saveFailure}</ErrorState>}
              <div className="blog-actions">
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
                <Button type="submit" disabled={uploading || !!pendingCreation}
                  aria-disabled={saving} tabIndex={saving ? -1 : undefined}>
                  {uploading
                    ? t("上传中…", "Uploading…")
                    : saving
                      ? t("保存中…", "Saving…")
                      : t("保存文章", "Save article")}
                </Button>
              </div>
            </div>
          </form>
          {id && <ArticleUpdateEditor key={id} articleId={id} onUnfinishedChange={onUnfinishedUpdateChange} />}
        </>
      )}
    </section>
  );
}
