import { insertVideoBlock, rebaseSelection, renderMarkdown, videoMarkup, type TextSelection } from "./markdown";
import { imageTypes, uploadMedia, videoTypes } from "./upload-media";
import { safeMediaUrl } from "./site-media";
import { articlePasswordError } from "./article-password.ts";
import { isNewsPage } from "./admin-contracts.ts";
import { formatUtcTime, parseUtcDate, utcDateTimeInput } from "./utc-time.ts";
import { formatArticleNewsTime } from "./article-news-time.ts";
import {
  isArticle,
  isArticleAccess,
  isArticlePage,
  isCategories,
  isCategory,
  isEditorLabels,
  isHomeSections,
  isNewsEntry,
  isPublicLabels,
  isSiteInfo,
  isSiteStats,
  isWallPosts,
  type NewsEntry,
} from "./public-contracts";
import { fetchJsonResponse, publicErrorMessage } from "./api";
import { isApiClientError } from "@xcss/web/http-client";
import { t } from "@xcss/web/admin-ui/i18n";
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createAdministratorApiClient } from "@xcss/web/admin-web";
import {
  createXcssAdminApplication,
  InstanceHeaderActions,
  useAdminApplication,
  AccountPage,
} from "@xcss/web/admin-shell";
import {
  Button,
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  Select,
  Table,
  TextField,
} from "@xcss/web/admin-ui";
import "@xcss/web/design-tokens/tokens.css";
import "@xcss/web/design-tokens/tokens.dark.css";
import "@xcss/web/admin-ui/styles.css";
import "@xcss/web/design-tokens/reset.css";
import "@xcss/web/design-tokens/accessibility.css";
import "./fonts.css";
import { startServerCorners } from "@xcss/web/admin-ui/server-corners";
import "./style.css";
import "./public-original.css";
import "./public-layout.css";
import "./admin.css";
import { AdminWorkspace } from "./AdminLayout";
import {
  request,
  type Article,
  type ArticleInput,
  type ArticleSummary,
  type Category,
  type Page,
  type PublicLabel,
  type SiteInfo,
} from "./api";
import { SlidingTitle } from "./SlidingTitle";
import {
  clearValidation,
  languageHref,
  localizeValidation,
  preserveLinkLanguage,
} from "./language";
import {
  CommentsPage,
  Dashboard,
  FamilyPage,
  LabelsPage,
  LetterPage,
  LinksPage,
  NotesPage,
  ResourcesPage,
  SitePage,
  TreeHolePage,
} from "./AdminExtras";
import { FilePicker } from "./FilePicker.tsx";
import { PublicExtras } from "./PublicExtras";
import { HomeSectionsPage, type HomeSection } from "./HomeSections";
import { PublicChrome } from "./PublicChrome";
import { PublicComments } from "./PublicComments";
import { ArticleNews } from "./ArticleNews";
import { ImageLightbox, PublicDialog } from "./MediaPreview";

function ArticleVideo({ url, poster }: { url: string; poster: string | null }) {
  const html = videoMarkup(url, poster);
  return html ? <div className="article-featured-media" dangerouslySetInnerHTML={{ __html: html }} /> : null;
}

