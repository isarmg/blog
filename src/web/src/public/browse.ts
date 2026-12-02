import type { Page } from "../api/contracts";
import { useCallback, useEffect, useState } from "react";
import { publicVisitKey, readPublicVisit } from "./history";

// Browsing state belongs to the URL so reloads and Back/Forward restore it.
export function useBrowseParams() {
  const [search, setSearch] = useState(() => window.location.search);
  useEffect(() => {
    const restore = () => setSearch(window.location.search);
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const navigate = useCallback((changes: Record<string, string | null>, replace = false) => {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    if (url.href !== window.location.href) {
      const target = url.pathname + url.search + url.hash;
      const visit = readPublicVisit();
      const state = visit === undefined ? null : { [publicVisitKey]: visit };
      if (replace) window.history.replaceState(state, "", target);
      else window.history.pushState(state, "", target);
    }
    setSearch(url.search);
  }, []);
  const params = new URLSearchParams(search);
  return {
    params,
    navigate,
    page: browsePage(params),
    setPage: (page: number) => navigate({ page: pageParam(page) }),
  };
}
function browsePage(params: URLSearchParams) {
  const page = Number(params.get("page"));
  return Number.isSafeInteger(page) && page > 0 ? Math.min(page, 100_000) : 1;
}
function pageParam(page: number) {
  return page === 1 ? null : String(page);
}

export function hasMoreOnNextPage({ items, page, size, total }: Page<unknown>) {
  // A short page ends an appended list even if its count is stale.
  return items.length === size && page * size < total;
}

export function lastPageOf({ total, size }: Page<unknown>) {
  return Math.max(1, Math.ceil(total / size));
}

export function useCorrectedPage(data: Page<unknown> | null, page: number,
  navigate: ReturnType<typeof useBrowseParams>["navigate"],
) {
  useEffect(() => {
    if (!data || data.page !== page) return;
    const last = lastPageOf(data);
    if (page > last) navigate({ page: pageParam(last) }, true);
  }, [data, page, navigate]);
}
