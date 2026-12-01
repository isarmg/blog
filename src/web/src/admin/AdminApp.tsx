import "../styles/shared";
import "../styles/admin.css";
import { fetchJsonResponse } from "../api/client";
import { isId } from "../api/contracts";
import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import { createAdministratorApiClient } from "@xcss/web/admin-web";
import { createXcssAdminApplication, AccountPage } from "@xcss/web/admin-shell";
import { ErrorState, LoadingState } from "@xcss/web/admin-ui";
import { t } from "@xcss/web/admin-ui/i18n";
import { AdminWorkspace } from "./AdminLayout";
import { clearValidation, languageHref, localizeValidation } from "../shared/language";
import { DashboardPage } from "./pages/DashboardPage";
import { ArticleListPage } from "./articles/ArticleListPage";
import { observeAdminLogin } from "./admin-corners";

function lazyPage<Props>(
  load: () => Promise<ComponentType<Props>>,
  message = t("管理页面加载失败", "Unable to load the administration page"),
) {
  return lazy(() => load().then(
    Page => ({ default: Page }),
    () => ({
      default: () => (
        <ErrorState onRetry={() => window.location.reload()} retryLabel={t("重新加载页面", "Reload page")}>
          {message}
        </ErrorState>
      ),
    }),
  ));
}

const ArticleEditor = lazyPage(
  () => import("./articles/ArticleEditor").then(module => module.ArticleEditor),
  t("文章编辑器加载失败", "Unable to load the article editor"),
);

const pages = new Map<string, ComponentType>([
  ["account", AccountPage],
  ["dashboard", DashboardPage],
  ["categories", lazyPage(() => import("./pages/CategoriesPage").then(module => module.CategoriesPage))],
  ["labels", lazyPage(() => import("./pages/LabelsPage").then(module => module.LabelsPage))],
  ["notes", lazyPage(() => import("./pages/NotesPage").then(module => module.NotesPage))],
  ["letter", lazyPage(() => import("./pages/LetterPage").then(module => module.LetterPage))],
  ["comments", lazyPage(() => import("./pages/CommentsPage").then(module => module.CommentsPage))],
  ["tree-hole", lazyPage(() => import("./pages/TreeHolePage").then(module => module.TreeHolePage))],
  ["resources", lazyPage(() => import("./pages/ResourcesPage").then(module => module.ResourcesPage))],
  ["links", lazyPage(() => import("./pages/LinksPage").then(module => module.LinksPage))],
  ["family", lazyPage(() => import("./pages/FamilyPage").then(module => module.FamilyPage))],
  ["site", lazyPage(() => import("./pages/SiteSettingsPage").then(module => module.SiteSettingsPage))],
  ["home", lazyPage(() => import("./pages/HomeSectionsPage").then(module => module.HomeSectionsPage))],
]);

function adminPage() {
  const page = window.location.hash.slice(1);
  if (pages.has(page) || page === "new" ||
      (page.startsWith("edit/") && isId(Number(page.slice(5))))) return page;
  return "articles";
}

function AdminPages() {
  const [{ page, articlePage }, setRoute] = useState(() => ({ page: adminPage(), articlePage: 1 }));
  useEffect(() => {
    const update = () => {
      const page = adminPage();
      setRoute((current) => current.page === page ? current : { page, articlePage: 1 });
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  function goToArticlePage(page: string, articlePage: number) {
    setRoute({ page, articlePage });
    window.location.hash = page;
  }
  const Page = pages.get(page);
  const editing = page.startsWith("edit/");
  return (
    <AdminWorkspace page={page}>
      <Suspense key={page} fallback={<LoadingState />}>
        {editing || page === "new" ? (
          <ArticleEditor id={editing ? Number(page.slice(5)) : undefined}
            onSaved={() => goToArticlePage("articles", articlePage)} />
        ) : Page ? (
          <Page />
        ) : (
          <ArticleListPage initialPage={articlePage}
            onEdit={(id, currentPage) => goToArticlePage('edit/' + id, currentPage)} />
        )}
      </Suspense>
    </AdminWorkspace>
  );
}

const XcssAdminApp = createXcssAdminApplication({
  product: { name: "blog" },
  client: createAdministratorApiClient({ fetchImpl: fetchJsonResponse }),
  workspace: { fontFamily: "var(--blog-font-ui)" },
  navigation: [],
  loginLandingHref: languageHref("/admin#articles"),
  routes: (
    <div
      style={{ display: "contents" }}
      onInvalidCapture={localizeValidation}
      onInputCapture={clearValidation}
      onChangeCapture={clearValidation}
    >
      <AdminPages />
    </div>
  ),
});

export default function AdminApp() {
  return (
    <div ref={observeAdminLogin} className="xocs-admin-app" data-xcss-scope="">
      <XcssAdminApp />
    </div>
  );
}
