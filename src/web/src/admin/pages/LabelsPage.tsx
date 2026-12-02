import { isDeleted } from "../../api/admin-contracts";
import {
  isEditorLabels,
  isEditorLabel,
  type EditorLabel,
} from "../../api/contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useAdminApplication } from "../shell";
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

export function LabelsPage() {
  const { client, notify } = useAdminApplication();
  const [labels, setLabels] = useState<EditorLabel[] | null>(null);
  const [name, setName] = useState("");
  const tagNameLabel = t("标签名称", "Tag name");
  const { error: nameError, validate: validateName, reset: resetName, props: nameField } =
    useTaxonomyNameValidation(name, tagNameLabel, 32);
  const [description, setDescription] = useState("");
  const [sortId, setSortId] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [failure, setFailure] = useState("");
  const [loadFailure, setLoadFailure] = useState("");
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const editOpener = useRef<HTMLButtonElement>(null);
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
  const { categories, categoryFailure, retryCategories } = usePublicCategories();
  const categoryNames = useMemo(() => {
    const names = new Map<number, string>();
    for (const category of categories ?? []) {
      if (!names.has(category.id)) names.set(category.id, category.sort_name);
    }
    return names;
  }, [categories]);
  const canSave = categoryNames.has(sortId);
  useEffect(() => {
    const controller = new AbortController();
    setLoadFailure("");
    void client
      .request(labelsPath, isEditorLabels, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setLabels(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLoadFailure(t("标签加载失败", "Unable to load tags"));
      });
    return () => controller.abort();
  }, [client, version]);
  const edit = useCallback((item: EditorLabel, opener: HTMLButtonElement) => {
    if (savePending.current) return;
    editOpener.current = opener;
    editingId.current = item.id;
    setEditing(item.id);
    setSortId(item.sort_id);
    setName(item.label_name);
    setDescription(item.label_description || "");
    resetName();
  }, [resetName]);
  const reset = useCallback(() => {
    editOpener.current = null;
    editingId.current = null;
    setEditing(null);
    setSortId(0);
    setName("");
    setDescription("");
    resetName();
  }, [resetName]);
  function cancelEditing() {
    editOpener.current?.focus();
    reset();
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (
      (deletePending.current && deletePending.current.id === editing) ||
      savePending.current ||
      !canSave
    )
      return;
    setFailure("");
    if (!validateName()) return;
    const controller = new AbortController();
    savePending.current = controller;
    setSaving(true);
    try {
      await client.request(
        editing ? `${labelsPath}/${editing}` : labelsPath,
        isEditorLabel,
        {
          method: editing ? "PUT" : "POST",
          signal: controller.signal,
          body: JSON.stringify({
            sort_id: sortId,
            name,
            description: description || null,
          }),
        },
      );
      if (controller.signal.aborted) return;
      reset();
      setVersion((v) => v + 1);
      notify(t("标签已保存", "Tag saved"));
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(
          editing &&
            typeof reason === "object" &&
            reason !== null &&
            "status" in reason &&
            reason.status === 409
            ? t(
                "标签仍被文章使用，不能更改分类。请先修改文章的分类和标签。",
                "This tag is still used by articles. Update their categories and tags before moving this tag.",
              )
            : publicErrorMessage(
                reason,
                t("标签保存失败", "Unable to save tag"),
              ),
        );
    } finally {
      if (savePending.current === controller) {
        savePending.current = null;
        setSaving(false);
      }
    }
  }
  const remove = useCallback(async (id: number) => {
    if (
      savePending.current ||
      deletePending.current ||
      !window.confirm(t("确定删除这个标签？", "Delete this tag?"))
    )
      return;
    const controller = new AbortController();
    deletePending.current = { id, controller };
    setDeleting(id);
    setFailure("");
    try {
      await client.request(`${labelsPath}/${id}`, isDeleted, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setLabels((current) => current?.filter((item) => item.id !== id) ?? null);
      if (editingId.current === id) reset();
      setVersion((v) => v + 1);
      notify(t("标签已删除", "Tag deleted"));
    } catch (reason) {
      if (!controller.signal.aborted) {
        setFailure(
          publicErrorMessage(reason, t("标签删除失败", "Unable to delete tag")),
        );
      }
    } finally {
      if (deletePending.current?.controller === controller) {
        deletePending.current = null;
        setDeleting(null);
      }
    }
  }, [client, notify, reset]);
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
            onClick={() => void remove(item.id)}
          >
            {t("删除", "Delete")}
          </Button>
        </div>
      </td>
    </tr>
  )), [labels, categoryNames, deleting, edit, remove]);
  const tagDescriptionLabel = t("标签描述", "Tag description");

  return (
    <section className="blog-content-stack">
      <PageHeader>
        <div>
          <h1>{t("标签管理", "Tags")}</h1>
        </div>
      </PageHeader>
      {(failure || loadFailure) && (
        <ErrorState onRetry={() => {
          setFailure("");
          setVersion((value) => value + 1);
        }}>
          {failure || loadFailure}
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
          onSubmit={(event) => void save(event)}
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
