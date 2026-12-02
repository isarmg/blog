import type { ComponentType } from "react";

type PublicRoute = {
  path: string;
  load: () => Promise<ComponentType>;
  menuLabel?: readonly [chinese: string, english: string];
};

const routes: PublicRoute[] = [
  { path: "/", menuLabel: ["首页", "Home"], load: () => import("./pages/HomePage").then(module => module.HomePage) },
  { path: "/love", menuLabel: ["家", "Home and love"], load: () => import("./pages/LovePage").then(module => module.LovePage) },
  { path: "/menory", menuLabel: ["游记", "Travels"], load: () => import("./pages/JourneyPage").then(module => module.JourneyPage) },
  { path: "/jotting", menuLabel: ["随笔", "Journal"], load: () => import("./pages/JournalPage").then(module => module.JournalPage) },
  { path: "/sort", menuLabel: ["记录", "Articles"], load: () => import("./pages/CategoriesPage").then(module => module.CategoriesPage) },
  { path: "/travel", menuLabel: ["相册", "Photos"], load: () => import("./pages/PhotosPage").then(module => module.PhotosPage) },
  { path: "/favorite", menuLabel: ["百宝箱", "Toolbox"], load: () => import("./pages/ToolboxPage").then(module => module.ToolboxPage) },
  { path: "/message", menuLabel: ["留言", "Messages"], load: () => import("./pages/GuestbookPage").then(module => module.GuestbookPage) },
  { path: "/search", load: () => import("./pages/SearchPage").then(module => module.SearchPage) },
  { path: "/letter", load: () => import("./pages/LetterPage").then(module => module.LetterPage) },
];

export const publicMenu = routes.flatMap(({ path, menuLabel }) => menuLabel ? [{ path, label: menuLabel }] : []);

export function loadPublicPage(pathname: string): Promise<ComponentType> {
  const article = /^\/article\/(\d+)$/.exec(pathname);
  if (article) {
    return import("./article/ArticlePage").then(module => module.createArticlePage(article[1]));
  }
  return routes.find(({ path }) => path === pathname)?.load()
    ?? import("./pages/NotFoundPage").then(module => module.NotFoundPage);
}
