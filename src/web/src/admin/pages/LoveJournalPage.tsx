import { isDeleted, isAdminLoveJournalEntry, type AdminLoveJournalEntry } from "../../api/admin-contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useAdminApplication } from "../shell";
import {
  Button,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  TextField,
} from "../ui";
import { useRowMutation } from "../row-mutation";

const loveJournalPath = "/api/v1/content/family";
const emptyFamily = {
  man_cover: "",
  woman_cover: "",
  man_name: "",
  woman_name: "",
  timing: "",
  countdown_title: "",
  countdown_time: "",
  family_info: "",
  status: true,
};
function loveJournalForm(item?: AdminLoveJournalEntry) {
  if (!item) return { id: null, backgroundCover: null, clearBackground: false, form: emptyFamily };
  return {
    id: item.id,
    backgroundCover: item.bg_cover,
    clearBackground: false,
    form: {
      man_cover: item.man_cover || "",
      woman_cover: item.woman_cover || "",
      man_name: item.man_name || "",
      woman_name: item.woman_name || "",
      timing: item.timing || "",
      countdown_title: item.countdown_title || "",
      countdown_time: item.countdown_time || "",
      family_info: item.family_info || "",
      status: item.status === 1,
    },
  };
}
export function LoveJournalPage() {
  const { client, notify } = useAdminApplication();
  const { mutate } = useRowMutation(client);
  const [editor, setEditor] = useState<ReturnType<typeof loveJournalForm> | null>(null);
  const form = editor?.form;
  const editing = editor?.id;
  const [saving, setSaving] = useState(false),
    [failure, setFailure] = useState(""),
    [version, setVersion] = useState(0);
  const saveFeedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    setEditor(null);
    setFailure("");
    setSaving(false);
    void client
      .request(
        loveJournalPath,
        (value): value is AdminLoveJournalEntry[] =>
          Array.isArray(value) && value.length <= 1 && value.every(isAdminLoveJournalEntry),
        { signal: controller.signal },
      )
      .then((value) => {
        if (!controller.signal.aborted) setEditor(loveJournalForm(value[0]));
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setFailure(
            publicErrorMessage(
              reason,
              t("恋爱笔记加载失败", "Unable to load love journal"),
            ),
          );
      });
    return () => controller.abort();
  }, [client, version]);
  useLayoutEffect(() => {
    const area = saveFeedback.current;
    const focused = document.activeElement;
    if (
      failure &&
      focused?.matches("button[type=submit]:focus-visible") &&
      area?.contains(focused)
    ) {
      area.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [failure]);
  function change<K extends keyof typeof emptyFamily>(
    key: K,
    value: (typeof emptyFamily)[K],
  ) {
    setEditor((current) => current && {
      ...current,
      form: { ...current.form, [key]: value },
    });
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    const { form, backgroundCover, clearBackground } = editor;
    return write(async (signal) => {
      const payload = {
        ...form,
        bg_cover: clearBackground ? null : backgroundCover,
        man_cover: form.man_cover || null,
        woman_cover: form.woman_cover || null,
        countdown_title: form.countdown_title || null,
        countdown_time: form.countdown_time || null,
        family_info: form.family_info || null,
      };
      const home = await client.request(
        editing ? `${loveJournalPath}/${editing}` : loveJournalPath,
        isAdminLoveJournalEntry,
        { method: editing ? "PUT" : "POST", signal, body: JSON.stringify(payload) },
      );
      if (signal.aborted) return;
      setEditor(loveJournalForm(home));
      notify(t("家的资料已保存", "Home details saved"));
    }, t("保存失败", "Unable to save"));
  }
  function remove() {
    if (!editing) return;
    return write(async (signal) => {
      await client.request(`${loveJournalPath}/${editing}`, isDeleted, { method: "DELETE", signal });
      if (signal.aborted) return;
      setVersion((value) => value + 1);
      notify(t("家的资料已删除", "Home details deleted"));
    },
    t("删除失败", "Unable to delete"),
    () => window.confirm(t("确定删除家的资料？", "Delete your home details?")));
  }
  function write(action: (signal: AbortSignal) => Promise<void>, error: string, confirm?: () => boolean) {
    return mutate(null, async (signal) => {
      if (confirm && !confirm()) return;
      setSaving(true);
      setFailure("");
      try {
        await action(signal);
      } catch (reason) {
        if (!signal.aborted) setFailure(publicErrorMessage(reason, error));
      } finally {
        if (!signal.aborted) setSaving(false);
      }
    });
  }
  return (
    <section className="blog-content-stack">
      <PageHeader>
        <div>
          <h1>{t("恋爱笔记", "Love journal")}</h1>
          <p>
            {t(
              "这里仅由管理员创建并维护一份家的资料。",
              "The administrator creates and maintains one home here.",
            )}
          </p>
        </div>
      </PageHeader>
      {!form && failure && (
        <ErrorState
          onRetry={() => setVersion((value) => value + 1)}
        >
          {failure}
        </ErrorState>
      )}
      {!form && !failure && (
        <LoadingState>
          {t("正在加载家的资料…", "Loading home details…")}
        </LoadingState>
      )}
      {form && (
        <form className="editor-form relationship-form" onSubmit={(event) => void save(event)}>
          <fieldset className="admin-form-fieldset" disabled={saving}>
            <h2>
              {editing
                ? t("编辑家的资料", "Edit home details")
                : t("创建我的家", "Create my home")}
            </h2>
            <div className="form-grid">
              <FormField label={t("男生昵称", "His name")}>
                <TextField
                  required
                  maxLength={32}
                  value={form.man_name}
                  onChange={(event) => change("man_name", event.target.value)}
                />
              </FormField>
              <FormField label={t("女生昵称", "Her name")}>
                <TextField
                  required
                  maxLength={32}
                  value={form.woman_name}
                  onChange={(event) => change("woman_name", event.target.value)}
                />
              </FormField>
            </div>
            <div className="form-grid">
              <FormField label={t("起始时间", "Start date")}>
                <TextField
                  maxLength={32}
                  value={form.timing}
                  onChange={(event) => change("timing", event.target.value)}
                />
              </FormField>
              <FormField label={t("倒计时标题", "Countdown title")}>
                <TextField
                  maxLength={32}
                  value={form.countdown_title}
                  onChange={(event) =>
                    change("countdown_title", event.target.value)
                  }
                />
              </FormField>
            </div>
            <FormField label={t("倒计时时间", "Countdown date")}>
              <TextField
                maxLength={32}
                value={form.countdown_time}
                onChange={(event) =>
                  change("countdown_time", event.target.value)
                }
              />
            </FormField>
            {editor.backgroundCover && (
              <div className="blog-actions">
                <Button aria-pressed={editor.clearBackground} onClick={() => setEditor(current => current && ({
                  ...current,
                  clearBackground: !current.clearBackground,
                }))}>
                  {t("保存时清除旧版背景图", "Clear old background image on save")}
                </Button>
              </div>
            )}
            <div className="form-grid">
              <FormField label={t("男生头像", "His avatar")}>
                <TextField
                  value={form.man_cover}
                  onChange={(event) => change("man_cover", event.target.value)}
                />
              </FormField>
              <FormField label={t("女生头像", "Her avatar")}>
                <TextField
                  value={form.woman_cover}
                  onChange={(event) =>
                    change("woman_cover", event.target.value)
                  }
                />
              </FormField>
            </div>
            <FormField label={t("简介", "Introduction")}>
              <textarea
                className="blog-input"
                aria-label={t("简介", "Introduction")}
                maxLength={1024}
                value={form.family_info}
                onChange={(event) => change("family_info", event.target.value)}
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
          </fieldset>
          <div ref={saveFeedback} className="relationship-save-feedback">
            {failure && <ErrorState>{failure}</ErrorState>}
            <div className="blog-actions">
              <Button type="submit" aria-disabled={saving} tabIndex={saving ? -1 : undefined}>
                {saving ? t("保存中…", "Saving…") : t("保存", "Save")}
              </Button>
              {editing && (
                <Button className="blog-danger" disabled={saving} onClick={() => void remove()}>
                  {t("删除家的资料", "Delete home details")}
                </Button>
              )}
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
