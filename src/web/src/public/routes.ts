import type { ComponentType } from "react";

const pages = new Map<string, () => Promise<ComponentType>>([
  ["/", () => import("./pages/HomePage").then(module => module.HomePage)],
  ["/jotting", () => import("./pages/JournalPage").then(module => module.JournalPage)],
  ["/menory", () => import("./pages/JourneyPage").then(module => module.JourneyPage)],
  ["/message", () => import("./pages/GuestbookPage").then(module => module.GuestbookPage)],
  ["/favorite", () => import("./pages/ToolboxPage").then(module => module.ToolboxPage)],
  ["/travel", () => import("./pages/PhotosPage").then(module => module.PhotosPage)],
  ["/love", () => import("./pages/LovePage").then(module => module.LovePage)],
  ["/sort", () => import("./pages/CategoriesPage").then(module => module.CategoriesPage)],
  ["/search", () => import("./pages/SearchPage").then(module => module.SearchPage)],
  ["/letter", () => import("./pages/LetterPage").then(module => module.LetterPage)],
]);

export function loadPublicPage(pathname: string): Promise<ComponentType> {
  const article = /^\/article\/(\d+)$/.exec(pathname);
  if (article) {
    return import("./article/ArticlePage").then(module => module.createArticlePage(article[1]));
  }
  return pages.get(pathname)?.() ?? import("./pages/NotFoundPage").then(module => module.NotFoundPage);
}
