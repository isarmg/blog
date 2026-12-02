import {
  isEditorLabels,
  isEditorLabel,
  type EditorLabel,
} from "../../api/contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";
import { useTaxonomyCollection } from "../taxonomy-collection";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Select,
  Table,
  TextField,
} from "../ui";
import { categoryOptions, usePublicCategories } from "../category-options";
import { useTaxonomyNameValidation } from "../taxonomy-name";

const labelsPath = "/api/v1/content/labels";
const labelCollection = {
  listPath: labelsPath,
  writePath: labelsPath,
  list: isEditorLabels,
  item: isEditorLabel,
  loadError: () => t("标签加载失败", "Unable to load tags"),
  saveError: (reason: unknown, id: number | null) =>
    id !== null && typeof reason === "object" && reason !== null && "status" in reason && reason.status === 409
      ? t(
          "标签仍被文章使用，不能更改分类。请先修改文章的分类和标签。",
          "This tag is still used by articles. Update their categories and tags before moving this tag.",
        )
      : publicErrorMessage(reason, t("标签保存失败", "Unable to save tag")),
  deleteError: (reason: unknown) => publicErrorMessage(reason, t("标签删除失败", "Unable to delete tag")),
  savedMessage: () => t("标签已保存", "Tag saved"),
  deletedMessage: () => t("标签已删除", "Tag deleted"),
  confirmDelete: () => t("确定删除这个标签？", "Delete this tag?"),
};

export function LabelsPage() {
  const { rows: labels, loadFailure, writeFailure, editing, saving, deleting, retry, select, save, remove } =
    useTaxonomyCollection(labelCollection);
  const [name, setName] = useState("");
  const tagNameLabel = t("标签名称", "Tag name");
  const { error: nameError, validate: validateName, reset: resetName, props: nameField } =
    useTaxonomyNameValidation(name, tagNameLabel, 32);
  const [description, setDescription] = useState("");
  const [sortId, setSortId] = useState(0);
  const editOpener = useRef<HTMLButtonElement>(null);
  const { categories, categoryFailure, retryCategories } = usePublicCategories();
  const categoryNames = useMemo(() => {
    const names = new Map<number, string>();
    for (const category of categories ?? []) {
      if (!names.has(category.id)) names.set(category.id, category.sort_name);
    }
    return names;
  }, [categories]);
  const canSave = categoryNames.has(sortId);
  const edit = useCallback((item: EditorLabel, opener: HTMLButtonElement) => {
    if (!select(item.id)) return;
    editOpener.current = opener;
    setSortId(item.sort_id);
    setName(item.label_name);
    setDescription(item.label_description || "");
    resetName();
  }, [resetName, select]);

  const reset = useCallback(() => {
    editOpener.current = null;
    select(null);
    setSortId(0);
    setName("");
    setDescription("");
    resetName();
  }, [resetName, select]);

  function cancelEditing() {
    editOpener.current?.focus();
    reset();
  }

  function saveLabel(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    return save(() => validateName() ? { sort_id: sortId, name, description: description || null } : null, reset);
  }

  const rows = useMemo(() => labels?.map((item) => (
    <tr key={item.id}>
      <td>{item.id}</td>
      <td><span className="admin-taxonomy-name">{item.label_name}</span></td>
      <td className="admin-wrapping-cell">{item.label_description || "—"}</td>
      <td>
        <span className="admin-taxonomy-name">
          {categoryNames.get(item.sort_id) || item.sort_id}
        </span>
      </td>
      <td>
        <div className="blog-actions">
          <Button onClick={(event) => edit(item, event.currentTarget)}>
            {t("编辑", "Edit")}
          </Button>
          <Button
            className="blog-danger"
            disabled={deleting !== null}
            onClick={() => void remove(item.id, reset)}
          >
            {t("删除", "Delete")}
          </Button>
        </div>
      </td>
    </tr>
  )), [labels, categoryNames, deleting, edit, remove, reset]);
  const tagDescriptionLabel = t("标签描述", "Tag description");

  return (
    <section className="blog-content-stack">
      <PageHeader>
        <div>
          <h1>{t("标签管理", "Tags")}</h1>
        </div>
      </PageHeader>
      {(writeFailure || loadFailure) && (
        <ErrorState onRetry={retry}>
          {writeFailure || loadFailure}
        </ErrorState>
      )}
      {categoryFailure && <ErrorState onRetry={retryCategories}>{categoryFailure}</ErrorState>}
      {nameError && <div id="taxonomy-name-error"><ErrorState>{nameError}</ErrorState></div>}
      {!categories && !categoryFailure && (
        <LoadingState>{t("正在加载分类…", "Loading categories…")}</LoadingState>
      )}
      {categories?.length === 0 && (
        <p>
          {t(
            "请先创建分类，再添加标签。",
            "Create a category before adding tags.",
          )}{" "}
          <a href="#categories">{t("分类管理", "Categories")}</a>
        </p>
      )}
      <fieldset className="admin-form-fieldset" disabled={saving}>
        <form
          className="admin-padded-inline-form admin-tags-form"
          onFocus={({ currentTarget, target }) => {
            if (currentTarget.scrollWidth > currentTarget.clientWidth) {
              target.scrollIntoView({ block: "nearest", inline: "nearest" });
            }
          }}
          onSubmit={(event) => void saveLabel(event)}
        >
          <Select
            aria-label={t("分类", "Category")}
            required
            disabled={!categories}
            value={sortId || ""}
            onChange={(event) => setSortId(Number(event.target.value))}
          >
            {categoryOptions(categories)}
          </Select>
          <TextField
            aria-label={tagNameLabel}
            placeholder={tagNameLabel}
            value={name}
            required
            {...nameField}
            onChange={(event) => setName(event.target.value)}
          />
          <TextField
            aria-label={tagDescriptionLabel}
            placeholder={tagDescriptionLabel}
            value={description}
            maxLength={200}
            onChange={(event) => setDescription(event.target.value)}
          />
          <Button
            type="submit"
            disabled={
              saving || !canSave || (deleting !== null && deleting === editing)
            }
          >
            {saving
              ? t("保存中…", "Saving…")
              : editing
                ? t("保存修改", "Save changes")
                : t("新增标签", "Add tag")}
          </Button>
          {editing && (
            <Button type="button" onClick={cancelEditing}>
              {t("取消编辑", "Cancel editing")}
            </Button>
          )}
        </form>
        {rows?.length ? (
          <Table aria-label={t("标签列表", "Tag list")}>
            <thead>
              <tr>
                <th>ID</th>
                <th>{t("标签", "Tags")}</th>
                <th>{t("描述", "Description")}</th>
                <th>{t("分类", "Category")}</th>
                <th>{t("操作", "Actions")}</th>
              </tr>
            </thead>
            <tbody>{rows}</tbody>
          </Table>
        ) : labels ? (
          <EmptyState>{t("暂无标签", "No tags yet")}</EmptyState>
        ) : (
          !loadFailure && <LoadingState>{t("正在加载标签…", "Loading tags…")}</LoadingState>
        )}
      </fieldset>
    </section>
  );
}
