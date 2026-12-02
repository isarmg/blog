import { isApiClientError } from "@xcss/web/http-client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { publicErrorMessage, request } from "../../api/client";
import { isArticle, isArticleAccess, type Article } from "../../api/contracts";
import { PublicPageLayout } from "../PublicPageLayout";
import { publicCorner, useCornerRef } from "../public-corners";
import { ReadingArticle } from "./ReadingArticle";

type ReadStep = "detail" | "access";
type ArticleView =
  | { kind: "loading" }
  | { kind: "article"; article: Article; focusAfterUnlock?: boolean }
  | { kind: "password"; tips: string | null }
  | { kind: "failure"; message: string; retry: ReadStep };

export function createArticlePage(articleId: string) {
  return function ArticleRoute() {
    return <ArticlePage articleId={articleId} />;
  };
}

function ArticlePage({ articleId }: { articleId: string }) {
  const path = `/api/v1/articles/${articleId}`;
  const [view, setView] = useState<ArticleView>({ kind: "loading" });
  const [attempt, setAttempt] = useState<{ step: ReadStep }>({ step: "detail" });
  const [password, setPassword] = useState("");
  const [unlockFailure, setUnlockFailure] = useState<{ message: string; focusFrom: Element | null } | null>(null);
  const unlocking = useRef<AbortController | null>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const passwordInputRef = useCornerRef("control", passwordInput);
  const unlockAlert = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const focusFrom = unlockFailure?.focusFrom;
    if (!focusFrom || focusFrom !== document.activeElement) return;
    passwordInput.current?.focus();
    unlockAlert.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  }, [unlockFailure]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    async function read() {
      if (attempt.step === "detail") {
        try {
          const article = await request(path, isArticle, options);
          if (!options.signal.aborted) setView({ kind: "article", article });
          return;
        } catch (reason) {
          if (options.signal.aborted) return;
          if (!isApiClientError(reason) || reason.status !== 404) {
            setView({ kind: "failure", message: publicErrorMessage(reason), retry: "detail" });
            return;
          }
        }
      }

      try {
        const access = await request(`${path}/access`, isArticleAccess, options);
        if (options.signal.aborted) return;
        setView(access.password_required
          ? { kind: "password", tips: access.tips }
          : { kind: "failure", message: t("文章加载失败", "Unable to load the article"), retry: "detail" });
      } catch (reason) {
        if (options.signal.aborted) return;
        setView(isApiClientError(reason) && reason.status === 404
          ? { kind: "failure", message: t("文章不存在", "Article not found"), retry: "detail" }
          : { kind: "failure", message: publicErrorMessage(reason), retry: "access" });
      }
    }

    void read();
    return () => {
      controller.abort();
      unlocking.current?.abort();
    };
  }, [path, attempt]);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unlocking.current) return;
    const form = event.currentTarget;
    const active = document.activeElement;
    const focusFrom = form.contains(active) && active?.matches(":focus-visible") ? active : null;
    const controller = new AbortController();
    unlocking.current = controller;
    try {
      const article = await request(`${path}/unlock`, isArticle, {
        method: "POST",
        body: JSON.stringify({ password }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setView({ kind: "article", article, focusAfterUnlock: form.contains(document.activeElement) });
      setUnlockFailure(null);
      setPassword("");
    } catch (reason) {
      if (!controller.signal.aborted) {
        const credentialFailure = isApiClientError(reason) && [401, 403, 404].includes(reason.status);
        setUnlockFailure({
          message: credentialFailure
            ? t("访问密码错误或文章不可用", "Incorrect password or article unavailable")
            : publicErrorMessage(reason),
          focusFrom: credentialFailure ? focusFrom : null,
        });
      }
    } finally {
      if (unlocking.current === controller) unlocking.current = null;
    }
  }

  const article = view.kind === "article" ? view.article : null;
  return (
    <PublicPageLayout
      title={article?.article_title || t("文章", "Articles")}
      cover={article?.article_cover}
      deferFallbackCover={view.kind === "loading"}
      articleMeta={article ? {
        author: article.username,
        date: article.create_time,
        views: article.view_count,
        comments: article.comment_count,
        likes: article.like_count,
      } : null}
    >
      {view.kind === "failure" && (
        <p role="alert">
          {view.message}{" "}
          <button ref={publicCorner.control} type="button" onClick={() => {
            setView({ kind: "loading" });
            setAttempt({ step: view.retry });
          }}>
            {t("重试", "Try again")}
          </button>
        </p>
      )}
      {view.kind === "loading" && (
        <p className="public-loading" role="status">
          {t("正在加载文章…", "Loading article…")}
        </p>
      )}
      {view.kind === "password" && (
        <form className="reading-card password-form" ref={publicCorner.card} onSubmit={(event) => void unlock(event)}>
          <h2>{t("这篇文章需要访问密码", "This article requires an access password")}</h2>
          {view.tips && <p>{view.tips}</p>}
          <label>
            {t("访问密码", "Access password")}
            <input
              ref={passwordInputRef}
              type="password"
              aria-describedby={unlockFailure ? "article-unlock-error" : undefined}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {unlockFailure && <p ref={unlockAlert} id="article-unlock-error" role="alert">{unlockFailure.message}</p>}
          <button ref={publicCorner.control} type="submit">{t("阅读文章", "Read article")}</button>
        </form>
      )}
      {view.kind === "article" && <ReadingArticle article={view.article} focusAfterUnlock={view.focusAfterUnlock} />}
    </PublicPageLayout>
  );
}
