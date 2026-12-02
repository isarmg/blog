import { t } from "@xcss/web/admin-ui/i18n";
import { languageHref } from "../../shared/language";
import { PublicPageLayout } from "../PublicPageLayout";
import { publicCorner } from "../public-corners";

export function NotFoundPage() {
  return (
    <PublicPageLayout title={t("页面不存在", "Page not found")}>
      <section className="public-empty-state" ref={publicCorner.panel}>
        <h2>{t("页面不存在", "Page not found")}</h2>
        <a href={languageHref("/")}>{t("返回首页", "Back to home")}</a>
      </section>
    </PublicPageLayout>
  );
}
