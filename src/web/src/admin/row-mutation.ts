import { useEffect, useRef } from "react";
import { useAdminApplication } from "@xcss/web/admin-shell";

export function useRowMutation(client: ReturnType<typeof useAdminApplication>["client"]) {
  const pending = useRef(new Map<number | null, AbortController>());

  useEffect(() => {
    const requests = pending.current;
    return () => {
      for (const controller of requests.values()) controller.abort();
      pending.current = new Map();
    };
  }, [client]);

  return async (id: number | null, mutate: (signal: AbortSignal) => Promise<void>) => {
    const requests = pending.current;
    if (requests.has(id)) return;
    const controller = new AbortController();
    requests.set(id, controller);
    try {
      await mutate(controller.signal);
    } finally {
      requests.delete(id);
    }
  };
}
