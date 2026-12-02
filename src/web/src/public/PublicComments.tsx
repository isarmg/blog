import { requestedPage } from "../shared/page-resource";
import { formatUtcTime } from "../shared/utc-time";
import { t } from "../shared/i18n";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { publicErrorMessage, request, writeRejectionStatus } from "../api/client";
import {
  type Page,
  isPublicComment,
  isPublicCommentPage,
  type PublicComment,
} from "../api/contracts";
import {
  clearSubmission,
  commentCharacterLimit,
  loadSubmission,
  saveSubmission,
  submissionKey,
  type CommentSubmission,
} from "./comment-submission";
import { safeImageUrl } from "../shared/site-media";
import { appendUnseenById } from "./append-unseen";
import { hasMoreOnNextPage, lastPageOf } from "./browse";
import { BrowseError } from "./BrowsePager";
import { publicCorner, useCornerRef } from "./public-corners";
import { exceedsCharacterLimit, normalizeText } from "../shared/text-input";

type CommentKind = "article" | "message" | "love";
const commentPath = (kind: CommentKind) =>
  kind === "article"
    ? "/api/v1/comments"
    : kind === "love"
      ? "/api/v1/love-comments"
      : "/api/v1/message-comments";
const commenter = (item: PublicComment) =>
  item.username || t("匿名访客", "Anonymous guest");

function CommentEntry({
  item,
  onReply,
}: {
  item: PublicComment;
  onReply: (item: PublicComment) => void;
}) {
  const avatar = safeImageUrl(item.avatar);
  return (
    <article className="public-comment">
      <div className="public-comment-head">
        {avatar && <img src={avatar} alt="" />}
        <div>
          <strong>{commenter(item)}</strong>
          <small>
            {formatUtcTime(item.create_time) || t("最近", "Recently")}
          </small>
        </div>
      </div>
      <p>
        {item.parent_username && (
          <span className="comment-mention">@{item.parent_username} </span>
        )}
        {item.comment_content}
      </p>
      <div className="comment-actions">
        <button type="button" onClick={() => onReply(item)}>
          {t("回复", "Reply")}
        </button>
      </div>
    </article>
  );
}

function CommentReplies({
  path,
  onReply,
}: {
  path: string;
  onReply: (item: PublicComment) => void;
}) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Page<PublicComment> | null>(null);
  const [items, setItems] = useState<PublicComment[]>([]);
  const [failure, setFailure] = useState("");
  const [keepExpansionFocus, setKeepExpansionFocus] = useState(false);
  const [busy, setBusy] = useState(false),
    [attempt, setAttempt] = useState(0);
  const loading = useRef(false),
    loadedPage = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    loading.current = true;
    setBusy(true);
    setFailure("");
    void request(
      `${path}?page=${page}&size=5`,
      requestedPage(isPublicCommentPage, page, 5),
      { signal: controller.signal },
    )
      .then((value) => {
        if (!controller.signal.aborted) {
          loadedPage.current = page;
          setResult(value);
          setItems((current) => page === 1 ? value.items : appendUnseenById(current, value.items));
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setFailure(
            publicErrorMessage(
              reason,
              t("回复加载失败", "Unable to load replies"),
            ),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          loading.current = false;
          setBusy(false);
        }
      });
    return () => controller.abort();
  }, [path, page, attempt]);
  function loadMore() {
    if (loading.current) return;
    loading.current = true;
    setBusy(true);
    setPage(loadedPage.current + 1);
    setAttempt((value) => value + 1);
  }
  const hasMore = result !== null && hasMoreOnNextPage(result) && items.length < result.total;
  return (
    <div className="comment-replies">
      <BrowseError error={failure} disabled={busy} onRetry={loadMore} />
      {items.map((item) => (
        <CommentEntry key={item.id} item={item} onReply={onReply} />
      ))}
      {result && (hasMore || keepExpansionFocus) && (
        <button
          type="button"
          className="comment-more"
          aria-disabled={busy || !hasMore}
          tabIndex={busy || !hasMore ? -1 : undefined}
          onClick={(event) => {
            if (!hasMore || loading.current) return;
            setKeepExpansionFocus(event.detail === 0 && event.currentTarget.matches(":focus-visible"));
            loadMore();
          }}
          onBlur={() => setKeepExpansionFocus(false)}
        >
          {hasMore
            ? t("展开剩余 {0} 条回复", "Show {0} more replies", [result.total - items.length])
            : t("已显示全部回复", "All replies shown")}
        </button>
      )}
    </div>
  );
}

type CommentProps = { articleId?: number; kind?: CommentKind; title?: string };

