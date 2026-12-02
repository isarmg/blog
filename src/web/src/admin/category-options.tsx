import { t } from "../shared/i18n";
import { isCategories, type Category } from "../api/contracts";
import { useResource } from "../shared/use-resource";

export function usePublicCategories() {
  const { value: categories, error: categoryFailure, retry: retryCategories } = useResource(
    "/api/v1/categories",
    isCategories,
    t("分类加载失败", "Unable to load categories"),
  );
  return {
    categories,
    categoryFailure,
    retryCategories,
  };
}

export function categoryOptions(categories: readonly Category[] | null) {
  return (
    <>
      <option value="">{t("选择分类", "Select a category")}</option>
      {categories?.map((category) => (
        <option key={category.id} value={category.id}>
          {category.sort_name}
        </option>
      ))}
    </>
  );
}
