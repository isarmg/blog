import { imageTypes, uploadMedia, videoTypes } from "../media/upload-media";
import { safeMediaUrl, type SiteMediaKey } from "../../shared/site-media";
import { isSite, type AdminSite } from "../../api/admin-contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useAdminApplication } from "../shell";
import {
  Button,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  TextField,
} from "../ui";
import { FilePicker } from "../media/FilePicker";
import { isTrimmedTextWithinLimit } from "../../shared/text-input";

const editableMediaFields = [
  ["background_image", "背景图片", "Background image"],
  ["avatar", "站长头像", "Site owner avatar"],
  ["love_letter_background", "恋爱信笺背景", "Love letter background"],
  ["love_moments_cover", "恋爱回忆封面", "Love moments cover"],
  ["love_photos_cover", "恋爱相册封面", "Love photos cover"],
  ["love_wishes_cover", "恋爱祝福封面", "Love wishes cover"],
  ["toolbox_background", "百宝箱背景图片", "Toolbox background image"],
  ["toolbox_video", "百宝箱背景视频", "Toolbox background video"],
] as const satisfies readonly (readonly [SiteMediaKey | "background_image" | "avatar", string, string])[];

const previousMediaFields = [
  ["logo", "网站标识", "Site logo"],
  ["journey_background", "游记背景", "Journey background"],
  ["journal_background", "随笔背景", "Journal background"],
  ["guestbook_background", "留言板背景", "Message board background"],
  ["random_cover", "随机封面", "Random covers"],
] as const satisfies readonly (readonly [SiteMediaKey | "random_cover", string, string])[];

type SiteMediaFieldKey = (typeof editableMediaFields)[number][0];
type PreviousMediaFieldKey = (typeof previousMediaFields)[number][0];

const SiteMediaField = memo(function SiteMediaField({ field, label, value, onChange, onUpload }: {
  field: SiteMediaFieldKey;
  label: string;
  value: string | null;
  onChange: (field: SiteMediaFieldKey, value: string | null) => void;
  onUpload: (field: SiteMediaFieldKey, file: File) => void;
}) {
  const video = field === "toolbox_video";
  const preview = safeMediaUrl(value);
  const description = t("{0}预览", "{0} preview", [label]);
  return (
    <div className="site-media-field">
      <FormField label={label}>
        <TextField maxLength={2048} value={value ?? ""} onChange={event => onChange(field, event.target.value || null)} />
      </FormField>
      <FilePicker
        label={t("上传：{0}", "Upload {0}", [label])}
        accept={video ? videoTypes : imageTypes}
        onSelect={(file) => onUpload(field, file)}
      />
      <Button
        type="button"
        aria-label={t("清除：{0}", "Clear {0}", [label])}
        aria-disabled={!value}
        tabIndex={value ? undefined : -1}
        onClick={() => {
          if (value) onChange(field, null);
        }}
      >
        {t("清除", "Clear")}
      </Button>
      {preview && (video
        ? <video className="site-media-preview" src={preview} controls preload="none" aria-label={description} />
        : <img className="site-media-preview" src={preview} alt={description} loading="lazy" />)}
    </div>
  );
});

