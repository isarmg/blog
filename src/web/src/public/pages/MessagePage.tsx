import { mediaBackground } from "../../shared/site-media";
import { isWallPost, isWallPosts, type WallPost } from "../../api/contracts";
import { publicErrorMessage, request } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useId, useRef, useState, type FormEvent } from "react";
import { PublicChrome, useSiteInfo } from "../PublicChrome";
import { PublicComments } from "../PublicComments";
import { appendUnseenById } from "../append-unseen";
import { BrowseError } from "../BrowsePager";
import { useBrowseData } from "../browse";
import { safeHttpUrl } from "../http-url";
import { exceedsCharacterLimit, normalizeText } from "../text-input";
import { publicCorner } from "../public-corners";

const messageCharacterLimit = 60;

function MessageComposer({ wallError, retryWall, onPublished }: {
  wallError: string;
  retryWall: () => void;
  onPublished: (saved: WallPost) => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editor = useRef<HTMLInputElement>(null);
  const message = normalizeText(draft);
  const tooLong = exceedsCharacterLimit(message, messageCharacterLimit);
  const lengthMessageId = useId();

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!message || tooLong || busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const saved = await request("/api/v1/tree-hole/guest", isWallPost, {
        method: "POST",
        body: JSON.stringify({ message }),
      });
      onPublished(saved);
      const input = editor.current;
      if (input?.value === draft && form.contains(document.activeElement)) {
        input.focus({ preventScroll: true });
      }
      setDraft((current) => (current === draft ? "" : current));
    } catch (reason) {
      setError(publicErrorMessage(reason, t("发送失败", "Unable to send")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="message-form-wrap">
      <h1>{t("弹幕", "Message wall")}</h1>
      <form ref={publicCorner.panel} onSubmit={(event) => void publish(event)}>
        <input
          ref={editor}
          aria-label={t("发送弹幕", "Send a message")}
          aria-invalid={tooLong || undefined}
          aria-describedby={tooLong ? lengthMessageId : undefined}
          maxLength={2 * messageCharacterLimit}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t("留下点什么啦～", "Leave a message…")}
        />
        <button
          ref={publicCorner.control}
          type="submit"
          disabled={!message || tooLong}
          aria-disabled={busy || undefined}
          tabIndex={busy ? -1 : undefined}
        >
          {busy ? t("发射中…", "Sending…") : t("发射", "Send")}
        </button>
      </form>
      {tooLong && (
        <p id={lengthMessageId} role="status">
          {t("弹幕最多 {0} 字。", "Messages can be at most {0} characters.", [messageCharacterLimit])}
        </p>
      )}
      <p className="message-anonymous">
        {t(
          "弹幕将匿名发布，无需登录。",
          "Messages are posted anonymously. No account is needed.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      <BrowseError error={wallError} onRetry={retryWall} />
    </div>
  );
}

export function MessagePage() {
  const site = useSiteInfo();
  const wall = useBrowseData("/api/v1/tree-hole", isWallPosts, t("留言加载失败", "Unable to load messages"));
  const [published, setPublished] = useState<WallPost[]>([]);
  const items = appendUnseenById(published, wall.value ?? []);

  function prependMessage(saved: WallPost) {
    setPublished((current) => [
      saved,
      ...current.filter((item) => item.id !== saved.id),
    ]);
  }

  const background = mediaBackground(site?.media.guestbook_background);
  return (
    <PublicChrome site={site} plainHeader title={t("留言板", "Message board")}>
      <div className="message-page">
        <section className="message-hero" data-public-cover={background ? "" : undefined} style={background}>
          <div
            className="message-barrage"
            aria-label={t("留言弹幕", "Message wall")}
          >
            {items.map((item, index) => {
              const avatar = safeHttpUrl(item.avatar);
              return (
                <div
                  key={item.id}
                  className="message-barrage-item"
                  style={{
                    animationDelay: `${-(index % 10) * 2.3}s`,
                    top: `${8 + (index % 7) * 12}%`,
                  }}
                >
                  {avatar && <img src={avatar} alt="" />}
                  <span>{item.message}</span>
                </div>
              );
            })}
          </div>
          <MessageComposer wallError={wall.error} retryWall={wall.retry} onPublished={prependMessage} />
        </section>
        <div className="message-comment-wrap">
          <PublicComments kind="message" />
        </div>
      </div>
    </PublicChrome>
  );
}
