import { t } from "@xcss/web/admin-ui/i18n";
import type { Category } from "../api/contracts";

export function categoryOptions(categories: readonly Category[] | null) {
  return (
    <>
      <option value={0}>{t("选择分类", "Select a category")}</option>
      {categories?.map((category) => (
        <option key={category.id} value={category.id}>
          {category.sort_name}
        </option>
      ))}
    </>
  );
}
