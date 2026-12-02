import { t } from "../shared/i18n";
import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { requiredTextIssue } from "../shared/text-input";

export function useTaxonomyNameValidation(name: string, label: string, maximum: number) {
  const field = useRef<HTMLInputElement>(null);
  const [attempted, setAttempted] = useState(false);
  const issue = requiredTextIssue(name, maximum);
  const message = issue === "too-long"
    ? t("最多输入 {0} 个字符。", "Use no more than {0} characters.", [maximum])
    : t("{0}须为 1–{1} 个字符。", "{0} must contain 1–{1} characters.", [label, maximum]);
  useLayoutEffect(() => {
    field.current?.setCustomValidity(issue === "too-long" ? message : "");
  }, [name, issue, message]);

  function validate() {
    setAttempted(Boolean(issue));
    if (issue) field.current?.focus();
    return !issue;
  }

  const reset = useCallback(() => {
    setAttempted(false);
    field.current?.setCustomValidity("");
  }, []);
  const error = attempted && issue ? message : "";
  return {
    error,
    validate,
    reset,
    props: {
      ref: field,
      "aria-invalid": Boolean(error) || undefined,
      "aria-describedby": error ? "taxonomy-name-error" : undefined,
      onInvalid: (event: FormEvent<HTMLInputElement>) => {
        event.preventDefault();
        validate();
      },
    },
  };
}
