import { t } from "@xcss/web/admin-ui/i18n";
import { safeImageUrl, type ImagePreview } from "../shared/MediaPreview";
import { publicCorner } from "./public-corners";

export function NotePhotoButton({ src, alt, onPreview }: {
  src: string | null;
  alt: string;
  onPreview: (preview: ImagePreview) => void;
}) {
  const image = safeImageUrl(src);
  if (!image) return null;
  return (
    <button
      type="button"
      className="wall-photo-button"
      onClick={() => onPreview({ src: image })}
      aria-label={t("放大图片", "Enlarge image")}
    >
      <img ref={publicCorner.photo} src={image} alt={alt} loading="lazy" />
    </button>
  );
}
