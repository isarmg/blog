import { formatUtcTime } from "../../shared/utc-time";
import { isNotePage } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useState } from "react";
import { ImageLightbox, type ImagePreview } from "../../shared/MediaPreview";
import { BrowseError, BrowsePager, useBrowseFocus } from "../BrowsePager";
import { NotePhotoButton } from "../NotePhotoButton";
import { PublicChrome } from "../PublicChrome";
import { useBrowseParams, browsePage, pageParam, useBrowseData, useCorrectedPage } from "../browse";
import { publicCorner } from "../public-corners";

export function JournalPage() {
  const { params, navigate } = useBrowseParams();
  const page = browsePage(params),
    setPage = (value: number) => navigate({ page: pageParam(value) });
  const [lightbox, setLightbox] = useState<ImagePreview | null>(null);
  const data = useBrowseData(
    `/api/v1/notes/page?page=${page}`,
    isNotePage,
    t("内容加载失败", "Unable to load content"),
    true,
  );
  const result = data.value;
  const { resultsRef, pagerRef, retryProps } = useBrowseFocus(data);
  useCorrectedPage(result, page, navigate);
  return (
    <PublicChrome title="blog">
      <div className="wall-layout wall-reading-layout">
        <section
          ref={resultsRef}
          className="wall-list"
          tabIndex={-1}
          aria-label={t("日常记录", "Journal entries")}
        >
          <BrowseError error={data.error} {...retryProps} />
          {data.busy && <p role="status">{t("正在加载…", "Loading…")}</p>}
          {result?.items.map((item) => (
            <article ref={publicCorner.card} className="wall-card" key={item.id}>
              <small>
                {item.username || t("站长", "Site owner")} ·{" "}
                {formatUtcTime(item.create_time) || t("最近", "Recently")}
              </small>
              <p>{item.content}</p>
              <NotePhotoButton
                src={item.image_path}
                alt={t("动态图片", "Post image")}
                onPreview={setLightbox}
              />
            </article>
          ))}
          {result?.total === 0 && (
            <div ref={publicCorner.card} className="public-empty-state">
              <h3>{t("还没有记录。", "No entries yet.")}</h3>
              <p>
                {t(
                  "新的日常记录正在路上。",
                  "New everyday stories are on their way.",
                )}
              </p>
            </div>
          )}
          <BrowsePager
            ref={pagerRef}
            data={data}
            page={page}
            visible={Boolean(result && (result.total > result.size || page > 1))}
            label={t("记录分页", "Entry pages")}
            onPageChange={setPage}
          />
        </section>
      </div>
      <ImageLightbox src={lightbox?.src ?? null} onClose={() => setLightbox(null)} />
    </PublicChrome>
  );
}
