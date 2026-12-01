import { isLinkClasses, type LinkClass } from "../../api/contracts";
import { request } from "../../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ImageLightbox, type ImagePreview } from "../../shared/MediaPreview";
import { PublicChrome } from "../PublicChrome";
import { PhotoGrid, usePhotoPages } from "../PhotoGallery";
import { publicCorner, useCornerRef } from "../public-corners";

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
  const retryControl = useCornerRef("control", retryButton);
  const selectedControl = useCornerRef("control", selectedCategory);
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
        <section ref={publicCorner.card} className="travel-banner">
          <div>
            <h1>{t("时光相册", "Photo album")}</h1>
            <h2>
              {t("每一张照片都是一次美好的记忆", "Every photo holds a memory")}
            </h2>
          </div>
        </section>
        <div className="travel-content">
          <div ref={publicCorner.panel} className="original-tag-panel">
            {classesError && (
              <p role="alert">
                {classesError}{" "}
                <button
                  ref={retryControl}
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
                ref={selected === "" ? selectedControl : publicCorner.control}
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
                ref={selected === item.classify ? selectedControl : publicCorner.control}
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
  const { result, items, error, busy, pageAction, endMessage, loadMore, retry } = usePhotoPages(classify);
  const pageControl = useCornerRef("control", pageAction);
  return (
    <>
      {busy && !result && !error && (
        <p className="public-loading" role="status">
          {t("正在加载照片…", "Loading photos…")}
        </p>
      )}
      {result && <PhotoGrid items={items} onPreview={onPreview} />}
      {error && <p role="alert">{error}</p>}
      {error || result?.hasMore ? (
        <button
          ref={pageControl}
          className="travel-more"
          type="button"
          aria-disabled={busy}
          tabIndex={busy ? -1 : undefined}
          onClick={error ? retry : loadMore}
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
