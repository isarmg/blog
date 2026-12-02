import { useEffect, useState } from "react";
import { publicErrorMessage, request, type ResponseValidator } from "../api/client";

export type ResourceOptions = {
  read?: typeof request;
  detailedErrors?: boolean;
  keepErrorWhileRetrying?: boolean;
};

export function useResource<T>(
  url: string | null,
  validate: ResponseValidator<T>,
  message: string,
  { read = request, detailedErrors = false, keepErrorWhileRetrying = false }: ResourceOptions = {},
) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    read: typeof request;
    url: string;
    attempt: number;
    value: T | null;
    error: string;
  } | null>(null);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const { signal } = controller;
    void read(url, validate, { signal }).then(
      value => {
        if (!signal.aborted) setLoaded({ read, url, attempt, value, error: "" });
      },
      reason => {
        if (signal.aborted) return;
        const error = detailedErrors ? publicErrorMessage(reason, message) : message;
        setLoaded({ read, url, attempt, value: null, error });
      },
    );
    return () => controller.abort();
  }, [read, url, validate, message, attempt, detailedErrors]);

  const matching = loaded?.read === read && loaded.url === url ? loaded : null;
  const current = matching?.attempt === attempt ? matching : null;
  return {
    value: current?.value ?? null,
    error: (keepErrorWhileRetrying ? matching : current)?.error ?? "",
    busy: !!url && !current,
    retry: () => setAttempt(value => value + 1),
  };
}