const CommentList = memo(function CommentList({ comments, path, onReply }: {
  comments: Page<PublicComment>;
  path: string;
  onReply: (item: PublicComment) => void;
}) {
  if (comments.items.length === 0) {
    return <p className="muted">{t("还没有评论。", "No comments yet.")}</p>;
  }
  return comments.items.map((item) => (
    <div className="comment-floor" key={item.id}>
      <CommentEntry item={item} onReply={onReply} />
      {item.reply_count > 0 && (
        <CommentReplies
          key={item.reply_count}
          path={`${path}/${item.id}/replies`}
          onReply={onReply}
        />
      )}
    </div>
  ));
});

export function PublicComments(props: CommentProps) {
  return (
    <CommentThread
      key={`${props.kind ?? "article"}:${props.articleId ?? 0}`}
      {...props}
    />
  );
}

function CommentThread({
  articleId,
  kind = "article",
  title,
}: CommentProps) {
  const path = commentPath(kind);
  const storageKey = submissionKey(path, articleId);
  const [saved] = useState(() => loadSubmission(storageKey, kind === "article" ? articleId : undefined));
  const [pending, setPending] = useState<CommentSubmission | null>(
    saved.submission,
  );
  const [storageFailure, setStorageFailure] = useState(saved.unreadable);
  const submitting = useRef(false);
  const pendingRef = useRef(saved.submission);
  const editor = useRef<HTMLTextAreaElement>(null);
  const editorRef = useCornerRef("control", editor);
  const restoreEditorAfterClear = useRef(false);
  const [comments, setComments] = useState<Page<PublicComment> | null>(null);
  const [draft, setDraft] = useState(saved.submission?.content ?? ""),
    [replyTo, setReplyTo] = useState<PublicComment | null>(null);
  const content = normalizeText(draft);
  const tooLong = exceedsCharacterLimit(content, commentCharacterLimit);
  const lengthMessageId = useId();
  const [failure, setFailure] = useState(""),
    [feedback, setFeedback] = useState("");
  const [loadFailure, setLoadFailure] = useState(""),
    [loading, setLoading] = useState(true),
    [loadAttempt, setLoadAttempt] = useState(0);
  const [page, setPage] = useState(1),
    [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!restoreEditorAfterClear.current) return;
    restoreEditorAfterClear.current = false;
    if (document.activeElement === document.body) editor.current?.focus();
  }, [pending, storageFailure]);
  useEffect(() => {
    const controller = new AbortController();
    const filter = kind === "article" ? `&article_id=${articleId}` : "";
    setLoading(true);
    setLoadFailure("");
    void request(`${path}?page=${page}&size=10${filter}`, requestedPage(isPublicCommentPage, page, 10), {
      signal: controller.signal,
    })
      .then((value) => {
        if (controller.signal.aborted) return;
        const lastPage = lastPageOf(value);
        if (value.items.length === 0 && page > lastPage) {
          setComments(null);
          setPage(lastPage);
          return;
        }
        setComments(value);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setLoadFailure(
            publicErrorMessage(
              reason,
              t("评论加载失败", "Unable to load comments"),
            ),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [articleId, kind, path, page, loadAttempt]);
  async function post(event: FormEvent) {
    event.preventDefault();
    if (
      submitting.current ||
      storageFailure ||
      (!pendingRef.current && (!content || tooLong))
    )
      return;
    submitting.current = true;
    setBusy(true);
    setFailure("");
    setFeedback("");
    const retry = pendingRef.current !== null;
    try {
      const submission = pendingRef.current ?? {
        request_id: crypto.randomUUID(),
        ...(kind === "article" ? { article_id: articleId } : {}),
        content,
        parent_comment_id: replyTo?.id ?? null,
      };
      // Persist before sending. An unknown result keeps this exact identity and
      // payload across retries and reloads in this tab; edits cannot replace it.
      try {
        saveSubmission(storageKey, submission);
      } catch {
        setStorageFailure(true);
        return;
      }
      pendingRef.current = submission;
      setPending(submission);
      await request(
        path,
        (value): value is PublicComment =>
          isPublicComment(value) &&
          value.comment_content === normalizeText(submission.content),
        { method: "POST", body: JSON.stringify(submission) },
      );
      try {
        clearSubmission(storageKey);
      } catch {
        setStorageFailure(true);
      }
      pendingRef.current = null;
      setPending(null);
      setDraft("");
      setReplyTo(null);
      setPage(1);
      setLoadAttempt((value) => value + 1);
      setFeedback(t("评论已发表。", "Your comment has been posted."));
    } catch (reason) {
      if (!retry && writeRejectionStatus(reason) !== undefined) {
        try {
          clearSubmission(storageKey);
        } catch {
          setStorageFailure(true);
        }
        pendingRef.current = null;
        setPending(null);
        setFailure(publicErrorMessage(reason));
      } else {
        setFailure(
          t(
            "评论提交结果尚未确认。请确认原提交；重试会使用同一请求，不会重复发表。",
            "Your comment submission is not yet confirmed. Confirm the original submission; retrying uses the same request and will not post it twice.",
          ),
        );
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function abandon(event: MouseEvent<HTMLButtonElement>) {
    // Keyboard activation has no click count, even when the button already has focus.
    const restoreEditor = event.detail === 0 && document.activeElement === event.currentTarget;
    if (
      busy ||
      !window.confirm(
        t(
          "这条评论可能已经发表。请先检查评论列表；确定放弃确认原提交并清空草稿？",
          "This comment may already be posted. Check the comments first. Stop confirming this submission and clear its draft?",
        ),
      )
    )
      return;
    try {
      clearSubmission(storageKey);
    } catch {
      setStorageFailure(true);
      return;
    }
    restoreEditorAfterClear.current = restoreEditor;
    pendingRef.current = null;
    setPending(null);
    setDraft("");
    setReplyTo(null);
    setFailure("");
    setStorageFailure(false);
  }
  const chooseReply = useCallback((item: PublicComment | null) => {
    if (busy || pending || (item && storageFailure)) return;
    setReplyTo(item);
    editor.current?.focus();
  }, [busy, pending, storageFailure]);
  const visibleComments = comments?.page === page ? comments : null;
  return (
    <section className="article-comments" ref={kind === "message" ? publicCorner.card : undefined}>
      <h3>
        {title || t("评论", "Comments")}{" "}
        <span className="comment-count">
          {t("{0} 条评论", comments?.total === 1 ? "{0} comment" : "{0} comments", [comments?.total ?? 0])}
        </span>
      </h3>
      {failure && <p role="alert">{failure}</p>}
      <BrowseError error={loadFailure} disabled={loading} onRetry={() => setLoadAttempt((value) => value + 1)} />
      {loading && <p role="status">{t("评论加载中…", "Loading comments…")}</p>}
      {storageFailure && (
        <p role="alert">
          {t(
            "无法读取或保存待确认的提交。请先检查评论，再清除待确认状态；当前不会发送新评论。",
            "The pending submission could not be read or saved. Check the comments before clearing it. No new comment will be sent.",
          )}
        </p>
      )}
      {pending && !failure && (
        <p role="status">
          {t(
            "有一条评论等待确认，请继续确认原提交。",
            "A comment is awaiting confirmation. Continue confirming the original submission.",
          )}
        </p>
      )}
      {visibleComments && (
        <CommentList comments={visibleComments} path={path} onReply={chooseReply} />
      )}
      {comments && (comments.total > comments.size || page > 1) && (
        <nav className="pager" aria-label={t("评论分页", "Comment pages")}>
          <button
            type="button"
            ref={publicCorner.control}
            disabled={busy || page <= 1}
            onClick={() => setPage((value) => value - 1)}
          >
            {t("上一页", "Previous page")}
          </button>
          <span>{t("第 {0} 页", "Page {0}", [page])}</span>
          <button
            type="button"
            ref={publicCorner.control}
            disabled={busy || page * comments.size >= comments.total}
            onClick={() => setPage((value) => value + 1)}
          >
            {t("下一页", "Next page")}
          </button>
        </nav>
      )}
      <form className="comment-form" onSubmit={(event) => void post(event)}>
        <p className="comment-identity">
          {t(
            "无需登录，以匿名访客身份发表评论。",
            "Post a comment as an anonymous guest. No account is needed.",
          )}
        </p>
        {replyTo && (
          <button
            type="button"
            className="text-action"
            disabled={busy || !!pending}
            onClick={() => chooseReply(null)}
          >
            {t("回复 {0} · 取消", "Reply to {0} · Cancel", [
              commenter(replyTo),
            ])}
          </button>
        )}
        <textarea
          ref={editorRef}
          disabled={busy || !!pending || storageFailure}
          aria-label={t("写下你的想法", "Write your thoughts")}
          aria-invalid={tooLong || undefined}
          aria-describedby={tooLong ? lengthMessageId : undefined}
          required
          maxLength={2 * commentCharacterLimit}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t("写下你的想法", "Write your thoughts")}
        />
        {tooLong && (
          <p id={lengthMessageId} role="status">
            {t("评论最多 {0} 字。", "Comments can be at most {0} characters.", [commentCharacterLimit])}
          </p>
        )}
        <button
          type="submit"
          ref={publicCorner.control}
          disabled={
            storageFailure ||
            (!pending && (!content || tooLong))
          }
          aria-disabled={busy || undefined}
          tabIndex={busy ? -1 : undefined}
        >
          {busy
            ? t("发表中…", "Posting…")
            : pending
              ? t("确认原提交", "Confirm original submission")
              : t("匿名发表评论", "Post anonymous comment")}
        </button>
        {(pending || storageFailure) && (
          <button ref={publicCorner.control} type="button" disabled={busy} onClick={abandon}>
            {t("清除待确认状态", "Clear pending submission")}
          </button>
        )}
        {feedback && <p role="status">{feedback}</p>}
      </form>
    </section>
  );
}
