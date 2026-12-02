import { isHomeSections, type HomeSection } from "../../api/contracts";
import { DisplayError, publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useAdminApplication } from "../shell";
import {
  Button,
  ErrorState,
  LoadingState,
  PageHeader,
  Select,
  Table,
  TextField,
} from "../ui";
import { categoryOptions, usePublicCategories } from "../category-options";
import { exceedsCharacterLimit, normalizeText } from "../../shared/text-input";

type Kind = HomeSection["kind"];

export function HomeSectionsPage() {
  const { client, notify } = useAdminApplication();
  const [rows, setRows] = useState<HomeSection[] | null>(null);
  const [failure, setFailure] = useState("");
  const [readFailure, setReadFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const savePending = useRef<AbortController | null>(null);
  const saveButtonId = useId();
  const movedButton = useRef<HTMLButtonElement | null>(null);
  const nextDraftId = useRef(-1);
  const [version, setVersion] = useState(0);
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
  const { categories, categoryFailure, retryCategories } = usePublicCategories();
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
  function addSection() {
    const draft: HomeSection = {
      id: nextDraftId.current--,
      title: t("新栏目", "New section"),
      kind: "category",
      sort_id: categories?.[0]?.id ?? null,
      priority: 0,
      enabled: true,
    };
    setRows((current) => current && current.length < 12 ? [...current, draft] : current);
  }
  async function save() {
    if (!rows || savePending.current) return;
    if (!rows.some((item) => item.enabled)) {
      setFailure(t("请至少保留一个启用的栏目。", "Keep at least one home section enabled."));
      return;
    }
    const controller = new AbortController();
    savePending.current = controller;
    setFailure("");
    setSaving(true);
    try {
      const payload = rows.map((item, index) => ({
        title: normalizeText(item.title),
        kind: item.kind,
        sort_id: item.kind === "category" ? item.sort_id : null,
        priority: index * 10,
        enabled: item.enabled,
      }));
      if (
        payload.some(
          (item) => !item.title || exceedsCharacterLimit(item.title, 32) ||
            (item.kind === "category" && !item.sort_id),
        )
      )
        throw new DisplayError(
          t(
            "栏目标题须为 1–32 个字符，指定分类的栏目须选择分类。",
            "Use 1–32 characters in each section title and choose a category for each category section.",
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
    <section className="blog-content-stack home-sections-editor">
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
      </PageHeader>
      <Button
        id={saveButtonId}
        disabled={!rows}
        aria-disabled={saving}
        tabIndex={saving ? -1 : undefined}
        onClick={() => void save()}
      >
        {saving ? t("保存中…", "Saving…") : t("保存栏目", "Save sections")}
      </Button>
      {readFailure && (
        <ErrorState onRetry={() => setVersion((value) => value + 1)}>
          {readFailure}
        </ErrorState>
      )}
      {categoryFailure && (
        <ErrorState onRetry={retryCategories}>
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
        <fieldset className="admin-form-fieldset" disabled={saving}>
          <div className="blog-actions">
            <Button
              disabled={rows.length >= 12}
              onClick={addSection}
            >
              {t("新增分类栏目", "Add category section")}
            </Button>
          </div>
          <Table aria-label={t("首页栏目列表", "Home section list")}>
            <thead>
              <tr>
                <th className="home-section-compact-cell">{t("顺序", "Order")}</th>
                <th>{t("标题", "Title")}</th>
                <th>{t("内容来源", "Content source")}</th>
                <th>{t("分类", "Category")}</th>
                <th className="home-section-compact-cell">{t("显示", "Show")}</th>
                <th>{t("操作", "Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item, index) => (
                <tr key={item.id}>
                  <td className="home-section-compact-cell">{index + 1}</td>
                  <td>
                    <TextField
                      aria-label={t("栏目 {0} 标题", "Section {0} title", [index + 1])}
                      value={item.title}
                      onChange={(event) => change(index, { title: event.target.value })}
                    />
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
                              ? categories?.[0]?.id ?? null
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
                        value={item.sort_id ?? ""}
                        onChange={(event) =>
                          change(index, { sort_id: event.target.value ? Number(event.target.value) : null })
                        }
                      >
                        {categoryOptions(categories)}
                      </Select>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="home-section-compact-cell">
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
                    <div className="blog-actions">
                      <Button
                        className="home-section-move"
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
                        className="home-section-move"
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
                        className="blog-danger"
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
