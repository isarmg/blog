import {
  hasNullableStrings,
  isCount,
  isFamily,
  isFlag,
  isId,
  isInteger,
  isLetter,
  isLink,
  isNewsEntry,
  isNote,
  isNullableId,
  isRecord,
  isSiteInfo,
  isWallPost,
  pageOf,
  type Family,
  type Link,
  type PublicLetter,
  type SiteInfo,
} from "./contracts";

export type ArticleInput = {
  article_title: string;
  article_content: string;
  article_cover: string | null;
  video_url: string | null;
  sort_id: number;
  label_id: number;
  view_status: boolean;
  recommend_status: boolean;
  comment_status: boolean;
  password: string | null;
  tips: string | null;
};

export type Comment = {
  id: number;
  source: number;
  comment_type: string | null;
  user_id: number | null;
  username: string | null;
  comment_content: string;
  create_time: string | null;
};
export type Resource = {
  id: number;
  original_name: string | null;
  path: string | null;
  resource_type: string | null;
  size: number | null;
  status: number | null;
  create_time: string | null;
};
export type Statistics = {
  articles: number;
  comments: number;
  members: number;
  categories: number;
};
export type AdminLink = Link & {
  status: number | null;
};
export type AdminFamily = Family & {
  status: number | null;
};
export type UploadedImage = {
  id: number;
  path: string;
  mime_type: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  size: number;
};
export type AdminSite = SiteInfo & { author_name: string };
export type AdminLetter = PublicLetter & { is_public: boolean };

const isNullableInteger = (value: unknown) => value === null || isInteger(value);

export const isComment = (value: unknown): value is Comment =>
  isRecord(value) &&
  isId(value.id) &&
  isCount(value.source) &&
  isNullableId(value.user_id) &&
  typeof value.comment_content === "string" &&
  hasNullableStrings(value, ["comment_type", "username", "create_time"]);
export const isResource = (value: unknown): value is Resource =>
  isRecord(value) &&
  isId(value.id) &&
  (value.size === null || isCount(value.size)) &&
  isNullableInteger(value.status) &&
  hasNullableStrings(value, ["original_name", "path", "resource_type", "create_time"]);
export const isAdminLink = (value: unknown): value is AdminLink =>
  isLink(value) && "status" in value && (value.status === null || isFlag(value.status));
export const isAdminFamily = (value: unknown): value is AdminFamily =>
  isFamily(value) && "status" in value && (value.status === null || isFlag(value.status));
export const isStatistics = (value: unknown): value is Statistics =>
  isRecord(value) &&
  ["articles", "comments", "members", "categories"].every((key) =>
    isCount(value[key]),
  );
export const isDeleted = (value: unknown): value is { deleted: true } =>
  isRecord(value) && value.deleted === true;
export const isUploadedImage = (value: unknown): value is UploadedImage =>
  isRecord(value) &&
  isId(value.id) &&
  typeof value.path === "string" &&
  /^\/media\/[a-f0-9]{64}\.(?:png|jpg|gif|webp)$/.test(value.path) &&
  typeof value.mime_type === "string" &&
  ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(
    value.mime_type,
  ) &&
  isCount(value.size) &&
  value.size > 0 &&
  value.size <= 10 * 1024 * 1024;
export const isCommentPage = pageOf(isComment),
  isResourcePage = pageOf(isResource),
  isLinksPage = pageOf(isAdminLink),
  isTreePage = pageOf(isWallPost),
  isNotesPage = pageOf(isNote);
export const isSite = (value: unknown): value is AdminSite =>
  isSiteInfo(value) && "author_name" in value && typeof value.author_name === "string";
export const isAdminLetter = (value: unknown): value is AdminLetter =>
  isLetter(value) && "is_public" in value && typeof value.is_public === "boolean";
export const isNewsPage = pageOf(isNewsEntry);
