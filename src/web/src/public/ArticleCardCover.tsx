import { t } from "@xcss/web/admin-ui/i18n";
import type { ReactNode } from "react";

export function ArticleCardCover({
  className,
  src,
  children,
}: {
  className: string;
  src: string | null | undefined;
  children?: ReactNode;
}) {
  return (
    <div className={className}>
      {src ? (
        <img src={src} alt="" loading="lazy" />
      ) : !children && (
        <span>{t("遇事不决，可问春风", "Let the spring breeze guide you")}</span>
      )}
      {children}
    </div>
  );
}
