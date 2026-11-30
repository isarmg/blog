import type { ComponentType } from "react";

const loadHome = () => import("./pages/HomePage").then(module => module.HomePage);

const pages = new Map<string, () => Promise<ComponentType>>([
  ["/", loadHome],
  ["/jotting", () => import("./pages/JournalPage").then(module => module.JournalPage)],
  ["/menory", () => import("./pages/JourneyPage").then(module => module.JourneyPage)],
  ["/message", () => import("./pages/MessagePage").then(module => module.MessagePage)],
  ["/favorite", () => import("./pages/ToolboxPage").then(module => module.ToolboxPage)],
  ["/travel", () => import("./pages/PhotosPage").then(module => module.PhotosPage)],
  ["/love", () => import("./pages/LovePage").then(module => module.LovePage)],
  ["/sort", () => import("./pages/CategoriesPage").then(module => module.CategoriesPage)],
  ["/search", () => import("./pages/SearchPage").then(module => module.SearchPage)],
  ["/letter", () => import("./pages/LetterPage").then(module => module.LetterPage)],
]);

export function loadPublicPage(pathname: string): Promise<ComponentType> {
  const article = /^\/article\/([^/]+)$/.exec(pathname);
  if (article) {
    const id = article[1];
    return /^\d+$/.test(id)
      ? import("./article/ArticlePage").then(module => module.createArticlePage(id))
      : loadHome();
  }
  return pages.get(pathname)?.() ?? import("./pages/NotFoundPage").then(module => module.NotFoundPage);
}
