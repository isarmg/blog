import { isAdminLetter, type AdminLetter } from "../../api/admin-contracts";
import { publicErrorMessage } from "../../api/client";
import { t } from "../../shared/i18n";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useAdminApplication } from "../shell";
import { requiredTextIssue } from "../../shared/text-input";
import {
  Button,
  ErrorState,
  FormField,
  LoadingState,
  PageHeader,
  TextField,
} from "../ui";

const emptyLetter: AdminLetter = {
  recipient: "",
  sender: "",
  content: "",
  is_public: false,
};
const letterFields = [
  ["recipient", 100, "收信人", "Recipient"],
  ["sender", 100, "署名", "Sender"],
  ["content", 16_384, "信笺正文", "Letter content"],
] as const;
type LetterField = (typeof letterFields)[number][0];

export function LetterPage() {
  const { client, notify } = useAdminApplication();
  const [form, setForm] = useState<AdminLetter>(emptyLetter),
    [original, setOriginal] = useState<AdminLetter | null>(null);
  const [failure, setFailure] = useState(""),
    [version, setVersion] = useState(0),
    [saving, setSaving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  const [fieldError, setFieldError] = useState<{ field: LetterField; message: string } | null>(null);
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
  useLayoutEffect(() => {
    const button = document.activeElement;
    if (failure && button?.matches("button[type=submit]:focus-visible") && actions.current?.contains(button)) {
      button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [failure]);
  const dirty =
    original &&
    Object.keys(emptyLetter).some(
      (key) =>
        form[key as keyof AdminLetter] !== original[key as keyof AdminLetter],
    );
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!original || pending.current) return;
    for (const [field, maximum, chinese, english] of letterFields) {
      const issue = requiredTextIssue(form[field], maximum);
      if (!issue) continue;
      setFailure("");
      setFieldError({
        field,
        message: issue === "too-long"
          ? t("最多输入 {0} 个字符。", "Use no more than {0} characters.", [maximum])
          : t("{0}须为 1–{1} 个字符。", "{0} must contain 1–{1} characters.", [t(chinese, english), maximum]),
      });
      const input = event.currentTarget.elements.namedItem(field);
      if (input instanceof HTMLElement) input.focus();
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setFailure("");
    setFieldError(null);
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
  function fieldProps(field: LetterField) {
    const invalid = fieldError?.field === field;
    return {
      name: field,
      "aria-invalid": invalid || undefined,
      "aria-describedby": invalid ? "letter-field-error" : undefined,
      value: form[field],
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const value = event.target.value;
        setForm((current) => ({ ...current, [field]: value }));
        if (invalid) setFieldError(null);
      },
    };
  }
  return (
    <section className="blog-content-stack">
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
      {fieldError && (
        <div id="letter-field-error">
          <ErrorState>{fieldError.message}</ErrorState>
        </div>
      )}
      {original ? (
        <form className="editor-form admin-letter-form" onSubmit={(event) => void save(event)}>
          <fieldset className="admin-form-fieldset" disabled={saving}>
            <FormField label={t("收信人", "Recipient")}>
              <TextField
                required
                maxLength={200}
                {...fieldProps("recipient")}
              />
            </FormField>
            <FormField label={t("署名", "Sender")}>
              <TextField
                required
                maxLength={200}
                {...fieldProps("sender")}
              />
            </FormField>
            <FormField label={t("信笺正文", "Letter content")}>
              <textarea
                className="blog-input"
                aria-label={t("信笺正文", "Letter content")}
                required
                maxLength={32768}
                {...fieldProps("content")}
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
          </fieldset>
          <div ref={actions} className="blog-actions">
            <Button
              type="submit"
              aria-disabled={saving}
              tabIndex={saving ? -1 : undefined}
            >
              {saving
                ? t("保存中…", "Saving…")
                : t("保存信笺", "Save letter")}
            </Button>
            <Button
              disabled={!dirty || saving}
              onClick={() => {
                setForm(original);
                setFailure("");
                setFieldError(null);
              }}
            >
              {t("撤销修改", "Reset changes")}
            </Button>
          </div>
        </form>
      ) : (
        !failure && <LoadingState />
      )}
    </section>
  );
}