function ReadingArticle({ article }: { article: Article }) {
  const readingRef = useRef<HTMLElement | null>(null);
  const [progress, setProgress] = useState(0);
  const [active, setActive] = useState("");
  const [copyrightOpen, setCopyrightOpen] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const rendered = useMemo(() => {
    const holder = document.createElement("template");
    holder.innerHTML = renderMarkdown(article.article_content);
    const headings = Array.from(holder.content.querySelectorAll("h2,h3,h4")).map(
      (node, index) => {
        const id = `section-${index + 1}`;
        node.id = id;
        return {
          id,
          title:
            node.textContent?.trim() ||
            t("第 {0} 节", "Section {0}", [index + 1]),
          level: Number(node.tagName[1]),
        };
      },
    );
    holder.content.querySelectorAll("pre").forEach((pre) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "article-copy-code";
      button.textContent = t("复制代码", "Copy code");
      pre.prepend(button);
    });
    holder.content.querySelectorAll("img").forEach((img) => {
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
      img.setAttribute("role", "button");
      img.setAttribute("tabindex", "0");
      img.setAttribute(
        "aria-label",
        t("查看图片：{0}", "View image: {0}", [
          img.alt || t("文章插图", "Article illustration"),
        ]),
      );
    });
    return { html: holder.innerHTML, headings };
  }, [article.article_content]);
  async function articleAction(target: EventTarget | null) {
    if (!(target instanceof Element)) return;
    const button = target.closest(".article-copy-code");
    if (button) {
      const code =
        button.parentElement?.querySelector("code")?.textContent || "";
      try {
        await navigator.clipboard.writeText(code);
        setCopyStatus(t("代码已复制", "Code copied"));
        window.setTimeout(() => setCopyStatus(""), 2000);
      } catch {
        setCopyStatus(
          t(
            "复制失败，请手动选中代码",
            "Copy failed. Select the code manually.",
          ),
        );
      }
      return;
    }
    const img = target.closest("img");
    if (img && img.closest(".article-markdown"))
      setLightbox(safeMediaUrl(img.getAttribute("src")) ?? null);
  }
  useEffect(() => {
    let frame = 0;
    function update() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const card = readingRef.current;
        if (!card) return;
        const start = card.getBoundingClientRect().top + window.scrollY;
        const end = Math.max(
          start + 1,
          start + card.offsetHeight - window.innerHeight,
        );
        setProgress(
          Math.round(
            Math.min(
              100,
              Math.max(0, ((window.scrollY - start) / (end - start)) * 100),
            ),
          ),
        );
        let current = "";
        for (const heading of rendered.headings) {
          const target = document.getElementById(heading.id);
          if (target && target.getBoundingClientRect().top <= 150)
            current = heading.id;
        }
        setActive(current);
      });
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [rendered]);
  const outline = (
    <ol>
      {rendered.headings.map((heading) => (
        <li key={heading.id} className={`toc-level-${heading.level}`}>
          <a
            className={active === heading.id ? "active" : ""}
            href={`#${heading.id}`}
          >
            {heading.title}
          </a>
        </li>
      ))}
    </ol>
  );
  return (
    <>
      <div
        className="reading-progress"
        role="progressbar"
        aria-label={t("阅读进度", "Reading progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
      >
        <span style={{ width: `${progress}%` }} />
      </div>
      <div className="reading-layout">
        <article className="reading-card reading-article" ref={readingRef}>
          <a href={languageHref("/")}>{t("← 返回文章", "← Back to articles")}</a>
          {article.video_url && <ArticleVideo url={article.video_url} poster={article.article_cover} /> }
          {article.password_required === 0 && (
            <ArticleNews articleId={article.id} />
          )}
          <div
            className="article-markdown"
            onClick={(event) => {
              if (event.target instanceof HTMLImageElement) event.preventDefault();
              void articleAction(event.target);
            }}
            onKeyDown={(event) => {
              if (
                (event.key === "Enter" || event.key === " ") &&
                event.target instanceof HTMLImageElement
              ) {
                event.preventDefault();
                void articleAction(event.target);
              }
            }}
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
          {copyStatus && (
            <span className="article-copy-status" role="status">
              {copyStatus}
            </span>
          )}
          <div className="article-end-info">
            <p>
              {t("文章最后更新于 ", "Last updated ")}
              {formatUtcTime(article.update_time || article.create_time) ||
                t("最近", "Recently")}
            </p>
            <a
              href={languageHref(`/sort?sort_id=${article.sort_id}&label_id=${article.label_id}`)}
            >
              {article.sort_name || t("分类", "Category")} ▶{" "}
              {article.label_name || t("标签", "Tags")}
            </a>
            <blockquote>
              {t("作者：", "Author: ")}
              {article.username || t("站长", "Site owner")}
              <br />
              {t("版权与许可请详阅 ", "For copyright and licensing, see ")}
              <button type="button" onClick={() => setCopyrightOpen(true)}>
                {t("版权声明", "Copyright notice")}
              </button>
            </blockquote>
          </div>
          {article.comment_status === 1 && article.password_required === 0 && (
            <PublicComments articleId={article.id} />
          )}
        </article>
        {rendered.headings.length > 0 && (
          <aside
            className="reading-toc"
            aria-label={t("文章目录", "Article contents")}
          >
            <nav>
              <h3>{t("目录", "Contents")}</h3>
              {outline}
            </nav>
            <details>
              <summary>
                {t("文章目录 · ", "Contents · ")}
                {progress}%
              </summary>
              {outline}
            </details>
          </aside>
        )}
      </div>
      {copyrightOpen && (
        <PublicDialog className="article-copyright-dialog" label={t("版权声明", "Copyright notice")}
          onClose={() => setCopyrightOpen(false)}>
            <button
              type="button"
              aria-label={t("关闭版权声明", "Close copyright notice")}
              onClick={() => setCopyrightOpen(false)}
            >
              ×
            </button>
            <h2>{t("版权声明", "Copyright notice")}</h2>
            <p>
              {t(
                "文章、图片和视频的著作权归各自原作者所有。转载或使用内容时，请遵守原作者的许可要求；本站原创内容采用署名－非商业性使用－相同方式共享 4.0 国际许可协议。",
                "Articles, images, and videos belong to their respective authors. Follow their license terms when using or republishing content. Original content on this site is licensed under CC BY-NC-SA 4.0 International.",
              )}
            </p>
            <p>
              <a
                href="https://creativecommons.org/licenses/by-nc-sa/4.0/"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("查看许可协议", "View license")}
              </a>
            </p>
        </PublicDialog>
      )}
      <ImageLightbox src={lightbox} onClose={() => setLightbox(null)} />
    </>
  );
}

function isDelete(value: unknown): value is { deleted: boolean } {
  return (
    typeof value === "object" &&
    value !== null &&
    "deleted" in value &&
    value.deleted === true
  );
}

