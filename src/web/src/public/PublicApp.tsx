import type { ComponentType } from "react";
import { t } from "@xcss/web/admin-ui/i18n";
import { languageHref } from "../shared/language";
import { PublicChrome } from "./PublicChrome";
import { ArticlePage } from "./article/ArticlePage";
import { LovePage } from "./pages/LovePage";
import { HomePage } from "./pages/HomePage";
import { JourneyPage } from "./pages/JourneyPage";
import { JournalPage } from "./pages/JournalPage";
import { MessagePage } from "./pages/MessagePage";
import { PhotosPage } from "./pages/PhotosPage";
import { ToolboxPage } from "./pages/ToolboxPage";
import { CategoriesPage } from "./pages/CategoriesPage";
import { SearchPage } from "./pages/SearchPage";
import { LetterPage } from "./pages/LetterPage";

function NotFoundPage() {
  return (
    <PublicChrome title={t("页面不存在", "Page not found")}>
      <section className="public-empty-state">
        <h2>{t("页面不存在", "Page not found")}</h2>
        <a href={languageHref("/")}>{t("返回首页", "Back to home")}</a>
      </section>
    </PublicChrome>
  );
}

const pages = new Map<string, ComponentType>([
  ["/", HomePage],
  ["/jotting", JournalPage],
  ["/menory", JourneyPage],
  ["/message", MessagePage],
  ["/favorite", ToolboxPage],
  ["/travel", PhotosPage],
  ["/love", LovePage],
  ["/sort", CategoriesPage],
  ["/search", SearchPage],
  ["/letter", LetterPage],
]);

export default function PublicApp() {
  const { pathname } = window.location;
  const articleRoute = /^\/article\/([^/]+)$/.exec(pathname);
  if (articleRoute) {
    const id = articleRoute[1];
    return /^\d+$/.test(id) ? <ArticlePage key={id} articleId={id} /> : <HomePage />;
  }
  const Page = pages.get(pathname) ?? NotFoundPage;
  return <Page />;
}
