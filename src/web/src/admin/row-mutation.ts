import { useEffect, useRef, useState } from "react";
import { useAdminApplication } from "./shell";

export function useRowMutation(client: ReturnType<typeof useAdminApplication>["client"]) {
  const pending = useRef(new Map<number | null, AbortController>());
  const [pendingIds, setPendingIds] = useState<ReadonlySet<number | null>>(() => new Set());

  useEffect(() => {
    const requests = pending.current;
    setPendingIds(new Set(requests.keys()));
    return () => {
      for (const controller of requests.values()) controller.abort();
      pending.current = new Map();
    };
  }, [client]);

  async function mutate(id: number | null, action: (signal: AbortSignal) => Promise<void>) {
    const requests = pending.current;
    if (requests.has(id)) return;
    const controller = new AbortController();
    requests.set(id, controller);
    setPendingIds(new Set(requests.keys()));
    try {
      await action(controller.signal);
    } finally {
      requests.delete(id);
      if (pending.current === requests) setPendingIds(new Set(requests.keys()));
    }
  }

  return {
    mutate,
    pendingIds,
    isPending: (id: number | null) => pending.current.has(id),
    hasPending: () => pending.current.size > 0,
  };
}
