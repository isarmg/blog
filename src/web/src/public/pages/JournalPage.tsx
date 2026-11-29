import { formatUtcTime } from "../../shared/utc-time";
import { isNotePage } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useState } from "react";
import { ImageLightbox, safeImageUrl } from "../../shared/MediaPreview";
import { PublicChrome } from "../PublicChrome";
import { useBrowseParams, browsePage, pageParam, useBrowseData } from "../browse";

export function JournalPage() {
  const { params, navigate } = useBrowseParams();
  const page = browsePage(params),
    setPage = (value: number) => navigate({ page: pageParam(value) });
  const [lightbox, setLightbox] = useState<string | null>(null);
  const data = useBrowseData(
    `/api/v1/notes/page?page=${page}`,
    isNotePage,
    t("内容加载失败", "Unable to load content"),
    true,
  );
  const result = data.value,
    error = data.error;
  return (
    <PublicChrome title="blog">
      <div className="wall-layout wall-reading-layout">
        <div className="wall-list">
          {error && (
            <p role="alert">
              {error}{" "}
              <button type="button" onClick={data.retry}>
                {t("重试", "Try again")}
              </button>
            </p>
          )}
          {data.busy && <p role="status">{t("正在加载…", "Loading…")}</p>}
          {result?.items.map((item) => (
            <article className="wall-card" key={item.id}>
              <small>
                {item.username || t("站长", "Site owner")} ·{" "}
                {formatUtcTime(item.create_time) || t("最近", "Recently")}
              </small>
              <p>{item.content}</p>
              {safeImageUrl(item.image_path) && (
                <button
                  type="button"
                  className="wall-photo-button"
                  onClick={() => setLightbox(safeImageUrl(item.image_path))}
                  aria-label={t("放大图片", "Enlarge image")}
                >
                  <img
                    src={safeImageUrl(item.image_path)!}
                    alt={t("动态图片", "Post image")}
                    loading="lazy"
                  />
                </button>
              )}
            </article>
          ))}
          {result?.items.length === 0 && (
            <div className="public-empty-state">
              <h3>{t("还没有记录。", "No entries yet.")}</h3>
              <p>
                {t(
                  "新的日常记录正在路上。",
                  "New everyday stories are on their way.",
                )}
              </p>
            </div>
          )}
          {result && (result.total > 10 || page > 1) && (
            <nav className="pager" aria-label={t("记录分页", "Entry pages")}>
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t("上一页", "Previous page")}
              </button>
              <span>{t("第 {0} 页", "Page {0}", [page])}</span>
              <button
                type="button"
                disabled={page * 10 >= result.total}
                onClick={() => setPage(page + 1)}
              >
                {t("下一页", "Next page")}
              </button>
            </nav>
          )}
        </div>
      </div>
      <ImageLightbox src={lightbox} onClose={() => setLightbox(null)} />
    </PublicChrome>
  );
}
