import { t, validationMessage } from "../../shared/i18n";
import {
  useEffect, useRef,
  type ComponentProps,
  type ButtonHTMLAttributes, type HTMLAttributes,
  type ReactNode, type TableHTMLAttributes,
} from "react";
export { Select } from "./Select";

function classes(base: string, extra?: string) { return extra ? `${base} ${extra}` : base; }

export function Button({ type = "button", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} type={type} className={classes("blog-button", className)} />;
}
export function IconButton({ "aria-label": label, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  if (!label?.trim()) throw new TypeError("IconButton requires aria-label");
  return <Button {...props} aria-label={label} />;
}
export function TextField({ className, onInvalid, onInput, ...props }: ComponentProps<"input">) {
  const invalidField = useRef<{ field: HTMLInputElement; message: string } | null>(null);
  useEffect(() => {
    const invalid = invalidField.current;
    if (invalid && invalid.field.validationMessage === invalid.message) invalid.field.setCustomValidity("");
    invalidField.current = null;
  }, [props.value]);
  return <input {...props} className={classes("blog-input", className)} onInvalid={event => {
    if (!event.currentTarget.validity.customError) {
      const message = validationMessage(event.currentTarget);
      event.currentTarget.setCustomValidity(message);
      invalidField.current = { field: event.currentTarget, message };
    }
    onInvalid?.(event);
  }} onInput={event => { invalidField.current = null; event.currentTarget.setCustomValidity(""); onInput?.(event); }} />;
}
export function Toast({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} role="status" aria-live="polite" aria-atomic="true" className={classes("blog-toast", className)} />;
}
export function Table({ className, ...props }: TableHTMLAttributes<HTMLTableElement>) {
  return <div className="blog-table-scroll" tabIndex={0} role="region" aria-label={props["aria-label"] ?? t("数据表格", "Data table")}>
    <table {...props} className={classes("blog-table", className)} />
  </div>;
}
export function FormField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="blog-form-field"><span>{label}</span>{children}</label>;
}
export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="blog-empty">{children}</div>;
}
export function ErrorState({ children, onRetry, retryLabel }: {
  children: ReactNode; onRetry?: () => void; retryLabel?: string;
}) {
  return <div className="blog-error" role="alert"><div>{children}</div>
    {onRetry && <Button onClick={onRetry}>{retryLabel ?? t("重试", "Try again")}</Button>}
  </div>;
}
export function LoadingState({ children = t("正在加载…", "Loading…") }: { children?: ReactNode }) {
  return <div className="blog-loading" role="status" aria-live="polite">{children}</div>;
}
export function PageHeader({ children }: { children: ReactNode }) {
  return <header className="blog-page-header">{children}</header>;
}