function AdminPages() {
  const [page, setPage] = useState(
    () => window.location.hash.slice(1) || "articles",
  );
  useEffect(() => {
    const update = () => setPage(window.location.hash.slice(1) || "articles");
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  function renderPage() {
    if (page === "account") return <AccountPage />;
    if (page === "dashboard") return <Dashboard />;
    if (page === "comments") return <CommentsPage />;
    if (page === "notes") return <NotesPage />;
    if (page === "letter") return <LetterPage />;
    if (page === "site") return <SitePage />;
    if (page === "home") return <HomeSectionsPage />;
    if (page === "labels") return <LabelsPage />;
    if (page === "resources") return <ResourcesPage />;
    if (page === "links") return <LinksPage />;
    if (page === "tree-hole") return <TreeHolePage />;
    if (page === "family") return <FamilyPage />;
    if (page === "categories") return <CategoryManager />;
    if (page.startsWith("edit/"))
      return <ArticleEditor key={page} id={Number(page.slice(5))} />;
    if (page === "new") return <ArticleEditor key="new" />;
    return <ArticleManager />;
  }
  return <AdminWorkspace page={page}>{renderPage()}</AdminWorkspace>;
}

const AdminApp = createXcssAdminApplication({
  product: { name: "blog" },
  client: createAdministratorApiClient({ fetchImpl: fetchJsonResponse }),
  workspace: { fontFamily: "var(--blog-font-ui)" },
  navigation: [],
  loginLandingHref: languageHref("/admin#articles"),
  routes: (
    <div
      style={{ display: "contents" }}
      onInvalidCapture={localizeValidation}
      onInputCapture={clearValidation}
      onChangeCapture={clearValidation}
    >
      <AdminPages />
    </div>
  ),
});

function ArticleManager() {
  const { client, notify } = useAdminApplication();
  const [loaded, setLoaded] = useState<{
    page: number;
    refresh: number;
    data: Page<ArticleSummary>;
  } | null>(null);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(1);
  const [deleting, setDeleting] = useState(false);
  const deletePending = useRef<AbortController | null>(null);
  useEffect(() => {
    setDeleting(false);
    return () => {
      deletePending.current?.abort();
      deletePending.current = null;
    };
  }, [client]);
  const result =
    loaded?.page === page && loaded.refresh === refresh ? loaded.data : null;
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setFailure("");
    void client
      .request(`/api/v1/content/articles?page=${page}&size=15`, isArticlePage, {
        signal: controller.signal,
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(data.total / data.size));
        if (page > lastPage) {
          setLoaded(null);
          setPage(lastPage);
          return;
        }
        setLoaded({ page, refresh, data });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setFailure(t("文章加载失败", "Unable to load articles"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [client, refresh, page]);
  async function remove(id: number) {
    if (
      deletePending.current ||
      !window.confirm(t("确定删除这篇文章？", "Delete this article?"))
    )
      return;
    const controller = new AbortController();
    deletePending.current = controller;
    setDeleting(true);
    setFailure("");
    try {
      await client.request(`/api/v1/content/articles/${id}`, isDelete, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      notify(t("文章已删除", "Article deleted"));
      setLoaded(null);
      setRefresh((value) => value + 1);
    } catch {
      if (!controller.signal.aborted)
        setFailure(
          t("删除失败，请刷新后重试", "Delete failed. Refresh and try again."),
        );
    } finally {
      if (deletePending.current === controller) {
        deletePending.current = null;
        setDeleting(false);
      }
    }
  }
  return (
    <section className="xcss-content-stack">
      <InstanceHeaderActions
        create={() => {
          window.location.hash = "new";
        }}
        createLabel={t("新增文章", "Add article")}
        refresh={() => setRefresh((value) => value + 1)}
        refreshing={busy}
      />
      <PageHeader>
        <div>
          <h1>{t("文章管理", "Articles")}</h1>
          <p>
            {t("管理公开文章与草稿。", "Manage published articles and drafts.")}
          </p>
        </div>
      </PageHeader>
      {failure && (
        <ErrorState onRetry={() => setRefresh((value) => value + 1)}>
          {failure}
        </ErrorState>
      )}
      {busy && !result ? (
        <LoadingState />
      ) : result?.items.length ? (
        <Table aria-label={t("文章列表", "Article list")}>
          <thead>
            <tr>
              <th>{t("标题", "Title")}</th>
              <th>{t("状态", "Status")}</th>
              <th>{t("浏览", "Views")}</th>
              <th>{t("创建时间", "Created at")}</th>
              <th>{t("操作", "Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((item) => (
              <tr key={item.id}>
                <td>
                  <strong>{item.article_title}</strong>
                  <small className="muted">#{item.id}</small>
                </td>
                <td>
                  <span
                    className={item.view_status ? "badge success" : "badge"}
                  >
                    {item.view_status
                      ? t("公开", "Public")
                      : t("加密", "Password protected")}
                  </span>
                </td>
                <td>{item.view_count}</td>
                <td>{formatUtcTime(item.create_time) || "—"}</td>
                <td>
                  <div className="xcss-actions">
                    <Button
                      onClick={() => {
                        window.location.hash = `edit/${item.id}`;
                      }}
                    >
                      {t("编辑", "Edit")}
                    </Button>
                    <Button
                      className="xcss-danger"
                      disabled={deleting}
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
        result && (
          <EmptyState>
            {t(
              "还没有文章。点击“新增文章”开始创作。",
              "No articles yet. Select “Add article” to begin writing.",
            )}
          </EmptyState>
        )
      )}
      {result && (result.total > 15 || page > 1) && (
        <nav className="pager" aria-label={t("分页", "Pagination")}>
          <Button
            disabled={busy || page <= 1}
            onClick={() => setPage(page - 1)}
          >
            {t("上一页", "Previous page")}
          </Button>
          <span>
            {t("第 {0} 页 · 共 {1} 篇", "Page {0} · {1} articles", [
              page,
              result.total,
            ])}
          </span>
          <Button
            disabled={busy || page * 15 >= result.total}
            onClick={() => setPage(page + 1)}
          >
            {t("下一页", "Next page")}
          </Button>
        </nav>
      )}
    </section>
  );
}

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
function ArticleEditor({ id }: { id?: number }) {
  const { client, notify } = useAdminApplication();
  const [article, setArticle] = useState<ArticleInput>(emptyArticle);
  const [hasExistingPassword, setHasExistingPassword] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [labels, setLabels] = useState<
    { id: number; sort_id: number; label_name: string }[]
  >([]);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const [contentVideo, setContentVideo] = useState("");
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
      setFailure(t("请输入 MP4、WebM、YouTube 或哔哩哔哩视频地址。", "Enter an MP4, WebM, YouTube or Bilibili video URL."));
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
                    <option value={0}>
                      {t("选择分类", "Select a category")}
                    </option>
                    {categories.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.sort_name}
                      </option>
                    ))}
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
              <div className="xcss-actions">
                <Button
                  type="button"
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
              <div className="form-grid">
                <FormField label={t("正文视频地址", "Content video URL")}>
                  <TextField disabled={uploading} value={contentVideo}
                    onChange={event => setContentVideo(event.target.value)}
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
                <FilePicker label={t("上传正文视频", "Upload content video")} accept={videoTypes}
                  disabled={uploading} onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    void upload(file, "body");
                  }}
                />
              </div>
              {preview && <section className="editor-markdown-preview">
                <div className="article-markdown" dangerouslySetInnerHTML={{ __html: previewHtml }} />
              </section>}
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
                {!article.view_status && (
                  <div>
                    <FormField
                      label={t("文章访问密码", "Article access password")}
                    >
                      <TextField
                        type="password"
                        aria-describedby={
                          articlePasswordError(
                            article.password,
                            hasExistingPassword,
                          )
                            ? "xocs-article-password-error"
                            : undefined
                        }
                        aria-invalid={
                          !!articlePasswordError(
                            article.password,
                            hasExistingPassword,
                          ) || undefined
                        }
                        placeholder={
                          hasExistingPassword
                            ? t(
                                "留空则保留原密码",
                                "Leave empty to keep the current password",
                              )
                            : t("至少 12 字节", "At least 12 bytes")
                        }
                        value={article.password || ""}
                        onChange={(event) =>
                          change("password", event.target.value || null)
                        }
                      />
                    </FormField>
                    {articlePasswordError(
                      article.password,
                      hasExistingPassword,
                    ) && (
                      <p id="xocs-article-password-error" role="alert">
                        {articlePasswordError(
                          article.password,
                          hasExistingPassword,
                        )}
                      </p>
                    )}
                  </div>
                )}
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
          {id && <ArticleNewsEditor id={id} />}
        </>
      )}
    </section>
  );
}

