import {
  isDeleted,
  isAdminLink,
  isLinksPage,
  type AdminLink,
} from "../../api/admin-contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useAdminApplication } from "../shell";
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
} from "../ui";
import { AdminPager, useAdminPage } from "../pagination";
import { useRowMutation } from "../row-mutation";

const emptyLink = {
  title: "",
  classify: "",
  cover: "",
  url: "",
  introduction: "",
  link_type: "favorites",
  status: true,
};
const emptyEditor = { id: null as number | null, form: emptyLink };
export function LinksPage() {
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const focusEditor = useRef(false);
  const { client, notify } = useAdminApplication();
  const { mutate, pendingIds, isPending, hasPending } = useRowMutation(client);
  const saving = pendingIds.has(null);
  const [{ id: editing, form }, setEditor] = useState(emptyEditor);
  const [failure, setFailure] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState(-1);
  const filters = new URLSearchParams();
  if (kind) filters.set("kind", kind);
  if (status >= 0) filters.set("status", String(status));
  const { data, pagination, loadFailure, setCurrentPage, reload } = useAdminPage(
    client,
    "/api/v1/content/links",
    isLinksPage,
    t("资源列表加载失败", "Unable to load resources"),
    { filters: filters.toString() },
  );
  useLayoutEffect(() => {
    if (!focusEditor.current) return;
    focusEditor.current = false;
    editorHeading.current?.focus();
  }, [form]);
  function refresh() {
    setFailure("");
    reload();
  }
  function setPage(page: number) {
    setFailure("");
    setCurrentPage(page);
  }
  function edit(item: AdminLink) {
    if (isPending(null) || isPending(item.id)) return;
    focusEditor.current = true;
    setEditor({
      id: item.id,
      form: {
        title: item.title || "",
        classify: item.classify || "",
        cover: item.cover || "",
        url: item.url || "",
        introduction: item.introduction || "",
        link_type: item.link_type || "favorites",
        status: item.status === 1,
      },
    });
  }
  function change<K extends keyof typeof emptyLink>(
    key: K,
    value: (typeof emptyLink)[K],
  ) {
    setEditor((current) => ({ ...current, form: { ...current.form, [key]: value } }));
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (hasPending()) return;
    return mutate(null, async (signal) => {
      setFailure("");
      try {
        await client.request(
          editing ? `/api/v1/content/links/${editing}` : "/api/v1/content/links",
          (value): value is AdminLink =>
            isAdminLink(value) && (editing === null || value.id === editing),
          {
            method: editing ? "PUT" : "POST",
            signal,
            body: JSON.stringify({
              ...form,
              classify: form.classify || null,
              cover: form.cover || null,
              url: form.url || null,
              introduction: form.introduction || null,
            }),
          },
        );
        if (signal.aborted) return;
        setEditor(emptyEditor);
        refresh();
        notify(t("资源已保存", "Resource saved"));
      } catch (reason) {
        if (!signal.aborted)
          setFailure(publicErrorMessage(reason, t("保存资源失败", "Unable to save resource")));
      }
    });
  }
  function refreshFrom(button: HTMLButtonElement) {
    if (button === document.activeElement) editorHeading.current?.focus();
    refresh();
  }
  function remove(id: number, button: HTMLButtonElement) {
    if (isPending(null) || isPending(id) || !window.confirm(t("确定删除这条资源？", "Delete this resource?"))) return;
    return mutate(id, async (signal) => {
      setFailure("");
      try {
        await client.request(`/api/v1/content/links/${id}`, isDeleted, { method: "DELETE", signal });
        if (signal.aborted) return;
        setEditor((current) => current.id === id ? emptyEditor : current);
        refreshFrom(button);
        notify(t("资源已删除", "Resource deleted"));
      } catch {
        if (!signal.aborted) setFailure(t("删除资源失败", "Unable to delete resource"));
      }
    });
  }
  function approve(id: number, button: HTMLButtonElement) {
    if (isPending(null)) return;
    return mutate(id, async (signal) => {
      setFailure("");
      try {
        const approved = await client.request(`/api/v1/content/links/${id}/status`, (value): value is AdminLink =>
          isAdminLink(value) && value.id === id && value.status === 1, {
          method: "PUT",
          signal,
          body: JSON.stringify({ active: true }),
        });
        if (signal.aborted) return;
        setEditor((current) => current.id === id
          ? { ...current, form: { ...current.form, status: approved.status === 1 } }
          : current);
        refreshFrom(button);
        notify(t("友链已审核通过", "Friend link approved"));
      } catch (reason) {
        if (!signal.aborted) setFailure(publicErrorMessage(reason, t("审核失败", "Review failed")));
      }
    });
  }
  return (
    <section className="blog-content-stack admin-links-page">
      <PageHeader>
        <div>
          <h1>{t("内容资源", "Content resources")}</h1>
          <p>
            {t(
              "维护友链、收藏、照片和音乐条目。",
              "Manage friend links, favorites, photos, and music.",
            )}
          </p>
        </div>
      </PageHeader>
      {(failure || loadFailure) && (
        <ErrorState onRetry={refresh}>{failure || loadFailure}</ErrorState>
      )}
      <div className="inline-form">
        <FormField label={t("类型筛选", "Filter by type")}>
          <Select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{t("全部", "All")}</option>
            <option value="friendUrl">{t("友链", "Friend links")}</option>
            <option value="favorites">{t("收藏", "Favorites")}</option>
            <option value="lovePhoto">{t("照片", "Photos")}</option>
            <option value="funny">{t("音乐与趣味", "Music and fun")}</option>
          </Select>
        </FormField>
        <FormField label={t("状态筛选", "Filter by status")}>
          <Select
            value={status}
            onChange={(event) => {
              setStatus(Number(event.target.value));
              setPage(1);
            }}
          >
            <option value={-1}>{t("全部", "All")}</option>
            <option value={0}>
              {t("待审核/隐藏", "Pending review / hidden")}
            </option>
            <option value={1}>{t("已公开", "Published")}</option>
          </Select>
        </FormField>
      </div>
      <fieldset className="admin-form-fieldset" disabled={saving}>
        <form className="editor-form" onSubmit={(event) => void save(event)}>
          <h2 ref={editorHeading} tabIndex={-1}>
            {editing
              ? t("编辑资源", "Edit resource")
              : t("新增资源", "Add resource")}
          </h2>
          <fieldset className="admin-form-fieldset" disabled={editing !== null && pendingIds.has(editing)}>
            <div className="form-grid">
              <FormField label={t("类型", "Type")}>
                <Select
                  value={form.link_type}
                  onChange={(event) => change("link_type", event.target.value)}
                >
                  <option value="favorites">{t("收藏", "Favorites")}</option>
                  <option value="friendUrl">{t("友链", "Friend links")}</option>
                  <option value="lovePhoto">{t("照片", "Photos")}</option>
                  <option value="funny">
                    {t("音乐与趣味", "Music and fun")}
                  </option>
                </Select>
              </FormField>
              <FormField label={t("分类", "Category")}>
                <TextField
                  maxLength={32}
                  value={form.classify}
                  onChange={(event) => change("classify", event.target.value)}
                />
              </FormField>
            </div>
            <FormField label={t("标题", "Title")}>
              <TextField
                required
                maxLength={64}
                value={form.title}
                onChange={(event) => change("title", event.target.value)}
              />
            </FormField>
            <FormField label={t("图片地址", "Image URL")}>
              <TextField
                value={form.cover}
                onChange={(event) => change("cover", event.target.value)}
              />
            </FormField>
            <FormField label={t("目标地址", "Target URL")}>
              <TextField
                value={form.url}
                onChange={(event) => change("url", event.target.value)}
              />
            </FormField>
            <FormField label={t("简介", "Introduction")}>
              <TextField
                value={form.introduction}
                onChange={(event) => change("introduction", event.target.value)}
              />
            </FormField>
            <label>
              <input
                type="checkbox"
                checked={form.status}
                onChange={(event) => change("status", event.target.checked)}
              />
              {t(" 公开显示", " Show publicly")}
            </label>
            <div className="blog-actions">
              <Button type="submit" disabled={pendingIds.size > 0}>
                {saving
                  ? t("保存中…", "Saving…")
                  : editing
                    ? t("保存修改", "Save changes")
                    : t("新增资源", "Add resource")}
              </Button>
              {editing && (
                <Button onClick={() => setEditor(emptyEditor)}>
                  {t("取消编辑", "Cancel editing")}
                </Button>
              )}
            </div>
          </fieldset>
        </form>
        {data?.items.length ? (
          <Table aria-label={t("内容资源列表", "Content resource list")}>
            <thead>
              <tr>
                <th>{t("标题", "Title")}</th>
                <th>{t("类型", "Type")}</th>
                <th>{t("状态", "Status")}</th>
                <th>{t("操作", "Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td className="admin-wrapping-cell">{item.title || "—"}</td>
                  <td>{item.link_type || "—"}</td>
                  <td>
                    {item.status
                      ? t("公开", "Public")
                      : t("待审核/隐藏", "Pending review / hidden")}
                  </td>
                  <td>
                    <div className="blog-actions">
                      <Button disabled={pendingIds.has(item.id)} onClick={() => edit(item)}>
                        {t("编辑", "Edit")}
                      </Button>
                      {item.link_type === "friendUrl" && !item.status && (
                        <Button
                          aria-disabled={pendingIds.has(item.id)}
                          tabIndex={pendingIds.has(item.id) ? -1 : undefined}
                          onClick={(event) => void approve(item.id, event.currentTarget)}
                        >
                          {t("审核通过", "Approve")}
                        </Button>
                      )}
                      <Button
                        className="blog-danger"
                        aria-disabled={pendingIds.has(item.id)}
                        tabIndex={pendingIds.has(item.id) ? -1 : undefined}
                        onClick={(event) => void remove(item.id, event.currentTarget)}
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
              ? t("暂无内容资源", "No content resources yet")
              : t("本页暂无内容资源", "No resources on this page")}
          </EmptyState>
        ) : (
          !loadFailure && <LoadingState />
        )}
        <AdminPager pagination={pagination} onPage={setPage} />
      </fieldset>
    </section>
  );
}
