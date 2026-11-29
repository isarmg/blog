import type { Page } from "../api/contracts";
import type { ResponseValidator } from "../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useState } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import { Button } from "@xcss/web/admin-ui";

export function AdminPager({
  data,
  page,
  onPage,
  disabled = false,
  summary,
}: {
  data: Page<unknown> | null;
  page: number;
  onPage: (page: number) => void;
  disabled?: boolean;
  summary?: string;
}) {
  if (!data || (data.total <= data.size && page <= 1)) return null;
  return (
    <nav className="pager" aria-label={t("分页", "Pagination")}>
      <Button disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>
        {t("上一页", "Previous page")}
      </Button>
      <span>
        {summary ?? t("第 {0} 页 · 共 {1} 条", "Page {0} · {1} items", [page, data.total])}
      </span>
      <Button
        disabled={disabled || page * data.size >= data.total}
        onClick={() => onPage(page + 1)}
      >
        {t("下一页", "Next page")}
      </Button>
    </nav>
  );
}

// A new selection also identifies a refresh, so old rows disappear before effects run.
export function useAdminPage<T>(
  client: ReturnType<typeof useAdminApplication>["client"],
  path: string,
  validate: ResponseValidator<Page<T>>,
  loadError: string,
  { size = 20, filters = "" }: { size?: number; filters?: string } = {},
) {
  const [selection, setSelection] = useState({ page: 1 });
  const [result, setResult] = useState<{
    client: typeof client;
    selection: typeof selection;
    url: string;
    data: Page<T> | null;
    failure: string;
  } | null>(null);
  const { page } = selection;
  const url = `${path}?page=${page}&size=${size}${filters ? `&${filters}` : ""}`;
  const current = result?.client === client && result.selection === selection && result.url === url
    ? result
    : null;
  function reload() {
    setSelection((current) => ({ ...current }));
  }
  function setCurrentPage(page: number) {
    setSelection({ page });
  }
  useEffect(() => {
    const controller = new AbortController();
    void client
      .request(
        url,
        (value): value is Page<T> =>
          validate(value) && value.page === page && value.size === size,
        { signal: controller.signal },
      )
      .then((value) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(value.total / value.size));
        if (page > lastPage) {
          setSelection((current) =>
            current === selection ? { page: lastPage } : current,
          );
          return;
        }
        setResult({ client, selection, url, data: value, failure: "" });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({ client, selection, url, data: null, failure: loadError });
      });
    return () => controller.abort();
  }, [client, url, validate, loadError, selection, page, size]);
  return {
    data: current?.data ?? null,
    loadFailure: current?.failure ?? "",
    busy: current === null,
    currentPage: page,
    setCurrentPage,
    reload,
  };
}