function ArticleNewsEditor({ id }: { id: number }) {
  const { client, notify } = useAdminApplication();
  const [query, setQuery] = useState({ article: id, page: 1, version: 0 });
  const page = query.article === id ? query.page : 1,
    attempt = query.article === id ? query.version : 0;
  const [result, setResult] = useState<{
    client: typeof client;
    id: number;
    page: number;
    attempt: number;
    data: Page<NewsEntry> | null;
    failure: string;
  } | null>(null);
  const [content, setContent] = useState(""),
    [date, setDate] = useState(""),
    [editing, setEditing] = useState<NewsEntry | null>(null),
    [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const savePending = useRef<AbortController | null>(null);
  const creation = useRef<{ key: string; body: string } | null>(null);
  const current =
    result?.client === client &&
    result.id === id &&
    result.page === page &&
    result.attempt === attempt
      ? result
      : null;
  const data = current?.data ?? null,
    loadFailure = current?.failure ?? "",
    ready = !!data;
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
  function reload(nextPage = page) {
    setQuery((current) => ({
      article: id,
      page: nextPage,
      version: current.article === id ? current.version + 1 : 1,
    }));
  }
  useEffect(() => {
    reset();
    setSaving(false);
    return () => {
      savePending.current?.abort();
      savePending.current = null;
    };
  }, [client, id]);
  useEffect(() => {
    const controller = new AbortController();
    void client
      .request(
        `/api/v1/content/articles/${id}/news?page=${page}&size=20`,
        (value): value is Page<NewsEntry> =>
          isNewsPage(value) && value.page === page && value.size === 20,
        { signal: controller.signal },
      )
      .then((value) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(value.total / value.size));
        if (page > lastPage) {
          setQuery((current) => ({
            article: id,
            page: lastPage,
            version: current.version + 1,
          }));
          return;
        }
        setResult({ client, id, page, attempt, data: value, failure: "" });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({
            client,
            id,
            page,
            attempt,
            data: null,
            failure: t("文章进展加载失败", "Unable to load article updates"),
          });
      });
    return () => controller.abort();
  }, [client, id, page, attempt]);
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
    if (!content.trim() || Array.from(content.trim()).length > 1024) {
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
        `/api/v1/content/articles/${id}/news${editing ? `/${editing.id}` : ""}`,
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
      reload(1);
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
        `/api/v1/content/articles/${id}/news/${entryId}`,
        isDelete,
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
        <ErrorState onRetry={() => reload()}>{loadFailure}</ErrorState>
      )}
      {!current && <LoadingState />}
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
            onClick={() => reload(page - 1)}
          >
            {t("上一页", "Previous page")}
          </Button>
          <span>{t("第 {0} 页", "Page {0}", [page])}</span>
          <Button
            disabled={saving || !data || page * data.size >= data.total}
            onClick={() => reload(page + 1)}
          >
            {t("下一页", "Next page")}
          </Button>
        </nav>
      )}
    </section>
  );
}

