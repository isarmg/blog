import { t } from "@xcss/web/admin-ui/i18n";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { publicErrorMessage, request } from "../api/client";
import { isLinkPage, type Link } from "../api/contracts";
import { safeImageUrl, type ImagePreview } from "../shared/MediaPreview";
import { appendUnseenById } from "./append-unseen";
import { publicCorner } from "./public-corners";

type PhotoItem = Pick<Link, "id" | "title" | "classify" | "cover" | "create_time">;

type PhotoPageSummary = { total: number; hasMore: boolean };

async function readPhotoPage(page: number, classify: string, signal: AbortSignal) {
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

function usePhotoPageFocus(result: PhotoPageSummary | null) {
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

const emptyCollection: {
  page: number;
  items: PhotoItem[];
  summary: PhotoPageSummary | null;
  allTotal: number | null;
} = {
  page: 0,
  items: [],
  summary: null,
  allTotal: null,
};

export function usePhotoPages(
  classify: string | null,
  { active = true, detailedErrors = false } = {},
) {
  // A fresh selection lets a retry request the same page again.
  const [selection, setSelection] = useState({ page: 1 });
  const [collection, setCollection] = useState(emptyCollection);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const loading = useRef(false);
  const completed = useRef<{ selection: typeof selection; classify: string } | null>(null);
  const { pageAction, endMessage, recordPageActionFocus } = usePhotoPageFocus(collection.summary);

  useEffect(() => {
    if (!active || classify === null) {
      loading.current = false;
      return;
    }
    // Switching tabs resumes an interrupted request and keeps a completed page.
    if (completed.current?.selection === selection && completed.current.classify === classify) return;
    const controller = new AbortController();
    const { page } = selection;
    loading.current = true;
    setBusy(true);
    void readPhotoPage(page, classify, controller.signal)
      .then(({ items, summary }) => {
        if (controller.signal.aborted) return;
        completed.current = { selection, classify };
        recordPageActionFocus();
        setCollection((current) => ({
          page,
          items: page === 1 ? items : appendUnseenById(current.items, items),
          summary,
          allTotal: classify ? current.allTotal : summary.total,
        }));
        setError("");
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          const message = t("相册加载失败", "Unable to load photos");
          setError(detailedErrors ? publicErrorMessage(reason, message) : message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          loading.current = false;
          setBusy(false);
        }
      });
    return () => controller.abort();
  }, [active, classify, detailedErrors, selection, recordPageActionFocus]);

  function load(page: number) {
    if (busy || loading.current) return;
    loading.current = true;
    setBusy(true);
    setSelection({ page });
  }

  function reset() {
    setCollection((current) => ({ ...emptyCollection, allTotal: current.allTotal }));
    setSelection({ page: 1 });
    setError("");
    setBusy(true);
  }

  return {
    items: collection.items,
    result: collection.summary,
    allTotal: collection.allTotal,
    busy,
    error,
    page: selection.page,
    pageAction,
    endMessage,
    loadMore: () => load(collection.page + 1),
    retry: () => load(selection.page),
    reset,
  };
}

const PhotoCard = memo(function PhotoCard({ item, onPreview }: {
  item: PhotoItem;
  onPreview: (preview: ImagePreview) => void;
}) {
  const cover = safeImageUrl(item.cover);
  const title = item.title || item.classify || t("相册照片", "Album photo");
  return (
    <button
      ref={publicCorner.card}
      className="travel-photo-card"
      type="button"
      disabled={!cover}
      aria-label={t("查看照片：{0}", "View photo: {0}", [title])}
      onClick={() => {
        if (cover) onPreview({ src: cover, alt: title });
      }}
    >
      <span ref={publicCorner.photo} className="travel-photo-image">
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
});

export const PhotoGrid = memo(function PhotoGrid({
  items,
  onPreview,
}: {
  items: PhotoItem[];
  onPreview: (preview: ImagePreview) => void;
}) {
  return (
    <div className="travel-grid">
      {items.map((item) => <PhotoCard key={item.id} item={item} onPreview={onPreview} />)}
      {items.length === 0 && (
        <div ref={publicCorner.card} className="travel-photo-empty public-empty-state">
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
});
