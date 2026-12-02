export const siteMediaKeys = [
  "logo",
  "journey_background",
  "journal_background",
  "guestbook_background",
  "love_letter_background",
  "love_moments_cover",
  "love_photos_cover",
  "love_wishes_cover",
  "toolbox_background",
  "toolbox_video",
] as const;

export type SiteMediaKey = (typeof siteMediaKeys)[number];
export type SiteMedia = Record<SiteMediaKey, string | null>;

function parseUrl(value: string | null | undefined, relativeTo?: string) {
  if (!value) return;
  try {
    return new URL(value, relativeTo ?? window.location.origin);
  } catch {
    // A malformed URL has no displayable resource.
  }
}

function isHttp(url: URL) {
  return url.protocol === 'http:' || url.protocol === 'https:';
}

export function safeHttpUrl(value: string | null | undefined) {
  const url = parseUrl(value);
  return url && isHttp(url) ? url.href : null;
}

export function safeImageUrl(value: string | null | undefined) {
  const url = parseUrl(value);
  return url && (isHttp(url) || url.protocol === 'blob:') ? url.href : null;
}

export function safeMediaUrl(value: string | null | undefined, relativeTo?: string): string | undefined {
  const text = value?.trim();
  if (!text || /[\\\x00-\x1f\x7f]/.test(text) || text.startsWith('//')) return;
  if (!relativeTo && !text.startsWith('/') && !/^https?:\/\//i.test(text)) return;
  const url = parseUrl(text, relativeTo);
  if (url && isHttp(url) && !url.username && !url.password) return url.href;
}

export function mediaBackground(value: string | null | undefined) {
  const url = safeMediaUrl(value);
  return url ? { backgroundImage: `linear-gradient(#0b2c3e3d,#0b2c3e52),url(${JSON.stringify(url)})` } : undefined;
}