function CategoryManager() {
  const { client, notify } = useAdminApplication();
  const [categories, setCategories] = useState<Category[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [failure, setFailure] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const savePending = useRef<AbortController | null>(null);
  const deletePending = useRef<{
      id: number;
      controller: AbortController;
    } | null>(null),
    editingId = useRef<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  useEffect(() => {
    setSaving(false);
    setDeleting(null);
    return () => {
      savePending.current?.abort();
      deletePending.current?.controller.abort();
      savePending.current = null;
      deletePending.current = null;
    };
  }, [client]);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setFailure("");
    void client
      .request("/api/v1/categories", isCategories, {
        signal: controller.signal,
      })
      .then((value) => {
        if (!controller.signal.aborted) setCategories(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setFailure(t("分类加载失败", "Unable to load categories"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [client, refresh]);
  function edit(item: Category) {
    if (savePending.current) return;
    editingId.current = item.id;
    setEditing(item.id);
    setName(item.sort_name);
    setDescription(item.sort_description || "");
    setPriority(item.priority ?? 0);
  }
  function reset() {
    editingId.current = null;
    setEditing(null);
    setName("");
    setDescription("");
    setPriority(0);
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (
      (deletePending.current && deletePending.current.id === editing) ||
      savePending.current
    )
      return;
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    try {
      await client.request(
        editing
          ? `/api/v1/content/categories/${editing}`
          : "/api/v1/content/categories",
        isCategory,
        {
          method: editing ? "PUT" : "POST",
          signal: controller.signal,
          body: JSON.stringify({
            name,
            description: description || null,
            priority,
          }),
        },
      );
      if (controller.signal.aborted) return;
      reset();
      setRefresh((value) => value + 1);
      notify(t("分类已保存", "Category saved"));
      setFailure("");
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(
          publicErrorMessage(
            reason,
            t("分类保存失败", "Unable to save category"),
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
      deletePending.current ||
      !window.confirm(t("确定删除这个分类？", "Delete this category?"))
    )
      return;
    const controller = new AbortController();
    deletePending.current = { id, controller };
    setDeleting(id);
    setFailure("");
    try {
      await client.request(`/api/v1/content/categories/${id}`, isDelete, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setCategories((current) => current.filter((item) => item.id !== id));
      if (editingId.current === id) reset();
      setRefresh((value) => value + 1);
      notify(t("分类已删除", "Category deleted"));
    } catch (reason) {
      if (!controller.signal.aborted) {
        setFailure(
          typeof reason === "object" &&
            reason !== null &&
            "status" in reason &&
            reason.status === 409
            ? t(
                "分类仍被文章使用，或删除后首页将没有启用的栏目。请先移走文章或启用其他首页栏目，再删除此分类。",
                "This category still contains articles, or deleting it would leave no enabled home sections. Move its articles or enable another home section before deleting it.",
              )
            : publicErrorMessage(
                reason,
                t("分类删除失败", "Unable to delete category"),
              ),
        );
      }
    } finally {
      if (deletePending.current?.controller === controller) {
        deletePending.current = null;
        setDeleting(null);
      }
    }
  }
  return (
    <section className="xcss-content-stack">
      <PageHeader>
        <div>
          <h1>{t("分类管理", "Categories")}</h1>
        </div>
      </PageHeader>
      {failure && (
        <ErrorState onRetry={() => setRefresh((value) => value + 1)}>
          {failure}
        </ErrorState>
      )}
      <fieldset className="xocs-fieldset" disabled={saving}>
        <form className="inline-form" onSubmit={(event) => void save(event)}>
          <FormField label={t("分类名称", "Category name")}>
            <TextField
              required
              maxLength={64}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FormField>
          <FormField label={t("分类描述", "Category description")}>
            <TextField
              maxLength={200}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
          <FormField label={t("优先级", "Priority")}>
            <TextField
              type="number"
              value={priority}
              onChange={(event) => setPriority(Number(event.target.value) || 0)}
            />
          </FormField>
          <Button
            type="submit"
            disabled={saving || (deleting !== null && deleting === editing)}
          >
            {saving
              ? t("保存中…", "Saving…")
              : editing
                ? t("保存修改", "Save changes")
                : t("创建分类", "Create category")}
          </Button>
          {editing && (
            <Button type="button" onClick={reset}>
              {t("取消编辑", "Cancel editing")}
            </Button>
          )}
        </form>
        {categories.length ? (
          <Table aria-label={t("分类列表", "Category list")}>
            <thead>
              <tr>
                <th>{t("名称", "Name")}</th>
                <th>{t("描述", "Description")}</th>
                <th>{t("排序", "Order")}</th>
                <th>{t("操作", "Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((item) => (
                <tr key={item.id}>
                  <td>{item.sort_name}</td>
                  <td>{item.sort_description || "—"}</td>
                  <td>{item.priority ?? 0}</td>
                  <td>
                    <div className="xcss-actions">
                      <Button onClick={() => edit(item)}>
                        {t("编辑", "Edit")}
                      </Button>
                      <Button
                        className="xcss-danger"
                        disabled={deleting !== null}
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
        ) : busy ? (
          <LoadingState />
        ) : (
          !failure && (
            <EmptyState>{t("暂无分类", "No categories yet")}</EmptyState>
          )
        )}
      </fieldset>
    </section>
  );
}

function HomeArticleCard({ item }: { item: ArticleSummary }) {
  return (
    <a className="article-card" href={languageHref(`/article/${item.id}`)}>
      <div className="article-card-cover">
        {safeMediaUrl(item.article_cover) ? (
          <img
            src={safeMediaUrl(item.article_cover) || ""}
            alt=""
            loading="lazy"
          />
        ) : (
          <span>
            {t("遇事不决，可问春风", "Let the spring breeze guide you")}
          </span>
        )}
      </div>
      <div className="article-card-body">
        <small>
          {t("📅 发布于 ", "📅 Published ")}
          {formatUtcTime(item.create_time) || t("最近", "Recently")}
        </small>
        <h3>
          <SlidingTitle text={item.article_title} />
        </h3>
        <p className="article-card-stats">
          🔥 {item.view_count}
          {t(" 热度 💬 ", " views 💬 ")}
          {item.comment_count}
          {t(" 评论 🧡 ", " comments 🧡 ")}
          {item.like_count}
          {t(" 点赞", " likes")}
        </p>
        <span className="article-card-tags">
          {item.sort_name && <span>📁 {item.sort_name}</span>}
          {item.label_name && <span>🏷 {item.label_name}</span>}
          {item.view_status === 0 && (
            <span>{t("🔒 密码文章", "🔒 Password protected")}</span>
          )}
        </span>
      </div>
    </a>
  );
}

function noticeList(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed))
      return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    /* Plain text notice. */
  }
  return value
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);
}
function noticeText(value: string | null | undefined) {
  return (
    noticeList(value)
      .filter(
        (item) =>
          !["推送标题：", "推送封面：", "推送链接："].some((prefix) =>
            item.startsWith(prefix),
          ),
      )
      .join(" · ") || t("欢迎光临", "Welcome")
  );
}
function pushNotice(value: string | null | undefined) {
  const lines = noticeList(value);
  const title = lines.find((item) => item.startsWith("推送标题："))?.slice(5);
  const cover = lines.find((item) => item.startsWith("推送封面："))?.slice(5);
  const link = lines.find((item) => item.startsWith("推送链接："))?.slice(5);
  return title && link ? { title, cover, link } : null;
}

function HomeAside({
  site,
  categories,
  recommendedArticles,
  labels,
  messages,
  articleTotal,
  viewTotal,
}: {
  site: SiteInfo | null;
  categories: Category[];
  recommendedArticles: ArticleSummary[];
  labels: PublicLabel[];
  messages: { message: string }[];
  articleTotal: number;
  viewTotal: number;
}) {
  const searchLanguage = new URLSearchParams(window.location.search).get(
    "lang",
  );
  return (
    <aside className="home-aside" aria-label={t("网站侧栏", "Site sidebar")}>
      <section className="aside-profile">
        <div className="aside-avatar">
          {safeMediaUrl(site?.avatar)
            ? <img src={safeMediaUrl(site?.avatar)} alt={t("站长头像", "Site owner avatar")} />
            : <span aria-hidden="true">{(site?.web_name || "blog").trim()[0]}</span>}
        </div>
        <h2>{site?.web_name || "blog"}</h2>
        <div className="aside-stats">
          <span>
            {t("📖 文章", "📖 Articles")}
            <strong>{articleTotal}</strong>
          </span>
          <span>
            {t("📒 分类", "📒 Categories")}
            <strong>{categories.length}</strong>
          </span>
          <span>
            {t("🔥 访问量", "🔥 Views")}
            <strong>{viewTotal}</strong>
          </span>
        </div>
      </section>
      <form className="aside-search" action="/search" method="get">
        {searchLanguage && (
          <input type="hidden" name="lang" value={searchLanguage} />
        )}
        <label htmlFor="home-search">{t("搜索", "Search")}</label>
        <div>
          <input
            id="home-search"
            name="q"
            maxLength={200}
            placeholder={t("搜索文章", "Search articles")}
          />
          <button type="submit" aria-label={t("搜索", "Search")}>
            ⌕
          </button>
        </div>
      </form>
      {recommendedArticles.length > 0 && (
        <section className="aside-featured">
          <h2>{t("✧ 推荐位", "✧ Featured")}</h2>
          {recommendedArticles.slice(0, 2).map((item) => (
            <a key={item.id} href={languageHref(`/article/${item.id}`)}>
              {safeMediaUrl(item.article_cover) && (
                <img
                  src={safeMediaUrl(item.article_cover) || ""}
                  alt=""
                  loading="lazy"
                />
              )}
              <strong>{item.article_title}</strong>
            </a>
          ))}
        </section>
      )}
      {recommendedArticles.length > 0 && (
        <section className="aside-recommended">
          <h2>{t("🔥 推荐文章", "🔥 Recommended articles")}</h2>
          {recommendedArticles.map((item) => (
            <a href={languageHref(`/article/${item.id}`)} key={item.id}>
              {safeMediaUrl(item.article_cover) ? (
                <img
                  src={safeMediaUrl(item.article_cover) || ""}
                  alt=""
                  loading="lazy"
                />
              ) : (
                <span className="aside-recommend-cover">
                  {t("诗意生活", "A poetic life")}
                </span>
              )}
              <span>
                {item.article_title}
                <small>
                  ◷ {formatUtcTime(item.create_time) || t("最近", "Recently")}
                </small>
              </span>
            </a>
          ))}
        </section>
      )}
      {labels.length > 0 && (
        <section className="aside-labels">
          <h2>{t("🏷 标签", "🏷 Tags")}</h2>
          <div>
            {labels.slice(0, 28).map((item) => (
              <a
                key={item.id}
                href={languageHref(`/sort?sort_id=${item.sort_id}&label_id=${item.id}`)}
              >
                {item.label_name}
              </a>
            ))}
          </div>
        </section>
      )}
      {messages.length > 0 && (
        <section className="aside-latest">
          <h2>{t("💬 最新弹幕", "💬 Recent messages")}</h2>
          <div>
            {messages.slice(0, 9).map((item, index) => (
              <p key={index}>{item.message}</p>
            ))}
          </div>
        </section>
      )}
      {categories.length > 0 && (
        <section
          className="aside-categories"
          aria-label={t("分类速览", "Category overview")}
        >
          {categories.map((item, index) => (
            <a
              key={item.id}
              href={languageHref(`/sort?sort_id=${item.id}`)}
              style={{
                background: [
                  "linear-gradient(110deg,#358bff,#15c6ff)",
                  "linear-gradient(110deg,#18c9a7,#1eebeb)",
                  "linear-gradient(110deg,#ff6655,#ffbf37)",
                  "linear-gradient(110deg,#8c72e9,#d3a4f4)",
                ][index % 4],
              }}
            >
              <small>{t("速览", "Overview")}</small>
              <strong>{item.sort_name}</strong>
              <span>
                {item.sort_description ||
                  t("查看更多文章 →", "More articles →")}
              </span>
            </a>
          ))}
        </section>
      )}
    </aside>
  );
}

function Site() {
  const [site, setSite] = useState<SiteInfo | null>(null);
  const [stats, setStats] = useState<{
    article_count: number;
    view_count: number;
  } | null>(null);
  const [sections, setSections] = useState<HomeSection[]>([]);
  const [sectionItems, setSectionItems] = useState<
    Record<number, Page<ArticleSummary>>
  >({});
  const [article, setArticle] = useState<Article | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [recommendedArticles, setRecommendedArticles] = useState<
    ArticleSummary[]
  >([]);
  const [labels, setLabels] = useState<PublicLabel[]>([]);
  const [messages, setMessages] = useState<{ message: string }[]>([]);
  const [failure, setFailure] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [articleRead, setArticleRead] = useState<{ step: "detail" | "access" }>({ step: "detail" });
  const [articleFailure, setArticleFailure] = useState<{ message: string; retry: "detail" | "access" } | null>(null);
  const unlocking = useRef<AbortController | null>(null);
  const [accessTips, setAccessTips] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [pushOpen, setPushOpen] = useState(false);
  const articleId = /^\/article\/(\d+)$/.exec(window.location.pathname)?.[1];
  const push = useMemo(() => pushNotice(site?.notices), [site?.notices]);
  useEffect(() => {
    if (articleId || !push || !safeMediaUrl(push.link)) return;
    const key = `xocs-push:${push.link}`;
    try {
      if (window.localStorage.getItem(key) === "seen") return;
    } catch {
      /* Storage may be disabled. */
    }
    const timer = window.setTimeout(() => {
      setPushOpen(true);
      try {
        window.localStorage.setItem(key, "seen");
      } catch {
        /* Storage may be disabled. */
      }
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [articleId, push]);
  useEffect(() => {
    const controller = new AbortController();
    void request("/api/v1/site", isSiteInfo, { signal: controller.signal })
      .then(setSite)
      .catch(() => {
        if (!articleId && !controller.signal.aborted) {
          setFailure(t("网站信息加载失败", "Unable to load site information"));
        }
      });
    void request("/api/v1/site/stats", isSiteStats, {
      signal: controller.signal,
    })
      .then(setStats)
      .catch(() => {});
    void request("/api/v1/categories", isCategories, {
      signal: controller.signal,
    })
      .then(setCategories)
      .catch(() => {});
    if (!articleId)
      void request("/api/v1/articles?size=5&recommended=true", isArticlePage, {
        signal: controller.signal,
      })
        .then((result) => setRecommendedArticles(result.items))
        .catch(() => {});
    if (!articleId) {
      void request("/api/v1/labels", isPublicLabels, {
        signal: controller.signal,
      })
        .then(setLabels)
        .catch(() => {});
      void request("/api/v1/tree-hole?size=9", isWallPosts, {
        signal: controller.signal,
      })
        .then(setMessages)
        .catch(() => {});
    }
    if (!articleId)
      void request("/api/v1/home-sections", isHomeSections, {
        signal: controller.signal,
      })
        .then(setSections)
        .catch(() =>
          setFailure(t("首页栏目加载失败", "Unable to load home sections")),
        );
    return () => controller.abort();
  }, [articleId]);
  useEffect(() => {
    if (articleId || !sections.length) return;
    const controller = new AbortController();
    void Promise.all(
      sections.map(async (section) => {
        const filter =
          section.kind === "recommended"
            ? "&recommended=true"
            : section.kind === "category"
              ? `&sort_id=${section.sort_id}`
              : "";
        const result = await request(
          `/api/v1/articles?size=6${filter}`,
          isArticlePage,
          { signal: controller.signal },
        );
        return [section.id, result] as const;
      }),
    )
      .then((results) => {
        if (!controller.signal.aborted)
          setSectionItems(Object.fromEntries(results));
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setFailure(t("首页文章加载失败", "Unable to load home articles"));
      });
    return () => controller.abort();
  }, [articleId, sections]);
  useEffect(() => {
    if (!articleId) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setArticleFailure(null);
    const path = `/api/v1/articles/${articleId}`;
    async function readAccess() {
      try {
        const result = await request(`${path}/access`, isArticleAccess, options);
        if (controller.signal.aborted) return;
        if (result.password_required) {
          setNeedsPassword(true);
          setAccessTips(result.tips);
        } else {
          setArticleFailure({ message: t("文章加载失败", "Unable to load the article"), retry: "detail" });
        }
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (isApiClientError(reason) && reason.status === 404) {
          setArticleFailure({ message: t("文章不存在", "Article not found"), retry: "detail" });
        } else {
          setArticleFailure({ message: publicErrorMessage(reason), retry: "access" });
        }
      }
    }
    if (articleRead.step === "access") {
      void readAccess();
    } else {
      void request(path, isArticle, options)
        .then(value => { if (!controller.signal.aborted) setArticle(value); })
        .catch(reason => {
          if (controller.signal.aborted) return;
          if (isApiClientError(reason) && reason.status === 404) {
            void readAccess();
          } else {
            setArticleFailure({ message: publicErrorMessage(reason), retry: "detail" });
          }
        });
    }
    return () => {
      controller.abort();
      unlocking.current?.abort();
    };
  }, [articleId, articleRead]);

  async function unlock(event: React.FormEvent) {
    event.preventDefault();
    if (unlocking.current) return;
    const controller = new AbortController();
    unlocking.current = controller;
    try {
      const found = await request(
        `/api/v1/articles/${articleId}/unlock`,
        isArticle,
        { method: "POST", body: JSON.stringify({ password }), signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setArticle(found);
      setNeedsPassword(false);
      setFailure("");
      setPassword("");
    } catch (reason) {
      if (!controller.signal.aborted) setFailure(
        isApiClientError(reason) && [401, 403, 404].includes(reason.status)
          ? t("访问密码错误或文章不可用", "Incorrect password or article unavailable")
          : publicErrorMessage(reason),
      );
    } finally {
      if (unlocking.current === controller) unlocking.current = null;
    }
  }
  const latest = sections.find((section) => section.kind === "latest");
  return (
    <PublicChrome
      site={site}
      home={!articleId}
      title={article?.article_title || t("文章", "Articles")}
      cover={article?.article_cover}
      articleMeta={
        article
          ? {
              author: article.username,
              date: article.create_time,
              views: article.view_count,
              comments: article.comment_count,
              likes: article.like_count,
            }
          : undefined
      }
    >
      {failure && <p role="alert">{failure}</p>}
      {articleFailure && <p role="alert">
        {articleFailure.message}{" "}
        <button type="button" onClick={() => setArticleRead({ step: articleFailure.retry })}>
          {t("重试", "Try again")}
        </button>
      </p>}
      {articleId ? (
        article ? (
          <ReadingArticle article={article} />
        ) : needsPassword ? (
          <form
            className="reading-card password-form"
            onSubmit={(event) => void unlock(event)}
          >
            <h2>
              {t(
                "这篇文章需要访问密码",
                "This article requires an access password",
              )}
            </h2>
            {accessTips && <p>{accessTips}</p>}
            <label>
              {t("访问密码", "Access password")}
              <input
                type="password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <button type="submit">{t("阅读文章", "Read article")}</button>
          </form>
        ) : articleFailure ? null : (
          <p>{t("正在加载文章…", "Loading article…")}</p>
        )
      ) : (
        <div className="home-layout">
          <HomeAside
            site={site}
            categories={categories}
            recommendedArticles={recommendedArticles}
            labels={labels}
            messages={messages}
            articleTotal={
              stats?.article_count ??
              (latest ? sectionItems[latest.id]?.total || 0 : 0)
            }
            viewTotal={stats?.view_count || 0}
          />
          <div className="home-content">
            <div className="announcement">
              <span aria-hidden="true">🔊</span>
              <p>{noticeText(site?.notices)}</p>
            </div>
            {sections.map((section) => {
              const page = sectionItems[section.id];
              const more =
                section.kind === "category"
                  ? `/sort?sort_id=${section.sort_id}`
                  : section.kind === "recommended"
                    ? "/sort?recommended=1"
                    : "/sort";
              return (
                <section
                  className="home-section"
                  key={section.id}
                  aria-label={section.title}
                >
                  <div className="section-heading">
                    <h2>
                      <span className="section-squares" aria-hidden="true" />
                      {section.title}
                    </h2>
                    <a href={languageHref(more)}>
                      <span className="more-chevrons" aria-hidden="true">
                        ❯❯
                      </span>{" "}
                      {t("更多", "More")}
                    </a>
                  </div>
                  <div className="article-grid">
                    {page?.items.map((item) => (
                      <HomeArticleCard item={item} key={item.id} />
                    ))}
                  </div>
                  {page && page.items.length === 0 && (
                    <div className="public-empty-state home-empty-section">
                      <span aria-hidden="true">✎</span>
                      <h3>
                        {t(
                          "这个栏目还没有文章。",
                          "No articles in this section yet.",
                        )}
                      </h3>
                      <p>
                        {t(
                          "浏览其它分类，或到留言页分享你的想法。",
                          "Browse other categories, or leave a thought on the message wall.",
                        )}
                      </p>
                      <div>
                        <a href={languageHref("/sort")}>
                          {t("浏览文章", "Browse articles")}{" "}
                          <span aria-hidden="true">↗</span>
                        </a>
                        <a href={languageHref("/message")}>
                          {t("给我留言", "Leave a message")}{" "}
                          <span aria-hidden="true">↗</span>
                        </a>
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}
      {pushOpen && push && safeMediaUrl(push.link) && (
        <PublicDialog className="push-dialog" label={t("每日推荐", "Daily recommendation")}
          onClose={() => setPushOpen(false)}>
            <button
              className="push-close"
              type="button"
              aria-label={t("关闭每日推荐", "Close daily recommendation")}
              onClick={() => setPushOpen(false)}
            >
              ×
            </button>
            <h2>{t("每日推荐", "Daily recommendation")}</h2>
            <h3>{push.title}</h3>
            {safeMediaUrl(push.cover || null) && (
              <img
                src={safeMediaUrl(push.cover || null) || ""}
                alt={t("推荐封面", "Recommended cover")}
              />
            )}
            <a
              href={safeMediaUrl(push.link) || undefined}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setPushOpen(false)}
            >
              {t("立即前往 →", "Visit now →")}
            </a>
        </PublicDialog>
      )}
    </PublicChrome>
  );
}

function NotFoundPage() {
  return (
    <PublicChrome title={t("页面不存在", "Page not found")}>
      <section className="public-empty-state">
        <h2>{t("页面不存在", "Page not found")}</h2>
        <a href={languageHref("/")}>{t("返回首页", "Back to home")}</a>
      </section>
    </PublicChrome>
  );
}

export function mountApplication() {
  startServerCorners(document);
  const target = document.getElementById("root");
  if (!target) throw new Error("Missing Blog root element");
  const root = createRoot(target);
  flushSync(() =>
    root.render(
      <StrictMode>
        <div
          style={{ display: "contents" }}
          onClickCapture={preserveLinkLanguage}
        >
          {window.location.pathname.startsWith("/admin") ? (
            <div className="xocs-admin-app" data-xcss-scope="">
              <AdminApp />
            </div>
          ) : [
              "/jotting",
              "/menory",
              "/message",
              "/favorite",
              "/travel",
              "/love",
              "/sort",
              "/search",
              "/letter",
            ].includes(window.location.pathname) ? (
            <PublicExtras />
          ) : window.location.pathname === "/" ||
            /^\/article\/[^/]+$/.test(window.location.pathname) ? (
            <Site />
          ) : (
            <NotFoundPage />
          )}
        </div>
      </StrictMode>,
    ),
  );
  document.documentElement.dataset.blogRuntime = "react";
}
