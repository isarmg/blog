import { t } from "@xcss/web/admin-ui/i18n";
import { useCallback, useLayoutEffect, useRef } from "react";
import { safeImageUrl, type ImagePreview } from "../shared/MediaPreview";

export type PhotoItem = {
  id: number;
  title: string | null;
  classify: string | null;
  cover: string | null;
  create_time: string | null;
};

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
