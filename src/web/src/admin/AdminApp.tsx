import "../styles/shared";
import "../styles/admin.css";
import { fetchJsonResponse } from "../api/client";
import { isId } from "../api/contracts";
import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import { createAdministratorApiClient } from "@xcss/web/admin-web";
import { createXcssAdminApplication, AccountPage } from "@xcss/web/admin-shell";
import { ErrorState, LoadingState } from "@xcss/web/admin-ui";
import { t } from "@xcss/web/admin-ui/i18n";
import { AdminWorkspace } from "./AdminWorkspace";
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

const adminPagesByRoute = new Map<string, ComponentType>([
  ["account", AccountPage],
  ["dashboard", DashboardPage],
  ["categories", lazyPage(() => import("./pages/CategoriesPage").then(module => module.CategoriesPage))],
  ["labels", lazyPage(() => import("./pages/LabelsPage").then(module => module.LabelsPage))],
  ["notes", lazyPage(() => import("./pages/NotesPage").then(module => module.NotesPage))],
  ["letter", lazyPage(() => import("./pages/LetterPage").then(module => module.LetterPage))],
  ["comments", lazyPage(() => import("./pages/CommentsPage").then(module => module.CommentsPage))],
  ["tree-hole", lazyPage(() => import("./pages/GuestbookModerationPage").then(module => module.GuestbookModerationPage))],
  ["resources", lazyPage(() => import("./pages/MediaFilesPage").then(module => module.MediaFilesPage))],
  ["links", lazyPage(() => import("./pages/LinksPage").then(module => module.LinksPage))],
  ["family", lazyPage(() => import("./pages/LoveJournalPage").then(module => module.LoveJournalPage))],
  ["site", lazyPage(() => import("./pages/SiteSettingsPage").then(module => module.SiteSettingsPage))],
  ["home", lazyPage(() => import("./pages/HomeSectionsPage").then(module => module.HomeSectionsPage))],
]);

function readAdminRoute() {
  const route = window.location.hash.slice(1);
  if (adminPagesByRoute.has(route) || route === "new" ||
      (route.startsWith("edit/") && isId(Number(route.slice(5))))) return route;
  return "articles";
}

function AdminPages() {
  const [{ route, articleListPage }, setRoute] = useState(() => ({ route: readAdminRoute(), articleListPage: 1 }));
  useEffect(() => {
    const syncRoute = () => {
      const route = readAdminRoute();
      setRoute((current) => current.route === route ? current : { route, articleListPage: 1 });
    };
    window.addEventListener("hashchange", syncRoute);
    return () => window.removeEventListener("hashchange", syncRoute);
  }, []);
  function navigateArticleRoute(route: string, articleListPage: number) {
    setRoute({ route, articleListPage });
    window.location.hash = route;
  }
  const Page = adminPagesByRoute.get(route);
  const editing = route.startsWith("edit/");
  return (
    <AdminWorkspace page={route}>
      <Suspense key={route} fallback={<LoadingState />}>
        {editing || route === "new" ? (
          <ArticleEditor id={editing ? Number(route.slice(5)) : undefined}
            onSaved={() => navigateArticleRoute("articles", articleListPage)} />
        ) : Page ? (
          <Page />
        ) : (
          <ArticleListPage initialPage={articleListPage}
            onEdit={(articleId, currentPage) => navigateArticleRoute('edit/' + articleId, currentPage)} />
        )}
      </Suspense>
    </AdminWorkspace>
  );
}

const AdminSessionShell = createXcssAdminApplication({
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
    <div ref={observeAdminLogin} className="admin-application" data-xcss-scope="">
      <AdminSessionShell />
    </div>
  );
}
