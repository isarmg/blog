import { requestedPage } from "../shared/page-resource";
import { t } from "../shared/i18n";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { publicErrorMessage, request } from "../api/client";
import { isLinkClasses, isLinkPage, type Link } from "../api/contracts";
import type { ImagePreview } from "../shared/MediaPreview";
import { safeImageUrl } from "../shared/site-media";
import { appendUnseenById } from "./append-unseen";
import { hasMoreOnNextPage } from "./browse";
import { useResource, type ResourceOptions } from "../shared/use-resource";
import { publicCorner } from "./public-corners";

type PhotoItem = Pick<Link, "id" | "title" | "classify" | "cover" | "create_time">;

type PhotoPageSummary = { total: number; hasMore: boolean };

async function readPhotoPage(page: number, classify: string, signal: AbortSignal) {
  const filter = classify ? `&classify=${encodeURIComponent(classify)}` : "";
  const result = await request(
    `/api/v1/links/page?kind=lovePhoto&page=${page}&size=12${filter}`,
    requestedPage(isLinkPage, page, 12),
    { signal },
  );
  return {
    items: result.items,
    summary: { total: result.total, hasMore: hasMoreOnNextPage(result) },
  };
}

export function usePhotoCategories(options?: ResourceOptions) {
  return useResource(
    "/api/v1/links/classes?kind=lovePhoto",
    isLinkClasses,
    t("相册分类加载失败", "Unable to load photo categories"),
    options,
  );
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

let captionCanvas: HTMLCanvasElement | undefined;

function linearChannel(channel: number) {
  const srgb = channel / 255;
  return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
}

function photoTone(image: HTMLImageElement) {
  const { naturalWidth, naturalHeight, width, height } = image;
  if (!naturalWidth || !naturalHeight || !width || !height ||
    new URL(image.currentSrc).origin !== window.location.origin) return "dark";

  const aspect = width / height;
  const cropWidth = Math.min(naturalWidth, naturalHeight * aspect);
  const cropHeight = cropWidth / aspect;
  const canvas = captionCanvas ??= document.createElement("canvas");
  // Reset the origin-clean flag before reuse if a same-origin URL redirected.
  canvas.width = 16;
  canvas.height = 8;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return "dark";
  try {
    context.drawImage(image,
      (naturalWidth - cropWidth) / 2,
      (naturalHeight - cropHeight) / 2 + cropHeight * .65,
      cropWidth * .8, cropHeight * .35,
      0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let total = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      total += (0.2126 * linearChannel(pixels[index]) +
        0.7152 * linearChannel(pixels[index + 1]) +
        0.0722 * linearChannel(pixels[index + 2])) * pixels[index + 3] / 255;
    }
    // Black and white have equal contrast against a relative luminance of .179.
    return total / (canvas.width * canvas.height) > .179 ? "light" : "dark";
  } catch {
    return "dark";
  }
}

const PhotoCard = memo(function PhotoCard({ item, onPreview }: {
  item: PhotoItem;
  onPreview: (preview: ImagePreview) => void;
}) {
  const cover = safeImageUrl(item.cover);
  const title = item.title || item.classify || t("相册照片", "Album photo");
  const date = item.create_time?.slice(0, 10);
  return (
    <button
      ref={publicCorner.photo}
      className="travel-photo-card"
      data-photo-tone="dark"
      type="button"
      disabled={!cover}
      aria-label={t("查看照片：{0}", "View photo: {0}", [title])}
      onClick={() => {
        if (cover) onPreview({ src: cover, alt: title });
      }}
    >
      <span className="travel-photo-image">
        {cover && (
          <img
            src={cover}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={({ currentTarget }) => {
              currentTarget.closest(".travel-photo-card")?.setAttribute("data-photo-tone", photoTone(currentTarget));
            }}
          />
        )}
      </span>
      <span className="travel-photo-body">
        <strong>{title}</strong>
        <small>
          {date ? <time dateTime={date}>{date}</time> : t("最近", "Recently")}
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
