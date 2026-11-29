import { t } from "@xcss/web/admin-ui/i18n";

export function ArticleCardCover({
  className,
  src,
}: {
  className: string;
  src: string | null | undefined;
}) {
  return (
    <div className={className}>
      {src ? (
        <img src={src} alt="" loading="lazy" />
      ) : (
        <span>{t("遇事不决，可问春风", "Let the spring breeze guide you")}</span>
      )}
    </div>
  );
}
