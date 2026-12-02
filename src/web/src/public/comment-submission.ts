import { isId, isNullableId, isRecord } from "../api/contracts";
import { exceedsCharacterLimit, normalizeText } from "../shared/text-input";

export type CommentSubmission = {
  request_id: string;
  content: string;
  parent_comment_id: number | null;
  article_id?: number;
};
export const commentCharacterLimit = 1_024;
const requestId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const submissionKey = (path: string, articleId?: number) =>
  `blog.comment-submission:${path}:${articleId ?? 0}`;

export function loadSubmission(key: string, expectedArticle?: number): {
  submission: CommentSubmission | null;
  unreadable: boolean;
} {
  const invalid = { submission: null, unreadable: true };
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return { submission: null, unreadable: false };
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value) ||
      Object.keys(value).some(field => !["request_id", "content", "parent_comment_id", "article_id"].includes(field)) ||
      typeof value.request_id !== "string" ||
      !requestId.test(value.request_id) ||
      typeof value.content !== "string" ||
      !isNullableId(value.parent_comment_id)
    ) {
      return invalid;
    }
    const articleId = value.article_id;
    const matchesArticle = expectedArticle === undefined
      ? !("article_id" in value)
      : isId(articleId) && articleId === expectedArticle;
    const content = normalizeText(value.content);
    if (!matchesArticle || !content || exceedsCharacterLimit(content, commentCharacterLimit)) return invalid;
    return {
      submission: {
        request_id: value.request_id,
        content: value.content,
        parent_comment_id: value.parent_comment_id,
        ...(expectedArticle === undefined ? {} : { article_id: expectedArticle }),
      },
      unreadable: false,
    };
  } catch {
    return invalid;
  }
}

export function saveSubmission(
  key: string,
  submission: CommentSubmission,
): void {
  sessionStorage.setItem(key, JSON.stringify(submission));
}
export function clearSubmission(key: string): void {
  sessionStorage.removeItem(key);
}
