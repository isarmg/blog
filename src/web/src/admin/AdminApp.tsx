import "../styles/shared";
import "../styles/admin.css";
import { fetchJsonResponse } from "../api/client";
import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import { createAdministratorApiClient } from "@xcss/web/admin-web";
import { createXcssAdminApplication, AccountPage } from "@xcss/web/admin-shell";
import { ErrorState, LoadingState } from "@xcss/web/admin-ui";
import { t } from "@xcss/web/admin-ui/i18n";
import { AdminWorkspace } from "./AdminLayout";
import { clearValidation, languageHref, localizeValidation } from "../shared/language";
import { HomeSectionsPage } from "./pages/HomeSectionsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { CommentsPage } from "./pages/CommentsPage";
import { SiteSettingsPage } from "./pages/SiteSettingsPage";
import { LabelsPage } from "./pages/LabelsPage";
import { ResourcesPage } from "./pages/ResourcesPage";
import { LinksPage } from "./pages/LinksPage";
import { TreeHolePage } from "./pages/TreeHolePage";
import { NotesPage } from "./pages/NotesPage";
import { LetterPage } from "./pages/LetterPage";
import { FamilyPage } from "./pages/FamilyPage";
import { CategoriesPage } from "./pages/CategoriesPage";
import { ArticleListPage } from "./articles/ArticleListPage";

const ArticleEditor = lazy(() => import("./articles/ArticleEditor").then(
  module => ({ default: module.ArticleEditor }),
  () => ({ default: ArticleEditorLoadError }),
));

function ArticleEditorLoadError() {
  return (
    <ErrorState onRetry={() => window.location.reload()} retryLabel={t("重新加载页面", "Reload page")}>
      {t("文章编辑器加载失败", "Unable to load the article editor")}
    </ErrorState>
  );
}

const pages = new Map<string, ComponentType>([
  ["account", AccountPage],
  ["dashboard", DashboardPage],
  ["articles", ArticleListPage],
  ["categories", CategoriesPage],
  ["labels", LabelsPage],
  ["notes", NotesPage],
  ["letter", LetterPage],
  ["comments", CommentsPage],
  ["tree-hole", TreeHolePage],
  ["resources", ResourcesPage],
  ["links", LinksPage],
  ["family", FamilyPage],
  ["site", SiteSettingsPage],
  ["home", HomeSectionsPage],
]);

function AdminPages() {
  const [page, setPage] = useState(
    () => window.location.hash.slice(1) || "articles",
  );
  useEffect(() => {
    const update = () => setPage(window.location.hash.slice(1) || "articles");
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const Page = pages.get(page) ?? ArticleListPage;
  const editing = page.startsWith("edit/");
  return (
    <AdminWorkspace page={page}>
      {editing || page === "new" ? (
        <Suspense fallback={<LoadingState />}>
          <ArticleEditor key={page} id={editing ? Number(page.slice(5)) : undefined} />
        </Suspense>
      ) : (
        <Page />
      )}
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
    <div className="xocs-admin-app" data-xcss-scope="">
      <XcssAdminApp />
    </div>
  );
}
