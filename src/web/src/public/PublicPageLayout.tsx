import "../styles/shared";
import "../styles/public-base.css";
import "../styles/public-components.css";
import "../styles/public-layout.css";
import "../styles/public-haze.css";
import "../styles/public-corners.css";
import "../styles/public-controls.css";
import { useSiteAppearance } from "../shared/site-appearance";
import { formatUtcTime } from "../shared/utc-time";
import { t } from "../shared/i18n";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { publicCorner } from "./public-corners";
import { usePublicNavigation } from "./PublicNavigation";
import { publicMenu } from "./routes";
import {
  LanguageControl,
  explicitLinkLocale,
  clearValidation,
  localizeValidation,
} from "../shared/language";

// Match the header breakpoints relative to the browser's preferred text size.
const mobileNavigation = "(max-width: 73.75em)";

export function PublicPageLayout({
  title,
  home = false,
  articleMeta,
  plainHeader = false,
  subtitle,
  children,
}: {
  title?: string;
  home?: boolean;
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
  const { site } = useSiteAppearance();
  const { dark, toggleDark, followMenuLink } = usePublicNavigation();
  const [scrolled, setScrolled] = useState(false);
  const [headerHidden, setHeaderHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const menu = useRef<HTMLElement>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const heroHeading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLElement>(null);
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
  function backToTop() {
    const preferred = heroHeading.current ?? main.current;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const destination = preferred && preferred.getBoundingClientRect().top + window.scrollY < viewportHeight
      ? preferred
      : window.matchMedia(mobileNavigation).matches
        ? menuToggle.current
        : menu.current?.querySelector<HTMLAnchorElement>("a");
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
        className="theme-toggle"
        type="button"
        aria-label={themeLabel}
        title={themeLabel}
        aria-pressed={dark}
        onClick={toggleDark}
      >
        {dark ? t("浅色", "Light") : t("深色", "Dark")}
      </button>
    </div>
  );
  const siteName = site?.web_name?.trim() || "blog";
  useEffect(() => {
    document.title = !home && title ? `${title} · ${siteName}` : siteName;
  }, [home, title, siteName]);
  const pathname = window.location.pathname;
  const locale = explicitLinkLocale();
  const navigationQuery = locale ? `?lang=${locale}` : "";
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
        <div className={menuOpen ? "public-nav-frame open" : "public-nav-frame"}>
          <nav id={menuId} ref={menu} aria-label={t("主导航", "Main navigation")}>
            {publicMenu.map(({ label, path }) => (
              <a
                key={path}
                href={path + navigationQuery}
                aria-current={pathname === path ? "page" : undefined}
                onClick={followMenuLink}
              >
                {t(...label)}
              </a>
            ))}
          </nav>
        </div>
        {displayControls}
        <button
          ref={menuToggle}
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
          {menuOpen ? t("收起", "Close") : t("菜单", "Menu")}
        </button>
      </header>
      {!plainHeader && (
        <section className={`hero ${heroVariant}`}>
          <div className={articleHero ? "hero-article-info" : "hero-center"}>
            <h1 ref={heroHeading} tabIndex={-1}>
              {home
                ? site?.web_title ||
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
                <span>👤 {articleMeta.author || t("站长", "Site owner")}</span>
                <span>📅 <time dateTime={articleMeta.date || undefined}>{formatUtcTime(articleMeta.date) || t("最近", "Recently")}</time></span>
                <span>🔥 {t("{0} 热度", "{0} views", [articleMeta.views])}</span>
                <span>💬 {t("{0} 评论", "{0} comments", [articleMeta.comments])}</span>
                <span>❤️ {t("{0} 点赞", "{0} likes", [articleMeta.likes])}</span>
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
