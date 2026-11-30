import { t } from "@xcss/web/admin-ui/i18n";
import { useCallback, useLayoutEffect, useRef } from "react";
import { request } from "../api/client";
import { isLinkPage, type Link } from "../api/contracts";
import { safeImageUrl, type ImagePreview } from "../shared/MediaPreview";

export type PhotoItem = Pick<Link, "id" | "title" | "classify" | "cover" | "create_time">;

export type PhotoPageSummary = { total: number; hasMore: boolean };

export async function readPhotoPage(page: number, classify: string, signal: AbortSignal) {
  const filter = classify ? `&classify=${encodeURIComponent(classify)}` : "";
  const { items, total, page: receivedPage, size } = await request(
    `/api/v1/links/page?kind=lovePhoto&page=${page}&size=12${filter}`,
    isLinkPage,
    { signal },
  );
  return {
    items,
    // A short page ends the collection even if the total is stale.
    summary: { total, hasMore: items.length === size && receivedPage * size < total },
  };
}

export function mergePhotoPage(current: PhotoItem[], incoming: PhotoItem[], page: number) {
  if (page === 1) return incoming;
  // New uploads can shift an already displayed photo onto the next page.
  const additions = incoming.filter((item) => !current.some((photo) => photo.id === item.id));
  return [...current, ...additions];
}

export function usePhotoPageFocus(result: object | null) {
  const pageAction = useRef<HTMLButtonElement>(null);
  const endMessage = useRef<HTMLParagraphElement>(null);
  const actionHadFocus = useRef(false);
  const recordPageActionFocus = useCallback(() => {
    actionHadFocus.current = pageAction.current !== null && document.activeElement === pageAction.current;
  }, []);

  useLayoutEffect(() => {
    if (!actionHadFocus.current) return;
    actionHadFocus.current = false;
    const focused = document.activeElement;
    if (focused === document.body) {
      endMessage.current?.focus();
    } else if (focused === pageAction.current && focused?.matches(":focus-visible")) {
      focused.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [result]);

  return { pageAction, endMessage, recordPageActionFocus };
}

export function PhotoGrid({
  items,
  onPreview,
}: {
  items: PhotoItem[];
  onPreview: (preview: ImagePreview) => void;
}) {
  return (
    <div className="travel-grid">
      {items.map((item) => {
        const cover = safeImageUrl(item.cover);
        const title =
          item.title || item.classify || t("相册照片", "Album photo");
        return (
          <button
            className="travel-photo-card"
            type="button"
            key={item.id}
            disabled={!cover}
            aria-label={t("查看照片：{0}", "View photo: {0}", [title])}
            onClick={() => {
              if (cover) onPreview({ src: cover, alt: title });
            }}
          >
            <span className="travel-photo-image">
              {cover ? (
                <img src={cover} alt="" loading="lazy" decoding="async" />
              ) : (
                <span>{t("记录美好瞬间", "Capture beautiful moments")}</span>
              )}
            </span>
            <span className="travel-photo-body">
              <strong>{title}</strong>
              <small>
                {t("日期（UTC）：", "Date (UTC): ")}
                {item.create_time?.slice(0, 10) || t("最近", "Recently")}
              </small>
            </span>
          </button>
        );
      })}
      {items.length === 0 && (
        <div className="travel-photo-empty public-empty-state">
          <span aria-hidden="true">▧</span>
          <h3>{t("这一组还没有照片", "No photos in this collection yet")}</h3>
          <p>
            {t(
              "切换其它相册，或稍后回来看看新的回忆。",
              "Try another collection, or come back for new memories.",
            )}
          </p>
        </div>
      )}
    </div>
  );
}
