import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useState } from "react";
import { request } from "../api/client";
import { isCategories, type Category } from "../api/contracts";

export function usePublicCategories() {
  const [result, setResult] = useState<Category[] | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request("/api/v1/categories", isCategories, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setResult(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult("failed");
      });
    return () => controller.abort();
  }, [attempt]);
  return {
    categories: result === "failed" ? null : result,
    categoryFailure: result === "failed" ? t("分类加载失败", "Unable to load categories") : "",
    retryCategories: () => {
      setResult(null);
      setAttempt((value) => value + 1);
    },
  };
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
