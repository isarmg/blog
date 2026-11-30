import {
  isLinkClasses,
  isLinkPage,
  type Link,
  type LinkClass,
  type Page,
} from "../../api/contracts";
import { request } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ImageLightbox, type ImagePreview } from "../../shared/MediaPreview";
import { PublicChrome } from "../PublicChrome";
import { PhotoGrid, usePhotoPageFocus } from "../PhotoGallery";

export function PhotosPage() {
  const [classes, setClasses] = useState<LinkClass[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<ImagePreview | null>(null);
  const [classesError, setClassesError] = useState(""),
    [classesBusy, setClassesBusy] = useState(false),
    [classesAttempt, setClassesAttempt] = useState(0);
  const classesLoading = useRef(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const selectedCategory = useRef<HTMLButtonElement>(null);
  const albumHeading = useRef<HTMLHeadingElement>(null);
  const restoreRetryFocus = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    classesLoading.current = true;
    setClassesBusy(true);
    void request("/api/v1/links/classes?kind=lovePhoto", isLinkClasses, {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) {
          const retry = retryButton.current;
          restoreRetryFocus.current = retry === document.activeElement && Boolean(retry?.matches(":focus-visible"));
          setClasses(value);
          setSelected((current) => current || value[0]?.classify || "");
          setClassesError("");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setClassesError(
            t("相册分类加载失败", "Unable to load photo categories"),
          );
          setSelected((current) => current ?? "");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          classesLoading.current = false;
          setClassesBusy(false);
        }
      });
    return () => controller.abort();
  }, [classesAttempt]);
  useLayoutEffect(() => {
    if (classesError || !restoreRetryFocus.current) return;
    restoreRetryFocus.current = false;
    if (document.activeElement === document.body) {
      (selectedCategory.current ?? albumHeading.current)?.focus();
    }
  }, [classes, classesError, selected]);
  function retryClasses() {
    if (classesLoading.current) return;
    classesLoading.current = true;
    setClassesBusy(true);
    setClassesAttempt((value) => value + 1);
  }
  return (
    <PublicChrome plainHeader title={t("时光相册", "Photo album")}>
      <div className="travel-page">
        <section className="travel-banner">
          <div>
            <h1>{t("时光相册", "Photo album")}</h1>
            <h2>
              {t("每一张照片都是一次美好的记忆", "Every photo holds a memory")}
            </h2>
          </div>
        </section>
        <div className="travel-content">
          <div className="original-tag-panel">
            {classesError && (
              <p role="alert">
                {classesError}{" "}
                <button
                  ref={retryButton}
                  type="button"
                  aria-disabled={classesBusy}
                  tabIndex={classesBusy ? -1 : undefined}
                  onClick={retryClasses}
                >
                  {classesBusy ? t("正在重试分类…", "Retrying categories…") : t("重试分类", "Retry categories")}
                </button>
              </p>
            )}
            {classes.length > 0 && (
              <button
                ref={selected === "" ? selectedCategory : undefined}
                type="button"
                aria-pressed={selected === ""}
                className={selected === "" ? "active" : ""}
                onClick={() => setSelected("")}
              >
                {t("全部照片", "All photos")}
              </button>
            )}
            {classes.map((item) => (
              <button
                ref={selected === item.classify ? selectedCategory : undefined}
                type="button"
                aria-pressed={selected === item.classify}
                className={selected === item.classify ? "active" : ""}
                onClick={() => setSelected(item.classify)}
                key={item.classify}
              >
                {item.classify} {item.count}
              </button>
            ))}
          </div>
          {selected !== null && (
            <h2 ref={albumHeading} tabIndex={-1}>{selected || t("全部照片", "All photos")}</h2>
          )}
          <PhotoCollection
            key={selected ?? undefined}
            classify={selected}
            onPreview={setLightbox}
          />
        </div>
      </div>
      <ImageLightbox src={lightbox?.src ?? null} alt={lightbox?.alt} onClose={() => setLightbox(null)} />
    </PublicChrome>
  );
}

function PhotoCollection({
  classify,
  onPreview,
}: {
  classify: string | null;
  onPreview: (preview: ImagePreview) => void;
}) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Page<Link> | null>(null);
  const [items, setItems] = useState<Link[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true),
    [attempt, setAttempt] = useState(0);
  const loading = useRef(false),
    loadedPage = useRef(0);
  const { pageAction, endMessage, recordPageActionFocus } = usePhotoPageFocus(result);
  useEffect(() => {
    if (classify === null) return;
    const controller = new AbortController();
    loading.current = true;
    setBusy(true);
    const filter = classify ? `&classify=${encodeURIComponent(classify)}` : "";
    void request(
      `/api/v1/links/page?kind=lovePhoto&page=${page}&size=12${filter}`,
      isLinkPage,
      { signal: controller.signal },
    )
      .then((value) => {
        if (!controller.signal.aborted) {
          loadedPage.current = page;
          recordPageActionFocus();
          setResult(value);
          setError("");
          setItems((current) =>
            page === 1
              ? value.items
              : [
                  ...current,
                  ...value.items.filter(
                    (item) =>
                      !current.some((existing) => existing.id === item.id),
                  ),
                ],
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(t("相册加载失败", "Unable to load photos"));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          loading.current = false;
          setBusy(false);
        }
      });
    return () => controller.abort();
  }, [classify, page, attempt, recordPageActionFocus]);
  function loadMore() {
    if (busy || loading.current) return;
    loading.current = true;
    setBusy(true);
    setPage(loadedPage.current + 1);
    setAttempt((value) => value + 1);
  }
  const hasMore = result && result.items.length === result.size && result.page * result.size < result.total;
  return (
    <>
      {busy && !result && !error && (
        <p className="public-loading" role="status">
          {t("正在加载照片…", "Loading photos…")}
        </p>
      )}
      {result && <PhotoGrid items={items} onPreview={onPreview} />}
      {error && <p role="alert">{error}</p>}
      {error || hasMore ? (
        <button
          ref={pageAction}
          className="travel-more"
          type="button"
          aria-disabled={busy}
          tabIndex={busy ? -1 : undefined}
          onClick={loadMore}
        >
          {error ? t("重试", "Try again") : t("下一页", "Next page")}
        </button>
      ) : result && (
        <p ref={endMessage} className="travel-end" tabIndex={-1}>
          {t("~~到底啦~~", "~~You have reached the end~~")}
        </p>
      )}
    </>
  );
}
