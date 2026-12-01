import { t } from "@xcss/web/admin-ui/i18n";
import { memo } from "react";
import type { Note } from "../api/contracts";
import { safeImageUrl, type ImagePreview } from "../shared/MediaPreview";
import { formatUtcTime } from "../shared/utc-time";
import { publicCorner } from "./public-corners";

export const NoteCard = memo(function NoteCard({ item, className, imageAlt, onPreview }: {
  item: Note;
  className: "wall-card" | "love-moment-card";
  imageAlt: string;
  onPreview: (preview: ImagePreview) => void;
}) {
  const image = safeImageUrl(item.image_path);
  return (
    <article ref={publicCorner.card} className={className}>
      <small>
        {item.username || t("站长", "Site owner")} ·{" "}
        {formatUtcTime(item.create_time) || t("最近", "Recently")}
      </small>
      <p>{item.content}</p>
      {image && (
        <button
          type="button"
          className="wall-photo-button"
          onClick={() => onPreview({ src: image })}
          aria-label={t("放大图片", "Enlarge image")}
        >
          <img ref={publicCorner.photo} src={image} alt={imageAlt} loading="lazy" />
        </button>
      )}
    </article>
  );
});
