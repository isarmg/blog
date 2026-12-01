import { publicErrorMessage, request, type ResponseValidator } from "../api/client";
import type { Page } from "../api/contracts";
import { useCallback, useEffect, useState } from "react";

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
      if (replace) window.history.replaceState(null, "", target);
      else window.history.pushState(null, "", target);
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

export function useCorrectedPage(data: Page<unknown> | null, page: number,
  navigate: ReturnType<typeof useBrowseParams>["navigate"],
) {
  useEffect(() => {
    if (!data || data.page !== page) return;
    const last = Math.max(1, Math.ceil(data.total / data.size));
    if (page > last) navigate({ page: pageParam(last) }, true);
  }, [data, page, navigate]);
}

export function useBrowseData<T>(
  url: string | null,
  validate: ResponseValidator<T>,
  message: string,
  detailedErrors = false,
) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    url: string;
    attempt: number;
    value: T | null;
    error: string;
  } | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void request(url, validate, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted)
          setLoaded({ url, attempt, value, error: "" });
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setLoaded({
            url,
            attempt,
            value: null,
            error: detailedErrors
              ? publicErrorMessage(reason, message)
              : message,
          });
      });
    return () => controller.abort();
  }, [url, validate, message, attempt, detailedErrors]);
  const current =
    loaded?.url === url && loaded.attempt === attempt ? loaded : null;
  return {
    value: current?.value ?? null,
    error: current?.error || "",
    busy: !!url && !current,
    retry: () => setAttempt((value) => value + 1),
  };
}
