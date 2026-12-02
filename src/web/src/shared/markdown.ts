import DOMPurify from 'dompurify';
import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
markdown.linkify.set({ fuzzyLink: true });
const validateMarkdownLink = markdown.validateLink;
markdown.validateLink = url => {
  // Link normalization can encode control characters before schema validation.
  const scheme = /^[^/?#:]*:/.exec(url)?.[0];
  return !(scheme && /%(?:[01][0-9a-f]|7f)/i.test(scheme)) && validateMarkdownLink(url);
};

// Treat the outer bare address as one link when it has a port or a URL in its query.
// Linkify's normal bare-domain matching excludes ports, and its inline rule would
// otherwise consume the query URL before the outer address can be recognized.
markdown.inline.ruler.before("linkify", "bare-http-address", (state, silent) => {
  const { src, pos, pending, linkLevel } = state;
  if (linkLevel || src[pos] !== ":") return false;
  const port = /^\d/.test(src[pos + 1] ?? "");
  if (!port && src.slice(pos + 1, pos + 3) !== "//") return false;

  // A port follows the hostname. A nested URL can follow a longer query.
  const limit = Math.max(0, pending.length - (port ? 253 : 10_000));
  const boundary = /[\s<>\x60]/u;
  let start = pending.length;
  while (start > limit && !boundary.test(pending[start - 1])) start--;
  if (start === limit && limit > 0 && !boundary.test(pending[start - 1])) return false;
  const before = pending.slice(start).replace(/^[([{'"“‘]+/u, "");
  if (!before || !src.startsWith(before, pos - before.length)) return false;
  const host = before.split(/[/?#]/, 1)[0];
  if (host.length > 253 || (port && before !== host) || (!port && before === host)) return false;
  const domain = state.md.linkify.match(host)?.[0];
  if (domain?.schema !== "" || domain.raw !== host) return false;

  const scheme = "http://";
  const tail = src.slice(pos, Math.min(state.posMax, pos + 10_000));
  const match = state.md.linkify.matchAtStart(scheme + before + tail);
  const url = match?.raw.replace(/\*+$/, "");
  if (!url) return false;
  const length = url.length - scheme.length - before.length;
  const href = state.md.normalizeLink(url);
  if (length <= 0 || !state.md.validateLink(href)) return false;
  if (!silent) {
    state.pending = pending.slice(0, -before.length);
    state.push("link_open", "a", 1).attrSet("href", href);
    state.push("text", "", 0).content = url.slice(scheme.length);
    state.push("link_close", "a", -1);
  }
  state.pos += length;
  return true;
});

const youtubeHosts = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
  'youtube-nocookie.com', 'www.youtube-nocookie.com',
]);
const bilibiliHosts = new Set([
  'bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'player.bilibili.com',
]);
const playerKeys = ['v', 'bvid', 'avid', 'aid', 'p', 'page'];
const escape = markdown.utils.escapeHtml;

function videoAddress(value: string) {
  const source = value.trim();
  if (!source || /[\s\x00-\x1f\x7f`\\]/.test(source)) return;
  const local = source.startsWith('/') && !source.startsWith('//');
  if (!local && !/^https?:\/\//i.test(source)) return;
  try {
    const url = new URL(source, 'https://article.invalid/');
    const href = local ? `${url.pathname}${url.search}${url.hash}` : url.href;
    if (url.username || url.password || href.startsWith('//')) return;
    return { url, href };
  } catch {
    return;
  }
}

function positiveInteger(value: string | null | undefined) {
  if (!value || !/^\d{1,20}$/.test(value)) return;
  const number = BigInt(value);
  return number > 0n && number <= 18_446_744_073_709_551_615n ? String(number) : undefined;
}

function embedAddress(url: URL): { src: string; title: string } | undefined {
  if (url.port || playerKeys.some(key => url.searchParams.getAll(key).length > 1)) return;
  const { hostname, pathname, searchParams } = url;
  if (youtubeHosts.has(hostname)) {
    const id = hostname === 'youtu.be' ? pathname.replace(/^\/|\/$/g, '')
      : pathname === '/watch' ? searchParams.get('v')
      : /^\/(?:embed|shorts|live)\/([^/]+)$/.exec(pathname)?.[1];
    if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) return;
    return { src: `https://www.youtube-nocookie.com/embed/${id}`, title: 'YouTube video player' };
  }
  if (!bilibiliHosts.has(hostname) || (searchParams.has('p') && searchParams.has('page'))) return;
  const onPlayer = hostname === 'player.bilibili.com' && pathname === '/player.html';
  const videoId = onPlayer ? searchParams.get('bvid') : /^\/video\/([^/]+)\/?$/.exec(pathname)?.[1];
  const id = onPlayer ? searchParams.get('aid') ?? searchParams.get('avid') : videoId?.match(/^av(\d+)$/)?.[1];
  const aid = positiveInteger(id);
  const identifier = videoId && /^BV[a-zA-Z0-9]{10}$/.test(videoId) ? `bvid=${videoId}` : aid && `aid=${aid}`;
  const page = searchParams.get('p') ?? searchParams.get('page');
  const pageNumber = positiveInteger(page);
  if (!identifier || (page !== null && !pageNumber)) return;
  const query = pageNumber ? `${identifier}&page=${pageNumber}` : identifier;
  return { src: `https://player.bilibili.com/player.html?${query}&autoplay=0`, title: 'Bilibili video player' };
}

export function videoMarkup(value: string | null, poster?: string | null): string {
  const address = value && videoAddress(value);
  if (!address) return '';
  if (/\.(mp4|webm)$/i.test(address.url.pathname)) {
    const cover = poster && videoAddress(poster);
    const posterAttribute = cover ? ` poster="${escape(cover.href)}"` : '';
    return `<video class="article-video article-media" controls playsinline preload="metadata" aria-label="Video player"${posterAttribute} src="${escape(address.href)}"></video>\n`;
  }
  const player = embedAddress(address.url);
  if (!player) return '';
  return `<iframe class="article-video-embed article-media" src="${escape(player.src)}" title="${player.title}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation" allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe>\n`;
}

const renderCode = markdown.renderer.rules.fence;
markdown.renderer.rules.fence = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const player = token.info.trim() === 'video' ? videoMarkup(token.content) : '';
  return player || renderCode?.(tokens, index, options, env, renderer) || '';
};

export function renderMarkdown(source: string) {
  return DOMPurify.sanitize(markdown.render(source), {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allow', 'allowfullscreen', 'loading', 'referrerpolicy', 'sandbox', 'playsinline'],
  });
}

function characterBoundary(text: string, offset: number) {
  const index = Math.min(Math.max(0, offset), text.length);
  const after = text.charCodeAt(index);
  const before = text.charCodeAt(index - 1);
  return after >= 0xdc00 && after <= 0xdfff && before >= 0xd800 && before <= 0xdbff ? index - 1 : index;
}

export function insertVideoBlock(text: string, start: number, end: number, source: string) {
  if (!videoMarkup(source)) return 'invalid-url';
  let from = characterBoundary(text, start);
  let to = characterBoundary(text, end);
  const lineOffsets = [0];
  for (const newline of text.matchAll(/\n/g)) lineOffsets.push(newline.index + 1);
  for (const token of markdown.parse(text, {})) {
    if (!token.map) continue;
    const structured = token.type === 'inline'
      ? token.children?.some(child => !['text', 'softbreak', 'hardbreak'].includes(child.type))
      : token.level === 0 && token.type !== 'paragraph_open';
    if (!structured) continue;
    const first = lineOffsets[token.map[0]];
    const last = lineOffsets[token.map[1]] ?? text.length;
    if ((from > first && from < last) || (to > first && to < last)) {
      // Preserve the surrounding block when the selection crosses its syntax.
      from = to = Math.max(to, last);
    }
  }
  const before = text.slice(0, from);
  const after = text.slice(to);
  const gap = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  const prefix = before + gap;
  const block = `\x60\x60\x60video\n${source.trim()}\n\x60\x60\x60\n\n`;
  const result = prefix + block + after;
  const line = prefix.split('\n').length - 1;
  const found = markdown.parse(result, {}).some(token =>
    token.type === 'fence' && token.level === 0 && token.info.trim() === 'video' && token.map?.[0] === line,
  );
  return found ? { text: result, cursor: prefix.length + block.length } : 'unfinished-markdown';
}

export type TextSelection = { text: string; start: number; end: number };

export function rebaseSelection(previous: TextSelection, text: string) {
  let prefix = 0;
  while (prefix < previous.text.length && previous.text[prefix] === text[prefix]) prefix++;
  let oldEnd = previous.text.length;
  let newEnd = text.length;
  while (oldEnd > prefix && newEnd > prefix && previous.text[oldEnd - 1] === text[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const move = (index: number) => {
    if (index < prefix) return index;
    if (index >= oldEnd) return index + newEnd - oldEnd;
    return newEnd;
  };
  return { start: move(previous.start), end: move(previous.end) };
}
