export const siteMediaFields = [
  ['logo', '网站标识', 'Site logo'],
  ['journey_background', '游记背景', 'Journey background'],
  ['journal_background', '随笔背景', 'Journal background'],
  ['guestbook_background', '留言板背景', 'Message board background'],
  ['love_letter_background', '恋爱信笺背景', 'Love letter background'],
  ['love_moments_cover', '恋爱回忆封面', 'Love moments cover'],
  ['love_photos_cover', '恋爱相册封面', 'Love photos cover'],
  ['love_wishes_cover', '恋爱祝福封面', 'Love wishes cover'],
  ['toolbox_background', '百宝箱背景图片', 'Toolbox background image'],
  ['toolbox_video', '百宝箱背景视频', 'Toolbox background video'],
] as const;

export type SiteMediaKey = (typeof siteMediaFields)[number][0];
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
