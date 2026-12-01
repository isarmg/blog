import type { Page } from "../api/contracts";
import type { ResponseValidator } from "../api/client";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";
import { Button } from "@xcss/web/admin-ui";

type Pagination = {
  page: number;
  size: number;
  total: number;
  ready: boolean;
};

export function AdminPager({
  pagination,
  onPage,
  disabled = false,
  summary,
}: {
  pagination: Pagination | null;
  onPage: (page: number) => void;
  disabled?: boolean;
  summary?: (page: number, total: number) => string;
}) {
  if (!pagination) return null;
  const { page, size, total, ready } = pagination;
  if (total <= size && page <= 1) return null;
  return (
    <PagerControls
      label={t("分页", "Pagination")}
      page={page}
      summary={summary ? summary(page, total) : t("第 {0} 页 · 共 {1} 条", "Page {0} · {1} items", [page, total])}
      ready={ready}
      previousDisabled={disabled || !ready || page <= 1}
      nextDisabled={disabled || !ready || page * size >= total}
      onPage={onPage}
    />
  );
}

export function PagerControls({
  label,
  page,
  summary,
  ready,
  previousDisabled,
  nextDisabled,
  onPage,
}: {
  label: string;
  page: number;
  summary: string;
  ready: boolean;
  previousDisabled: boolean;
  nextDisabled: boolean;
  onPage: (page: number) => void;
}) {
  const navigation = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const pager = navigation.current;
    if (!ready || !pager) return;
    const focused = pager.ownerDocument.activeElement;
    if (focused && pager.contains(focused) && focused.matches(":focus-visible")) {
      focused.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [ready]);

  return (
    <nav ref={navigation} className="pager" aria-label={label}>
      <Button
        aria-disabled={previousDisabled}
        tabIndex={previousDisabled ? -1 : undefined}
        onClick={() => {
          if (!previousDisabled) onPage(page - 1);
        }}
      >
        {t("上一页", "Previous page")}
      </Button>
      <span>{summary}</span>
      <Button
        aria-disabled={nextDisabled}
        tabIndex={nextDisabled ? -1 : undefined}
        onClick={() => {
          if (!nextDisabled) onPage(page + 1);
        }}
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
  { size = 20, filters = "", initialPage = 1 }: { size?: number; filters?: string; initialPage?: number } = {},
) {
  const [selection, setSelection] = useState({ page: initialPage });
  const [result, setResult] = useState<{
    client: typeof client;
    selection: typeof selection;
    collection: string;
    data: Page<T> | null;
    total: number | null;
    failure: string;
  } | null>(null);
  const { page } = selection;
  const query = `size=${size}${filters ? `&${filters}` : ""}`;
  const collection = `${path}?${query}`;
  const url = `${path}?page=${page}&${query}`;
  const previous = result?.client === client && result.collection === collection ? result : null;
  const current = previous?.selection === selection ? previous : null;
  const data = current?.data ?? null;
  const total = previous?.total ?? null;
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
        setResult({ client, selection, collection, data: value, total: value.total, failure: "" });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult((previous) => ({
            client,
            selection,
            collection,
            data: null,
            total: previous?.client === client && previous.collection === collection ? previous.total : null,
            failure: loadError,
          }));
      });
    return () => controller.abort();
  }, [client, collection, url, validate, loadError, selection, page, size]);
  return {
    data,
    pagination: total === null ? null : { page, size, total, ready: data !== null },
    loadFailure: current?.failure ?? "",
    busy: current === null,
    currentPage: page,
    setCurrentPage,
    reload,
  };
}
