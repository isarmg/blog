import { isCategories, isCategory, isInteger, type Category } from "../../api/contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { useLayoutEffect, useRef, useState } from "react";
import { useTaxonomyNameValidation } from "../taxonomy-name";
import { useTaxonomyCollection } from "../taxonomy-collection";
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

const categoryCollection = {
  listPath: "/api/v1/categories",
  writePath: "/api/v1/content/categories",
  list: isCategories,
  item: isCategory,
  loadError: () => t("分类加载失败", "Unable to load categories"),
  saveError: (reason: unknown) => publicErrorMessage(reason, t("分类保存失败", "Unable to save category")),
  deleteError: (reason: unknown) =>
    typeof reason === "object" && reason !== null && "status" in reason && reason.status === 409
      ? t(
          "分类仍被文章使用，或删除后首页将没有启用的栏目。请先移走文章或启用其他首页栏目，再删除此分类。",
          "This category still contains articles, or deleting it would leave no enabled home sections. Move its articles or enable another home section before deleting it.",
        )
      : publicErrorMessage(reason, t("分类删除失败", "Unable to delete category")),
  savedMessage: () => t("分类已保存", "Category saved"),
  deletedMessage: () => t("分类已删除", "Category deleted"),
  confirmDelete: () => t("确定删除这个分类？", "Delete this category?"),
};

export function CategoriesPage() {
  const { rows: categories, loadFailure, writeFailure, busy, editing, saving, deleting, retry, select, save, remove } =
    useTaxonomyCollection(categoryCollection);
  const failure = writeFailure || loadFailure;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("0");
  const [priorityError, setPriorityError] = useState(false);
  const nameLabel = t("分类名称", "Category name");
  const nameValidation = useTaxonomyNameValidation(name, nameLabel, 64);
  const priorityField = useRef<HTMLInputElement>(null);
  const categoryForm = useRef<HTMLFormElement>(null);
  const deleteFocus = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const target = deleteFocus.current;
    deleteFocus.current = null;
    if (target?.isConnected && document.activeElement === document.body) target.focus();
  }, [categories]);

  function edit(item: Category) {
    if (!select(item.id)) return;
    setName(item.sort_name);
    setDescription(item.sort_description || "");
    setPriority(String(item.priority ?? 0));
    setPriorityError(false);
    nameValidation.reset();
  }

  function reset() {
    select(null);
    setName("");
    setDescription("");
    setPriority("0");
    setPriorityError(false);
    nameValidation.reset();
  }

  function saveCategory(event: React.FormEvent) {
    event.preventDefault();
    return save(() => {
      if (!nameValidation.validate()) return null;
      const order = Number(priority);
      if (!/^[+-]?\d+$/.test(priority) || !isInteger(order)) {
        setPriorityError(true);
        priorityField.current?.focus();
        return null;
      }
      return { name, description: description || null, priority: order };
    }, reset);
  }

  function removeCategory(id: number, opener: HTMLButtonElement) {
    return remove(id, reset, () => {
      if (document.activeElement === opener) {
        const row = opener.closest("tr");
        const neighbor = row?.nextElementSibling ?? row?.previousElementSibling;
        deleteFocus.current = neighbor?.querySelector("button")
          ?? categoryForm.current?.querySelector("input")
          ?? null;
      }
    });
  }

  return (
    <section className="blog-content-stack">
      <PageHeader>
        <div>
          <h1>{t("分类管理", "Categories")}</h1>
        </div>
      </PageHeader>
      {failure && (
        <ErrorState onRetry={retry}>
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
        <form ref={categoryForm} className="inline-form admin-padded-inline-form" onSubmit={(event) => void saveCategory(event)}>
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
        {categories?.length ? (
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
                        onClick={(event) => void removeCategory(item.id, event.currentTarget)}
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
