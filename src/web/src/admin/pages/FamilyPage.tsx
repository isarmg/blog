import { isDeleted, isAdminFamily, type AdminFamily } from "../../api/admin-contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import {
  Button,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  TextField,
} from "@xcss/web/admin-ui";

const emptyFamily = {
  bg_cover: "",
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
function familyForm(item: AdminFamily) {
  return {
    bg_cover: item.bg_cover || "",
    man_cover: item.man_cover || "",
    woman_cover: item.woman_cover || "",
    man_name: item.man_name || "",
    woman_name: item.woman_name || "",
    timing: item.timing || "",
    countdown_title: item.countdown_title || "",
    countdown_time: item.countdown_time || "",
    family_info: item.family_info || "",
    status: item.status === 1,
  };
}
export function FamilyPage() {
  const { client, notify } = useAdminApplication();
  const [form, setForm] = useState(emptyFamily),
    [editing, setEditing] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false),
    [saving, setSaving] = useState(false),
    [failure, setFailure] = useState(""),
    [version, setVersion] = useState(0);
  const saveFeedback = useRef<HTMLDivElement>(null);
  const savePending = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoaded(false);
    setFailure("");
    void client
      .request(
        "/api/v1/content/family",
        (value): value is AdminFamily[] =>
          Array.isArray(value) && value.length <= 1 && value.every(isAdminFamily),
        { signal: controller.signal },
      )
      .then((value) => {
        if (!controller.signal.aborted) {
          const home = value[0];
          setEditing(home?.id ?? null);
          setForm(home ? familyForm(home) : emptyFamily);
          setLoaded(true);
        }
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
    setForm((current) => ({ ...current, [key]: value }));
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!loaded || savePending.current) return;
    savePending.current = true;
    setSaving(true);
    setFailure("");
    try {
      const payload = {
        ...form,
        bg_cover: form.bg_cover || null,
        man_cover: form.man_cover || null,
        woman_cover: form.woman_cover || null,
        countdown_title: form.countdown_title || null,
        countdown_time: form.countdown_time || null,
        family_info: form.family_info || null,
      };
      const home = await client.request(
        editing
          ? `/api/v1/content/family/${editing}`
          : "/api/v1/content/family",
        isAdminFamily,
        { method: editing ? "PUT" : "POST", body: JSON.stringify(payload) },
      );
      setEditing(home.id);
      setForm(familyForm(home));
      notify(t("家的资料已保存", "Home details saved"));
    } catch (reason) {
      setFailure(publicErrorMessage(reason, t("保存失败", "Unable to save")));
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }
  async function remove() {
    if (
      !editing ||
      savePending.current ||
      !window.confirm(t("确定删除家的资料？", "Delete your home details?"))
    )
      return;
    savePending.current = true;
    setSaving(true);
    setFailure("");
    try {
      await client.request(`/api/v1/content/family/${editing}`, isDeleted, {
        method: "DELETE",
      });
      setVersion((value) => value + 1);
      notify(t("家的资料已删除", "Home details deleted"));
    } catch (reason) {
      setFailure(publicErrorMessage(reason, t("删除失败", "Unable to delete")));
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }
  return (
    <section className="xcss-content-stack">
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
      {!loaded && failure && (
        <ErrorState
          onRetry={() => setVersion((value) => value + 1)}
        >
          {failure}
        </ErrorState>
      )}
      {!loaded && !failure && (
        <LoadingState>
          {t("正在加载家的资料…", "Loading home details…")}
        </LoadingState>
      )}
      {loaded && (
        <form className="editor-form xocs-family-form" onSubmit={(event) => void save(event)}>
          <fieldset className="xocs-fieldset" disabled={saving}>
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
            <FormField label={t("背景图片", "Background image")}>
              <TextField
                value={form.bg_cover}
                onChange={(event) => change("bg_cover", event.target.value)}
              />
            </FormField>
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
                className="xcss-input"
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
          <div ref={saveFeedback} className="xocs-family-feedback">
            {failure && <ErrorState>{failure}</ErrorState>}
            <div className="xcss-actions">
              <Button type="submit" aria-disabled={saving} tabIndex={saving ? -1 : undefined}>
                {saving ? t("保存中…", "Saving…") : t("保存", "Save")}
              </Button>
              {editing && (
                <Button className="xcss-danger" disabled={saving} onClick={() => void remove()}>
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
