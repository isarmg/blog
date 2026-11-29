import {
  isCategories,
  isHomeSections,
  type HomeSection,
  type Category,
} from "../../api/contracts";
import { DisplayError, publicErrorMessage, request } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import {
  Button,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  Select,
  Table,
  TextField,
} from "@xcss/web/admin-ui";
import { categoryOptions } from "../category-options";

type Kind = HomeSection["kind"];

export function HomeSectionsPage() {
  const { client, notify } = useAdminApplication();
  const [rows, setRows] = useState<HomeSection[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [failure, setFailure] = useState("");
  const [readFailure, setReadFailure] = useState(""),
    [categoryFailure, setCategoryFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const savePending = useRef<AbortController | null>(null);
  const saveButtonId = useId();
  const movedButton = useRef<HTMLButtonElement | null>(null);
  const [version, setVersion] = useState(0),
    [categoryVersion, setCategoryVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setReadFailure("");
    void client
      .request("/api/v1/content/home-sections", isHomeSections, {
        signal: controller.signal,
      })
      .then((value) => {
        if (!controller.signal.aborted) setRows((current) => current ?? value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setReadFailure(t("首页栏目加载失败", "Unable to load home sections"));
      });
    return () => controller.abort();
  }, [client, version]);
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
  }, [categoryVersion]);
  useEffect(
    () => () => {
      savePending.current?.abort();
      savePending.current = null;
    },
    [],
  );
  useLayoutEffect(() => {
    const button = movedButton.current;
    movedButton.current = null;
    if (button?.matches(":focus-visible")) {
      button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [rows]);
  function change(index: number, patch: Partial<HomeSection>) {
    setRows(
      (current) =>
        current?.map((item, i) =>
          i === index ? { ...item, ...patch } : item,
        ) || null,
    );
  }
  function move(index: number, delta: number, button: HTMLButtonElement) {
    if (button.getAttribute("aria-disabled") === "true") return;
    movedButton.current = button.matches(":focus-visible") ? button : null;
    setRows((current) => {
      if (!current || index + delta < 0 || index + delta >= current.length)
        return current;
      const next = [...current];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }
  async function save() {
    if (!rows || savePending.current) return;
    const controller = new AbortController();
    savePending.current = controller;
    setFailure("");
    setSaving(true);
    try {
      const payload = rows.map((item, index) => ({
        title: item.title.trim(),
        kind: item.kind,
        sort_id: item.kind === "category" ? item.sort_id : null,
        priority: index * 10,
        enabled: item.enabled,
      }));
      if (
        payload.some(
          (item) => !item.title || (item.kind === "category" && !item.sort_id),
        )
      )
        throw new DisplayError(
          t(
            "请填写栏目标题并选择分类",
            "Enter a section title and select a category",
          ),
        );
      const updated = await client.request(
        "/api/v1/content/home-sections",
        isHomeSections,
        {
          method: "PUT",
          signal: controller.signal,
          body: JSON.stringify(payload),
        },
      );
      if (controller.signal.aborted) return;
      setRows(updated);
      notify(t("首页栏目已保存", "Home sections saved"));
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(publicErrorMessage(reason, t("保存失败", "Unable to save")));
    } finally {
      if (savePending.current === controller) {
        savePending.current = null;
        setSaving(false);
      }
    }
  }
  return (
    <section className="xcss-content-stack xocs-home-sections">
      <PageHeader>
        <div>
          <h1>{t("首页栏目", "Home sections")}</h1>
          <p>
            {t(
              "设置栏目、顺序和展示内容。推荐栏目使用文章的“推荐”状态。",
              "Set sections, their order, and content. Recommended sections use articles marked as recommended.",
            )}
          </p>
        </div>
        <Button
          id={saveButtonId}
          disabled={!rows}
          aria-disabled={saving}
          tabIndex={saving ? -1 : undefined}
          onClick={() => void save()}
        >
          {saving ? t("保存中…", "Saving…") : t("保存栏目", "Save sections")}
        </Button>
      </PageHeader>
      {readFailure && (
        <ErrorState onRetry={() => setVersion((value) => value + 1)}>
          {readFailure}
        </ErrorState>
      )}
      {categoryFailure && (
        <ErrorState onRetry={() => setCategoryVersion((value) => value + 1)}>
          {categoryFailure}
        </ErrorState>
      )}
      {failure && (
        <div
          style={{ display: "contents" }}
          onClickCapture={(event) => {
            if (event.detail === 0 && event.currentTarget.contains(document.activeElement)) {
              document.getElementById(saveButtonId)?.focus();
            }
          }}
        >
          <ErrorState onRetry={() => void save()}>{failure}</ErrorState>
        </div>
      )}
      {rows ? (
        <fieldset className="xocs-fieldset" disabled={saving}>
          <div className="xcss-actions">
            <Button
              disabled={rows.length >= 12}
              onClick={() =>
                setRows((current) => [
                  ...(current || []),
                  {
                    id: -Date.now(),
                    title: t("新栏目", "New section"),
                    kind: "category",
                    sort_id: categories[0]?.id || null,
                    priority: current?.length || 0,
                    enabled: true,
                  },
                ])
              }
            >
              {t("新增分类栏目", "Add category section")}
            </Button>
          </div>
          <Table aria-label={t("首页栏目列表", "Home section list")}>
            <thead>
              <tr>
                <th>{t("顺序", "Order")}</th>
                <th>{t("标题", "Title")}</th>
                <th>{t("内容来源", "Content source")}</th>
                <th>{t("分类", "Category")}</th>
                <th>{t("显示", "Show")}</th>
                <th>{t("操作", "Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item, index) => (
                <tr key={item.id}>
                  <td>{index + 1}</td>
                  <td>
                    <FormField
                      label={t("栏目 {0} 标题", "Section {0} title", [
                        index + 1,
                      ])}
                    >
                      <TextField
                        maxLength={32}
                        value={item.title}
                        onChange={(event) =>
                          change(index, { title: event.target.value })
                        }
                      />
                    </FormField>
                  </td>
                  <td>
                    <Select
                      aria-label={t(
                        "栏目 {0} 内容来源",
                        "Section {0} content source",
                        [index + 1],
                      )}
                      value={item.kind}
                      onChange={(event) => {
                        const kind = event.target.value as Kind;
                        change(index, {
                          kind,
                          sort_id:
                            kind === "category"
                              ? categories[0]?.id || null
                              : null,
                        });
                      }}
                    >
                      <option value="latest">
                        {t("最新文章", "Latest articles")}
                      </option>
                      <option value="recommended">
                        {t("推荐文章", "Recommended articles")}
                      </option>
                      <option value="category">
                        {t("指定分类", "Selected category")}
                      </option>
                    </Select>
                  </td>
                  <td>
                    {item.kind === "category" ? (
                      <Select
                        aria-label={t("栏目 {0} 分类", "Section {0} category", [
                          index + 1,
                        ])}
                        value={item.sort_id || 0}
                        onChange={(event) =>
                          change(index, { sort_id: Number(event.target.value) })
                        }
                      >
                        {categoryOptions(categories)}
                      </Select>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <label>
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(event) =>
                          change(index, { enabled: event.target.checked })
                        }
                      />
                      {t(" 启用", " Enable")}
                    </label>
                  </td>
                  <td>
                    <div className="xcss-actions">
                      <Button
                        aria-label={t("上移栏目 {0}", "Move section {0} up", [
                          index + 1,
                        ])}
                        aria-disabled={index === 0}
                        tabIndex={index === 0 ? -1 : undefined}
                        onClick={(event) => move(index, -1, event.currentTarget)}
                      >
                        ↑
                      </Button>
                      <Button
                        aria-label={t("下移栏目 {0}", "Move section {0} down", [
                          index + 1,
                        ])}
                        aria-disabled={index === rows.length - 1}
                        tabIndex={index === rows.length - 1 ? -1 : undefined}
                        onClick={(event) => move(index, 1, event.currentTarget)}
                      >
                        ↓
                      </Button>
                      <Button
                        className="xcss-danger"
                        onClick={() =>
                          setRows(
                            (current) =>
                              current?.filter((_, i) => i !== index) || null,
                          )
                        }
                      >
                        {t("删除", "Delete")}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </fieldset>
      ) : (
        !readFailure && <LoadingState />
      )}
    </section>
  );
}
