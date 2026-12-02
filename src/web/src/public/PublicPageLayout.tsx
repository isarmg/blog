import "../styles/shared";
import "../styles/public-base.css";
import "../styles/public-components.css";
import "../styles/public-layout.css";
import "../styles/public-haze.css";
import "../styles/public-corners.css";
import { mediaBackground, safeMediaUrl } from "../shared/site-media";
import { formatUtcTime } from "../shared/utc-time";
import { isSiteInfo, type SiteInfo } from "../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { request } from "../api/client";
import { publicCorner, useCornerRef } from "./public-corners";
import {
  LanguageControl,
  explicitLinkLocale,
  clearValidation,
  localizeValidation,
} from "../shared/language";

const links = [
  ["🏡", t("首页", "Home"), "/"],
  ["💖", t("家", "Home and love"), "/love"],
  ["🌈", t("游记", "Travels"), "/menory"],
  ["🏖️", t("随笔", "Journal"), "/jotting"],
  ["📒", t("记录", "Articles"), "/sort"],
  ["📸", t("相册", "Photos"), "/travel"],
  ["🧰", t("百宝箱", "Toolbox"), "/favorite"],
  ["📪", t("留言", "Messages"), "/message"],
] as const;
// Match the header breakpoints relative to the browser's preferred text size.
const mobileNavigation = "(max-width: 73.75em)";
// Releases share this key so the user's public theme stays selected.
const publicThemeStorageKey = "xocs-theme";

export function useSiteInfo(enabled = true) {
  const [site, setSite] = useState<SiteInfo | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void request("/api/v1/site", isSiteInfo, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setSite(value); })
      .catch(() => { /* Optional appearance settings. */ });
    return () => controller.abort();
  }, [enabled]);
  return site;
}

function randomCover(value: string | null | undefined) {
  if (!value) return null;
  let items: string[] = [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed))
      items = parsed.filter((item): item is string => typeof item === "string");
  } catch {
    items = value
      .split("\n")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return items.length ? items[Math.floor(Math.random() * items.length)] : null;
}

