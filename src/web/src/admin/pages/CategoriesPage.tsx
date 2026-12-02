import { isDeleted } from "../../api/admin-contracts";
import { isCategories, isCategory, isInteger, type Category } from "../../api/contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTaxonomyNameValidation } from "../taxonomy-name";
import { useAdminApplication } from "../shell";
import {
  Button,
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  Table,
  TextField,
} from "../ui";

export function CategoriesPage() {
  const { client, notify } = useAdminApplication();
  const [categories, setCategories] = useState<Category[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("0");
  const [priorityError, setPriorityError] = useState(false);
  const nameLabel = t("分类名称", "Category name");
  const nameValidation = useTaxonomyNameValidation(name, nameLabel, 64);
  const priorityField = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [failure, setFailure] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const categoryForm = useRef<HTMLFormElement>(null);
  const deleteFocus = useRef<HTMLElement | null>(null);
  const savePending = useRef<AbortController | null>(null);
  const deletePending = useRef<{
      id: number;
      controller: AbortController;
    } | null>(null),
    editingId = useRef<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  useLayoutEffect(() => {
    const target = deleteFocus.current;
    deleteFocus.current = null;
    if (target?.isConnected && document.activeElement === document.body) target.focus();
  }, [categories]);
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
    setPriority(String(item.priority ?? 0));
    setPriorityError(false);
    nameValidation.reset();
  }
  function reset() {
    editingId.current = null;
    setEditing(null);
    setName("");
    setDescription("");
    setPriority("0");
    setPriorityError(false);
    nameValidation.reset();
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (
      (deletePending.current && deletePending.current.id === editing) ||
      savePending.current
    )
      return;
    setFailure("");
    if (!nameValidation.validate()) return;
    const order = Number(priority);
    if (!/^[+-]?\d+$/.test(priority) || !isInteger(order)) {
      setPriorityError(true);
      priorityField.current?.focus();
      return;
    }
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
            priority: order,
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
  async function remove(id: number, opener: HTMLButtonElement) {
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
      await client.request(`/api/v1/content/categories/${id}`, isDeleted, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (document.activeElement === opener) {
        const row = opener.closest("tr");
        const neighbor = row?.nextElementSibling ?? row?.previousElementSibling;
        deleteFocus.current = neighbor?.querySelector("button")
          ?? categoryForm.current?.querySelector("input")
          ?? null;
      }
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
    <section className="blog-content-stack">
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
      {nameValidation.error && (
        <div id="taxonomy-name-error"><ErrorState>{nameValidation.error}</ErrorState></div>
      )}
      {priorityError && (
        <div id="category-priority-error">
          <ErrorState>{t("优先级须为可精确表示的整数。", "Priority must be a whole number in the safe integer range.")}</ErrorState>
        </div>
      )}
      <fieldset className="admin-form-fieldset" disabled={saving}>
        <form ref={categoryForm} className="inline-form admin-padded-inline-form" onSubmit={(event) => void save(event)}>
          <FormField label={nameLabel}>
            <TextField
              required
              {...nameValidation.props}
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
              ref={priorityField}
              aria-invalid={priorityError || undefined}
              aria-describedby={priorityError ? "category-priority-error" : undefined}
              value={priority}
              onChange={(event) => {
                setPriority(event.target.value);
                setPriorityError(false);
              }}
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
          <Table className="category-management-table" aria-label={t("分类列表", "Category list")}>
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
                  <td><span className="admin-taxonomy-name">{item.sort_name}</span></td>
                  <td className="admin-wrapping-cell">{item.sort_description || "—"}</td>
                  <td>{item.priority ?? 0}</td>
                  <td>
                    <div className="blog-actions">
                      <Button onClick={() => edit(item)}>
                        {t("编辑", "Edit")}
                      </Button>
                      <Button
                        className="blog-danger"
                        aria-disabled={deleting !== null}
                        tabIndex={deleting !== null ? -1 : undefined}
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
