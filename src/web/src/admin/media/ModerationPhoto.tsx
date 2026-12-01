import { safeImageUrl } from "../../shared/MediaPreview";

export function ModerationPhoto({ src, label, onOpen }: {
  src: string | null;
  label: string;
  onOpen: (src: string) => void;
}) {
  const image = safeImageUrl(src);
  if (!image) return null;
  return (
    <button type="button" className="moderation-photo" onClick={() => onOpen(image)}>
      <img src={image} alt={label} loading="lazy" decoding="async" />
    </button>
  );
}
