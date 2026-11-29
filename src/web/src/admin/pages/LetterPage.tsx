import { isAdminLetter, type AdminLetter } from "../../api/admin-contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import {
  Button,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  TextField,
} from "@xcss/web/admin-ui";

const emptyLetter: AdminLetter = {
  recipient: "",
  sender: "",
  content: "",
  is_public: false,
};
export function LetterPage() {
  const { client, notify } = useAdminApplication();
  const [form, setForm] = useState<AdminLetter>(emptyLetter),
    [original, setOriginal] = useState<AdminLetter | null>(null);
  const [failure, setFailure] = useState(""),
    [version, setVersion] = useState(0),
    [saving, setSaving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setOriginal(null);
    setFailure("");
    void client
      .request("/api/v1/content/letter", isAdminLetter, {
        signal: controller.signal,
      })
      .then((value) => {
        if (!controller.signal.aborted) {
          setForm(value);
          setOriginal(value);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setFailure(
            publicErrorMessage(
              reason,
              t("信笺加载失败", "Unable to load letter settings"),
            ),
          );
      });
    return () => {
      controller.abort();
      pending.current?.abort();
      pending.current = null;
    };
  }, [client, version]);
  const dirty =
    original &&
    Object.keys(emptyLetter).some(
      (key) =>
        form[key as keyof AdminLetter] !== original[key as keyof AdminLetter],
    );
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!original || pending.current) return;
    const counts = [
      Array.from(form.recipient.trim()).length,
      Array.from(form.sender.trim()).length,
      Array.from(form.content.trim()).length,
    ];
    if (
      counts[0] < 1 ||
      counts[0] > 100 ||
      counts[1] < 1 ||
      counts[1] > 100 ||
      counts[2] < 1 ||
      counts[2] > 16384
    ) {
      setFailure(
        t(
          "收信人与署名须为 1–100 个字符，正文须为 1–16384 个字符。",
          "Recipient and sender must contain 1–100 characters; content must contain 1–16384 characters.",
        ),
      );
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setFailure("");
    try {
      const saved = await client.request(
        "/api/v1/content/letter",
        isAdminLetter,
        {
          method: "PUT",
          signal: controller.signal,
          body: JSON.stringify(form),
        },
      );
      if (controller.signal.aborted) return;
      setForm(saved);
      setOriginal(saved);
      notify(t("信笺已保存", "Letter saved"));
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailure(
          publicErrorMessage(
            reason,
            t("保存信笺失败", "Unable to save letter"),
          ),
        );
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setSaving(false);
      }
    }
  }
  return (
    <section className="xcss-content-stack">
      <PageHeader>
        <div>
          <h1>{t("信笺管理", "Letter")}</h1>
          <p>
            {t(
              "维护公开信笺的收信人、署名和正文。",
              "Manage the recipient, sender, and content of the public letter.",
            )}
          </p>
        </div>
      </PageHeader>
      {failure && (
        <ErrorState
          onRetry={
            original ? undefined : () => setVersion((value) => value + 1)
          }
        >
          {failure}
        </ErrorState>
      )}
      {original ? (
        <form className="editor-form" onSubmit={(event) => void save(event)}>
          <fieldset className="xocs-fieldset" disabled={saving}>
            <FormField label={t("收信人", "Recipient")}>
              <TextField
                required
                maxLength={200}
                value={form.recipient}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    recipient: event.target.value,
                  }))
                }
              />
            </FormField>
            <FormField label={t("署名", "Sender")}>
              <TextField
                required
                maxLength={200}
                value={form.sender}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    sender: event.target.value,
                  }))
                }
              />
            </FormField>
            <FormField label={t("信笺正文", "Letter content")}>
              <textarea
                className="xcss-input"
                aria-label={t("信笺正文", "Letter content")}
                required
                maxLength={32768}
                value={form.content}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    content: event.target.value,
                  }))
                }
              />
            </FormField>
            <label>
              <input
                type="checkbox"
                checked={form.is_public}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    is_public: event.target.checked,
                  }))
                }
              />
              {t(" 公开显示", " Show publicly")}
            </label>
            <div className="xcss-actions">
              <Button type="submit" disabled={saving}>
                {saving
                  ? t("保存中…", "Saving…")
                  : t("保存信笺", "Save letter")}
              </Button>
              <Button
                disabled={!dirty || saving}
                onClick={() => {
                  setForm(original);
                  setFailure("");
                }}
              >
                {t("撤销修改", "Reset changes")}
              </Button>
              <a href="/letter" target="_blank" rel="noopener noreferrer">
                {t("查看公开页面", "View public page")}
              </a>
            </div>
          </fieldset>
        </form>
      ) : (
        !failure && <LoadingState />
      )}
    </section>
  );
}
