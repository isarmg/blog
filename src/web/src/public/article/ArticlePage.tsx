import { isApiClientError } from "@xcss/web/http-client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { publicErrorMessage, request } from "../../api/client";
import { isArticle, isArticleAccess, type Article } from "../../api/contracts";
import { PublicChrome } from "../PublicChrome";
import { ReadingArticle } from "./ReadingArticle";

type ReadStep = "detail" | "access";
type ArticleView =
  | { kind: "loading" }
  | { kind: "article"; article: Article; focusAfterUnlock?: boolean }
  | { kind: "password"; tips: string | null }
  | { kind: "failure"; message: string; retry: ReadStep };

export function ArticlePage({ articleId }: { articleId: string }) {
  const path = `/api/v1/articles/${articleId}`;
  const [view, setView] = useState<ArticleView>({ kind: "loading" });
  const [attempt, setAttempt] = useState<{ step: ReadStep }>({ step: "detail" });
  const [password, setPassword] = useState("");
  const [unlockFailure, setUnlockFailure] = useState("");
  const unlocking = useRef<AbortController | null>(null);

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
      setUnlockFailure("");
      setPassword("");
    } catch (reason) {
      if (!controller.signal.aborted)
        setUnlockFailure(
          isApiClientError(reason) && [401, 403, 404].includes(reason.status)
            ? t("访问密码错误或文章不可用", "Incorrect password or article unavailable")
            : publicErrorMessage(reason),
        );
    } finally {
      if (unlocking.current === controller) unlocking.current = null;
    }
  }

  const article = view.kind === "article" ? view.article : null;
  return (
    <PublicChrome
      title={article?.article_title || t("文章", "Articles")}
      cover={article?.article_cover}
      articleMeta={article ? {
        author: article.username,
        date: article.create_time,
        views: article.view_count,
        comments: article.comment_count,
        likes: article.like_count,
      } : null}
    >
      {unlockFailure && <p role="alert">{unlockFailure}</p>}
      {view.kind === "failure" && (
        <p role="alert">
          {view.message}{" "}
          <button type="button" onClick={() => {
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
        <form className="reading-card password-form" onSubmit={(event) => void unlock(event)}>
          <h2>{t("这篇文章需要访问密码", "This article requires an access password")}</h2>
          {view.tips && <p>{view.tips}</p>}
          <label>
            {t("访问密码", "Access password")}
            <input
              type="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button type="submit">{t("阅读文章", "Read article")}</button>
        </form>
      )}
      {view.kind === "article" && <ReadingArticle article={view.article} focusAfterUnlock={view.focusAfterUnlock} />}
    </PublicChrome>
  );
}
