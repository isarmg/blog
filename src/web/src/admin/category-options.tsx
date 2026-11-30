import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useState } from "react";
import { request } from "../api/client";
import { isCategories, type Category } from "../api/contracts";

export function usePublicCategories() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryFailure, setCategoryFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setCategoryFailure("");
    void request("/api/v1/categories", isCategories, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setCategories(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setCategoryFailure(t("分类加载失败", "Unable to load categories"));
      });
    return () => controller.abort();
  }, [attempt]);
  return { categories, categoryFailure, retryCategories: () => setAttempt((value) => value + 1) };
}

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
