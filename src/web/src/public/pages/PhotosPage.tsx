import { t } from "../../shared/i18n";
import { useLayoutEffect, useRef, useState } from "react";
import { ImageLightbox, type ImagePreview } from "../../shared/MediaPreview";
import { PublicPageLayout } from "../PublicPageLayout";
import { PhotoGrid, usePhotoCategories, usePhotoPages } from "../PhotoGallery";
import { useCornerRef } from "../public-corners";

export function PhotosPage() {
  const categoryData = usePhotoCategories({ keepErrorWhileRetrying: true });
  const classes = categoryData.value ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const selected = chosen ?? (categoryData.value
    ? classes[0]?.classify ?? ""
    : categoryData.error ? "" : null);
  const [lightbox, setLightbox] = useState<ImagePreview | null>(null);
  const selectedCategory = useRef<HTMLButtonElement>(null);
  const albumHeading = useRef<HTMLHeadingElement>(null);
  const restoreRetryFocus = useRef(false);

  useLayoutEffect(() => {
    if (!categoryData.value || !restoreRetryFocus.current) return;
    restoreRetryFocus.current = false;
    if (document.activeElement === document.body) {
      (selectedCategory.current ?? albumHeading.current)?.focus();
    }
  }, [categoryData.value]);

  return (
    <PublicPageLayout plainHeader title={t("时光相册", "Photo album")}>
      <div className="travel-page">
        <h1 className="blog-visually-hidden">{t("时光相册", "Photo album")}</h1>
        <div className="travel-content">
          <div className="original-tag-panel travel-filters">
            {categoryData.error && (
              <p role="alert">
                {categoryData.error}{" "}
                <button
                  type="button"
                  aria-disabled={categoryData.busy}
                  tabIndex={categoryData.busy ? -1 : undefined}
                  onBlur={() => { restoreRetryFocus.current = false; }}
                  onClick={(event) => {
                    if (categoryData.busy) return;
                    restoreRetryFocus.current = event.currentTarget.matches(":focus-visible");
                    categoryData.retry();
                  }}
                >
                  {categoryData.busy ? t("正在重试分类…", "Retrying categories…") : t("重试分类", "Retry categories")}
                </button>
              </p>
            )}
            {classes.length > 0 && (
              <button
                ref={selected === "" ? selectedCategory : undefined}
                type="button"
                aria-pressed={selected === ""}
                className={selected === "" ? "active" : ""}
                onClick={() => setChosen("")}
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
                onClick={() => setChosen(item.classify)}
                key={item.classify}
              >
                {item.classify} {item.count}
              </button>
            ))}
          </div>
          {selected !== null && (
            <h2 ref={albumHeading} className="travel-album-heading" tabIndex={-1}>
              {selected || t("全部照片", "All photos")}
            </h2>
          )}
          <PhotoCollection
            key={selected ?? undefined}
            classify={selected}
            onPreview={setLightbox}
          />
        </div>
      </div>
      <ImageLightbox src={lightbox?.src ?? null} alt={lightbox?.alt} onClose={() => setLightbox(null)} />
    </PublicPageLayout>
  );
}

function PhotoCollection({
  classify,
  onPreview,
}: {
  classify: string | null;
  onPreview: (preview: ImagePreview) => void;
}) {
  const { result, items, error, busy, page, pageAction, endMessage, loadMore, retry } = usePhotoPages(classify);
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
      ) : result && page > 1 && (
        <p ref={endMessage} className="travel-end" tabIndex={-1}>
          {t("~~到底啦~~", "~~You have reached the end~~")}
        </p>
      )}
    </>
  );
}
