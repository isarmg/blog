import { languageHref } from "../shared/language";
import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { HeaderActions, HeaderNavigation } from "./shell";
import { Button } from "./ui";
import { t } from "../shared/i18n";

export const adminNavigationGroups = [
  { id: 'content', title: t('内容管理', 'Content management'), pages: [
    { id: 'articles', label: t('文章管理', 'Articles') },
    { id: 'categories', label: t('分类管理', 'Categories') },
    { id: 'labels', label: t('标签管理', 'Tags') },
    { id: 'notes', label: t('随笔管理', 'Notes') },
    { id: 'letter', label: t('信笺管理', 'Letter') },
  ] },
  { id: 'community', title: t('社区管理', 'Community management'), pages: [
    { id: 'comments', label: t('评论管理', 'Comments') },
    { id: 'tree-hole', label: t('留言板管理', 'Message board') },
  ] },
  { id: 'resources', title: t('资源管理', 'Resource management'), pages: [
    { id: 'resources', label: t('文件管理', 'Files') },
    { id: 'links', label: t('内容资源', 'Content resources') },
    { id: 'family', label: t('恋爱笔记', 'Love journal') },
  ] },
  { id: 'settings', title: t('网站设置', 'Site settings'), pages: [
    { id: 'site', label: t('网站设置', 'Site settings') },
    { id: 'home', label: t('首页栏目', 'Home sections') },
  ] },
];

const adminPages = [
  { id: 'dashboard', label: t('总览', 'Overview') },
  ...adminNavigationGroups.flatMap(group => group.pages),
];

export function AdminWorkspace({
  page,
  children,
}: {
  page: string;
  children: ReactNode;
}) {
  const workspace = useRef<HTMLElement>(null);
  const keyboardNavigation = useRef<{ page: string; source: HTMLButtonElement } | null>(null);
  const activePage =
    page === "new" || page.startsWith("edit/") ? "articles" : page;
  const title = page === "new" ? t("新增文章", "Add article")
    : page.startsWith("edit/") ? t("编辑文章", "Edit article")
    : page === "account" ? t("账号设置", "Account settings")
    : adminPages.find(item => item.id === activePage)?.label;
  useEffect(() => {
    document.title = title ? `${title} · blog` : "blog";
  }, [title]);
  useLayoutEffect(() => {
    const destination = keyboardNavigation.current;
    keyboardNavigation.current = null;
    if (destination?.page === page && destination.source === document.activeElement) {
      workspace.current?.focus();
    }
  }, [page]);
  useEffect(() => {
    let frame = 0;
    function revealOpenSelect() {
      const trigger = document.activeElement;
      if (
        !trigger?.matches('[role="combobox"][aria-expanded="true"]') ||
        !workspace.current?.contains(trigger)
      ) return;
      trigger.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== trigger) return;
        // The shared select repositions its popup during resize and scroll.
        const activeId = trigger.getAttribute("aria-activedescendant");
        if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      });
    }
    window.addEventListener("resize", revealOpenSelect);
    return () => {
      window.removeEventListener("resize", revealOpenSelect);
      cancelAnimationFrame(frame);
    };
  }, []);
  const navigate = (id: string, event: MouseEvent<HTMLButtonElement>) => {
    keyboardNavigation.current = event.detail === 0 && id !== page
      ? { page: id, source: event.currentTarget }
      : null;
    window.location.hash = id;
  };
  return (
    <div className="admin-workspace blog-content-stack">
      <HeaderNavigation label={t("后台导航", "Administration navigation")}>
        {adminPages.map((item) => (
          <Button
            key={item.id}
            aria-current={activePage === item.id ? "page" : undefined}
            onClick={(event) => navigate(item.id, event)}
          >
            {item.label}
          </Button>
        ))}
      </HeaderNavigation>
      <HeaderActions>
        <a
          className="admin-view-site-link blog-button"
          href={languageHref("/")}
          aria-label={t("返回网站", "Back to site")}
          title={t("返回网站", "Back to site")}
        >
          <svg
            aria-hidden="true"
            width="1em"
            height="1em"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <path d="m3 10 9-7 9 7M5 9v11h5v-7h4v7h5V9" />
          </svg>
        </a>
      </HeaderActions>
      <section
        ref={workspace}
        tabIndex={-1}
        aria-label={title}
        className={page === "account" ? "admin-page" : "admin-page admin-content-page"}
      >
        {children}
      </section>
    </div>
  );
}