export function PublicPageLayout({
  site,
  title,
  home = false,
  cover,
  articleMeta,
  deferFallbackCover = false,
  plainHeader = false,
  subtitle,
  children,
}: {
  site?: SiteInfo | null;
  title?: string;
  home?: boolean;
  cover?: string | null;
  deferFallbackCover?: boolean;
  articleMeta?: {
    author: string | null;
    date: string | null;
    views: number;
    comments: number;
    likes: number;
  } | null;
  plainHeader?: boolean;
  subtitle?: string;
  children: ReactNode;
}) {
  const loadedSite = useSiteInfo(site === undefined);
  const [scrolled, setScrolled] = useState(false);
  const [headerHidden, setHeaderHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const menu = useRef<HTMLElement>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const menuToggleRef = useCornerRef("control", menuToggle);
  const brand = useRef<HTMLAnchorElement>(null);
  const heroHeading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLElement>(null);
  const [dark, setDark] = useState(() => {
    try {
      return window.localStorage.getItem(publicThemeStorageKey) === "dark";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const scrollPosition = () =>
      Math.max(
        0,
        Math.min(
          window.scrollY,
          document.documentElement.scrollHeight - window.innerHeight,
        ),
      );
    let previous = scrollPosition(),
      direction = 0,
      distance = 0,
      frame = 0;
    const update = () => {
      frame = 0;
      const position = scrollPosition(),
        delta = position - previous;
      previous = position;
      setScrolled(position > 40);
      if (
        position <= 48 ||
        menuOpen ||
        document.activeElement?.matches(".public-header :focus-visible")
      ) {
        direction = 0;
        distance = 0;
        setHeaderHidden(false);
        return;
      }
      if (!delta) return;
      const nextDirection = Math.sign(delta);
      distance =
        nextDirection === direction
          ? distance + Math.abs(delta)
          : Math.abs(delta);
      direction = nextDirection;
      if (distance < 8) return;
      distance = 0;
      setHeaderHidden(direction > 0);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      window.removeEventListener("scroll", schedule);
      window.cancelAnimationFrame(frame);
    };
  }, [menuOpen]);
  useEffect(() => {
    const layout = window.matchMedia(mobileNavigation);
    const resizeMenu = ({ matches: mobile }: MediaQueryListEvent) => {
      const navigation = menu.current;
      const toggle = menuToggle.current;
      const focused = document.activeElement;
      if (mobile) {
        if (!menuOpen && navigation?.contains(focused)) {
          toggle?.focus({ preventScroll: true });
        }
        return;
      }
      if (focused === toggle) {
        const link = navigation?.querySelector<HTMLAnchorElement>('a[aria-current="page"]')
          ?? navigation?.querySelector("a");
        link?.focus({ preventScroll: true });
      }
      setMenuOpen(false);
    };
    layout.addEventListener("change", resizeMenu);
    return () => layout.removeEventListener("change", resizeMenu);
  }, [menuOpen]);
  useEffect(() => {
    if (!menuOpen) return;
    const navigation = menu.current;
    navigation?.querySelector("a")?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (navigation?.contains(document.activeElement)) {
        menuToggle.current?.focus({ preventScroll: true });
      }
      setMenuOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menuOpen]);
  function toggleDark() {
    setDark((value) => {
      const next = !value;
      try {
        window.localStorage.setItem(publicThemeStorageKey, next ? "dark" : "light");
      } catch {
        /* Storage may be unavailable. */
      }
      return next;
    });
  }
  function backToTop() {
    const preferred = heroHeading.current ?? main.current;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const destination = preferred && preferred.getBoundingClientRect().top + window.scrollY < viewportHeight
      ? preferred
      : brand.current;
    destination?.focus({ preventScroll: true });
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
  }
  const themeLabel = dark
    ? t("切换到浅色模式", "Switch to light mode")
    : t("切换到深色模式", "Switch to dark mode");
  const displayControls = (
    <div className="public-header-controls">
      <LanguageControl />
      <button
        ref={publicCorner.control}
        className="theme-toggle"
        type="button"
        aria-label={themeLabel}
        title={themeLabel}
        aria-pressed={dark}
        onClick={toggleDark}
      >
        <svg
          aria-hidden="true"
          width="1em"
          height="1em"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {dark ? (
            <>
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
            </>
          ) : (
            <path d="M20.9 13A9 9 0 1 1 11 3a7 7 0 0 0 9.9 10Z" />
          )}
        </svg>
      </button>
    </div>
  );
  const info = site === undefined ? loadedSite : site;
  const siteName = info?.web_name?.trim() || "blog";
  const logo = safeMediaUrl(info?.media.logo);
  useEffect(() => {
    document.title = !home && title ? `${title} · ${siteName}` : siteName;
  }, [home, title, siteName]);
  const pathname = window.location.pathname;
  const locale = explicitLinkLocale();
  const navigationQuery = locale ? `?lang=${locale}` : "";
  const pageCover = pathname === "/menory"
    ? info?.media.journey_background
    : pathname === "/jotting" ? info?.media.journal_background : undefined;
  const needsFallbackCover = !plainHeader && !deferFallbackCover && !cover;
  const defaultCover = needsFallbackCover ? pageCover || info?.background_image : undefined;
  const randomCovers = needsFallbackCover && !defaultCover ? info?.random_cover : undefined;
  const fallbackCover = useMemo(() => randomCover(randomCovers), [randomCovers]);
  const heroBackground = plainHeader
    ? undefined
    : mediaBackground(cover || defaultCover || fallbackCover);
  // The article layout is available before the metadata arrives.
  const articleHero = articleMeta !== undefined;
  const heroVariant = home ? "home-hero" : articleHero ? "article-hero" : "compact-hero";
  return (
    <div
      onInvalidCapture={localizeValidation}
      onInputCapture={clearValidation}
      onChangeCapture={clearValidation}
      className={`public-site public-page page-${pathname.slice(1).replace(/[^a-zA-Z0-9_-]/g, "") || "home"}${dark ? " theme-dark" : ""}`}
    >
      <header
        className={`public-header${headerHidden && !menuOpen ? " header-hidden" : ""}`}
        onBlur={(event) => {
          const destination = event.relatedTarget;
          if (menuOpen && destination && !event.currentTarget.contains(destination)) {
            setMenuOpen(false);
          }
        }}
      >
        <span className="public-header-surface" ref={publicCorner.header} aria-hidden="true" />
        <a ref={brand} className="brand" href={`/${navigationQuery}`} aria-label={t("{0} 首页", "{0} home", [siteName])}>
          {logo ? <img src={logo} alt={siteName} /> : siteName}
        </a>
        <div ref={publicCorner.menu} className={menuOpen ? "public-nav-frame open" : "public-nav-frame"}>
          <nav id={menuId} ref={menu} aria-label={t("主导航", "Main navigation")}>
            <span className="public-mobile-title">
              {t("欢迎光临", "Welcome")}
            </span>
            {links.map(([icon, label, href]) => (
              <a
                key={href}
                ref={publicCorner.control}
                href={href + navigationQuery}
                aria-current={pathname === href ? "page" : undefined}
              >
                <span aria-hidden="true">{icon}</span> {label}
              </a>
            ))}
          </nav>
        </div>
        {displayControls}
        <button
          ref={menuToggleRef}
          className="public-menu-toggle"
          type="button"
          aria-label={
            menuOpen
              ? t("关闭导航", "Close navigation")
              : t("打开导航", "Open navigation")
          }
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={(event) => {
            if (menuOpen && menu.current?.contains(document.activeElement)) {
              event.currentTarget.focus({ preventScroll: true });
            }
            setMenuOpen(!menuOpen);
          }}
        >
          {menuOpen ? "✕" : "☰"}
        </button>
      </header>
      {!plainHeader && (
        <section
          className={`hero ${heroVariant}`}
          data-public-cover={heroBackground ? "" : undefined}
          style={heroBackground}
        >
          <div className={articleHero ? "hero-article-info" : "hero-center"}>
            <h1 ref={heroHeading} tabIndex={-1}>
              {home
                ? info?.web_title ||
                  t("相信记录的力量", "Believe in the power of stories")
                : title || siteName}
            </h1>
            {home && (
              <p className="hero-poem" ref={publicCorner.control}>
                {t("相信记录的力量！", "Believe in the power of stories!")}
                <span className="cursor">|</span>
              </p>
            )}
            {subtitle && <p className="hero-subtitle">{subtitle}</p>}
            {articleMeta && (
              <p className="hero-article-meta">
                👤 {articleMeta.author || t("站长", "Site owner")}　·　📅{" "}
                {formatUtcTime(articleMeta.date) || t("最近", "Recently")}
                　·　🔥 {articleMeta.views}
                {t(" 热度 · 💬 ", " views · 💬 ")}
                {articleMeta.comments}
                {t(" 评论 · ❤️ ", " comments · ❤️ ")}
                {articleMeta.likes}
                {t(" 点赞", " likes")}
              </p>
            )}
          </div>
          {home && (
            <a
              className="hero-down"
              href="#public-content"
              aria-label={t("浏览文章", "Browse articles")}
            >
              ⌄
            </a>
          )}
        </section>
      )}
      <main
        ref={main}
        id="public-content"
        tabIndex={-1}
        className={`public-main${home ? "" : " extra-main"}`}
      >
        {children}
      </main>
      {scrolled && (
        <div className="public-tools">
          <button
            className="back-top"
            type="button"
            onClick={backToTop}
            aria-label={t("返回顶部", "Back to top")}
          >
            <span aria-hidden="true">↑</span>
          </button>
        </div>
      )}
    </div>
  );
}