export function SiteSettingsPage() {
  const { client, notify } = useAdminApplication();
  const [site, setSite] = useState<AdminSite | null>(null);
  const [clearedMedia, setClearedMedia] = useState<ReadonlySet<PreviousMediaFieldKey>>(() => new Set());
  const [failure, setFailure] = useState("");
  const [authorError, setAuthorError] = useState<{ message: string } | null>(null);
  const authorInput = useRef<HTMLInputElement>(null);
  const authorField = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const [uploading, setUploading] = useState(false);
  const uploadPending = useRef<AbortController | null>(null);
  const savePending = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    const input = authorInput.current, field = authorField.current;
    if (!authorError || !input || !field) return;
    const reveal = () => field.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    input.focus({ preventScroll: true });
    reveal();
    // A queued native scroll from the previous control can run after the reveal.
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === input) reveal();
    });
    return () => cancelAnimationFrame(frame);
  }, [authorError]);

  useEffect(() => () => {
    uploadPending.current?.abort();
    savePending.current?.abort();
    uploadPending.current = null;
    savePending.current = null;
  }, [client]);
  useEffect(() => {
    const controller = new AbortController();
    setFailure("");
    void client
      .request("/api/v1/content/site", isSite, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setSite(value);
          setClearedMedia(new Set());
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setFailure(t("站点设置加载失败", "Unable to load site settings"));
      });
    return () => controller.abort();
  }, [client, version]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!site || savePending.current || uploadPending.current) return;
    if (!isTrimmedTextWithinLimit(site.author_name, 100)) {
      setFailure("");
      setAuthorError({ message: t(
        "站长显示名须为 1–100 个字符",
        "The site owner display name must contain 1–100 characters",
      ) });
      return;
    }
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    setFailure("");
    try {
      const media = { ...site.media };
      for (const key of clearedMedia) {
        if (key !== "random_cover") media[key] = null;
      }
      const settings = {
        ...site,
        media,
        random_cover: clearedMedia.has("random_cover") ? null : site.random_cover,
      };
      const updated = await client.request("/api/v1/content/site", isSite, {
        method: "PUT",
        body: JSON.stringify(settings),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setSite(updated);
      setClearedMedia(new Set());
      notify(t("站点设置已保存", "Site settings saved"));
    } catch (reason) {
      if (!controller.signal.aborted) setFailure(publicErrorMessage(reason, t("保存失败", "Unable to save")));
    } finally {
      if (savePending.current === controller) {
        savePending.current = null;
        setSaving(false);
      }
    }
  }
  function change(key: Exclude<keyof AdminSite, "media">, value: string) {
    setSite((current) => (current ? { ...current, [key]: value } : current));
  }
  const changeMedia = useCallback((key: SiteMediaFieldKey, value: string | null) => {
    setSite(current => {
      if (!current) return current;
      if (key === "background_image" || key === "avatar") return { ...current, [key]: value };
      return { ...current, media: { ...current.media, [key]: value } };
    });
  }, []);

  const upload = useCallback(async (key: SiteMediaFieldKey, file: File) => {
    if (uploadPending.current || savePending.current) return;
    const controller = new AbortController();
    uploadPending.current = controller;
    setUploading(true);
    setFailure("");
    try {
      const media = await uploadMedia(client, key === "toolbox_video" ? "video" : "image", file, controller.signal);
      if (!controller.signal.aborted) changeMedia(key, media.path);
    } catch (reason) {
      if (!controller.signal.aborted) setFailure(publicErrorMessage(reason, t("上传失败", "Unable to upload")));
    } finally {
      if (uploadPending.current === controller) {
        uploadPending.current = null;
        setUploading(false);
      }
    }
  }, [client, changeMedia]);
  function cancelUpload() {
    uploadPending.current?.abort();
    uploadPending.current = null;
    setUploading(false);
  }
  const busy = saving || uploading;
  const configuredPreviousMedia = site ? previousMediaFields.filter(([key]) =>
    key === "random_cover" ? site.random_cover : site.media[key]
  ) : [];
  return (
    <section className="blog-content-stack">
      <PageHeader>
        <div>
          <h1>{t("网站设置", "Site settings")}</h1>
        </div>
      </PageHeader>
      {failure && (
        <ErrorState
          onRetry={site ? undefined : () => setVersion((value) => value + 1)}
        >
          {failure}
        </ErrorState>
      )}
      {site ? (
        <form
          className="site-settings-form"
          onSubmit={(event) => void save(event)}
        >
          <fieldset
            className="admin-form-fieldset"
            disabled={busy}
            aria-label={t("网站设置", "Site settings")}
          >
            <section className="blog-content-panel">
              <h2>{t("基本信息", "Basic information")}</h2>
              <div className="form-grid">
                <FormField label={t("网站名称", "Site name")}>
                  <TextField
                    required
                    value={site.web_name || ""}
                    onChange={(event) => change("web_name", event.target.value)}
                  />
                </FormField>
                <FormField label={t("网站标题", "Site title")}>
                  <TextField
                    value={site.web_title || ""}
                    onChange={(event) =>
                      change("web_title", event.target.value)
                    }
                  />
                </FormField>
                <div ref={authorField}>
                  <FormField label={t("站长显示名", "Site owner display name")}>
                    <TextField
                      ref={authorInput}
                      required
                      maxLength={200}
                      value={site.author_name}
                      aria-invalid={authorError ? true : undefined}
                      aria-describedby={authorError ? "site-author-error" : undefined}
                      onChange={(event) => {
                        const name = event.target.value;
                        change("author_name", name);
                        if (authorError && isTrimmedTextWithinLimit(name, 100)) setAuthorError(null);
                      }}
                    />
                  </FormField>
                  {authorError && (
                    <p id="site-author-error" className="blog-danger" role="alert">
                      {authorError.message}
                    </p>
                  )}
                </div>
              </div>
              <p className="admin-field-help">
                {t(
                  "用于文章和随笔署名；管理员登录名与密码在右上角头像的账号设置中修改。",
                  "Used as the author of articles and notes. Change administrator sign-in credentials through the account settings avatar.",
                )}
              </p>
              <FormField label={t("公告", "Notices")}>
                <textarea
                  className="blog-input"
                  aria-label={t("公告", "Notices")}
                  aria-describedby="site-notices-help"
                  value={site.notices || ""}
                  onChange={(event) => change("notices", event.target.value)}
                />
              </FormField>
              <p id="site-notices-help" className="admin-field-help">
                {t(
                  "使用 JSON 字符串数组或每行一条公告。",
                  "Use a JSON string array or one notice per line.",
                )}
              </p>
              <details>
                <summary>{t("推送格式", "Promotion format")}</summary>
                <p>
                  <code>推送标题：</code> <code>推送封面：</code>{" "}
                  <code>推送链接：</code>
                </p>
              </details>
            </section>
            <section className="blog-content-panel">
              <h2>{t("外观媒体", "Appearance media")}</h2>
              <p className="admin-field-help">
                {t(
                  "填写图片或视频地址，或直接上传文件。留空时使用主题配色或文字。双方头像在恋爱笔记中设置。图片最大 10 MiB，MP4 / WebM 视频最大 50 MiB。",
                  "Enter an image or video URL, or upload a file. Leave empty to use theme colors or text. Set the couple's avatars in Love journal. Images may be up to 10 MiB and MP4 / WebM videos up to 50 MiB.",
                )}
              </p>
              <div className="form-grid site-media-grid">
                {editableMediaFields.map(([key, zh, en]) => (
                  <SiteMediaField
                    key={key}
                    field={key}
                    label={t(zh, en)}
                    value={key === "background_image" || key === "avatar" ? site[key] : site.media[key]}
                    onChange={changeMedia}
                    onUpload={upload}
                  />
                ))}
              </div>
              <p role="status" aria-live="polite">
                {uploading && t("正在上传媒体…", "Uploading media…")}
              </p>
              {configuredPreviousMedia.length > 0 && (
                <details>
                  <summary>{t("旧版外观配置", "Previous appearance settings")}</summary>
                  <p>{t("选中要在保存时清除的旧配置。", "Select the old settings to clear when you save.")}</p>
                  <div className="blog-actions">
                    {configuredPreviousMedia.map(([key, zh, en]) => (
                      <Button key={key} aria-pressed={clearedMedia.has(key)} onClick={() => setClearedMedia(current => {
                        const next = new Set(current);
                        if (!next.delete(key)) next.add(key);
                        return next;
                      })}>
                        {t("清除：{0}", "Clear {0}", [t(zh, en)])}
                      </Button>
                    ))}
                  </div>
                </details>
              )}
            </section>
          </fieldset>
          <Button type="button" disabled={!uploading} onClick={cancelUpload}>
            {t("取消上传", "Cancel upload")}
          </Button>
          <div className="blog-actions">
            <Button
              type="submit"
              aria-disabled={busy}
              tabIndex={busy ? -1 : undefined}
              onClick={event => {
                if (busy) event.preventDefault();
              }}
            >
              {saving
                ? t("保存中…", "Saving…")
                : t("保存设置", "Save settings")}
            </Button>
          </div>
        </form>
      ) : (
        !failure && <LoadingState />
      )}
    </section>
  );
}
