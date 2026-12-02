/** Explicit bilingual messages. Never translate user data, protocol values or HTML. */
export type Locale = "zh-CN" | "en";
export const LANGUAGE_STORAGE_KEY = "sarmg.admin.language";
function supportedLocale(value: unknown): Locale | undefined {
  if (typeof value !== "string" || !/^(?:zh|en)(?:-[a-z0-9]{2,8})*$/i.test(value)) return undefined;
  return value.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}
export function resolveLocale(): Locale {
  if (typeof window === "undefined" || typeof window.location?.href !== "string") return "en";
  const query = supportedLocale(new URL(window.location.href).searchParams.get("lang"));
  if (query) return query;
  try {
    const saved = supportedLocale(window.localStorage.getItem(LANGUAGE_STORAGE_KEY));
    if (saved) return saved;
  } catch { /* Storage may be unavailable in private or restricted browsers. */ }
  const languages = window.navigator?.languages?.length ? window.navigator.languages : [window.navigator?.language];
  for (const language of languages) {
    const locale = supportedLocale(language);
    if (locale) return locale;
  }
  return "en";
}
// A document uses one language, even when another tab changes the preference.
const documentLocale = resolveLocale();
export function getLocale(): Locale { return documentLocale; }
export function t(zh: string, en: string, values: readonly (string | number)[] = []): string {
  const message = getLocale() === "zh-CN" ? zh : en;
  return message.replace(/\{(\d+)\}/g, (token, index: string) => values[Number(index)] === undefined ? token : String(values[Number(index)]));
}
export function initializeLanguage(): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  document.documentElement.lang = getLocale();
  // Commit the preference only in the new document. A cancelled beforeunload
  // must not change the language of the old document or its future messages.
  if (typeof window !== "undefined" && window.location?.href) {
    const requested = supportedLocale(new URL(window.location.href).searchParams.get("lang"));
    if (requested) {
      try { window.localStorage.setItem(LANGUAGE_STORAGE_KEY, getLocale()); } catch { /* URL remains the fallback. */ }
    }
  }
}
/** Reload deliberately: module-level messages and native clients share one locale.
 * Language choice is an immediate navigation, never a second confirmation flow.
 */
export function switchLanguage(): void {
  const locale: Locale = getLocale() === "zh-CN" ? "en" : "zh-CN";
  const url = new URL(window.location.href);
  url.searchParams.set("lang", locale);
  window.location.assign(url.href);
}
export function languageLabel(): string { return t("切换为英文", "Switch to Chinese"); }
export function validationMessage(input: HTMLInputElement | HTMLSelectElement): string {
  const validity = input.validity;
  if (validity.valueMissing) return t("请填写此项。", "Please fill out this field.");
  if (validity.typeMismatch) return t("请输入有效的格式。", "Please enter a valid value.");
  if (validity.tooLong) return t("输入内容过长。", "The value is too long.");
  if (validity.tooShort) return t("输入内容过短。", "The value is too short.");
  if (validity.rangeOverflow || validity.rangeUnderflow) return t("输入值超出允许范围。", "The value is outside the allowed range.");
  if (validity.patternMismatch) return t("输入内容不符合要求的格式。", "Please match the required format.");
  if (validity.stepMismatch || validity.badInput) return t("请输入允许范围内的有效数字。", "Please enter a valid number within the allowed range.");
  return t("请检查输入内容。", "Please check this value.");
}
initializeLanguage();
