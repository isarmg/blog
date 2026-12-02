import { useCallback, useLayoutEffect, useRef, useState } from "react";

type Operation = "save" | "upload";

// A draft has one writer. The ref excludes overlapping actions before React
// renders the busy controls, and the signal belongs to that specific action.
export function useEditorRequest(owner: object, draftId?: number) {
  const request = useRef<{ kind: Operation; controller: AbortController } | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);

  useLayoutEffect(() => {
    setOperation(null);
    return () => {
      request.current?.controller.abort();
      request.current = null;
    };
  }, [owner, draftId]);

  const isPending = useCallback(() => request.current !== null, []);
  const start = useCallback((kind: Operation) => {
    if (request.current) return null;
    const controller = new AbortController();
    request.current = { kind, controller };
    setOperation(kind);
    return controller.signal;
  }, []);

  const finish = useCallback((signal: AbortSignal) => {
    if (request.current?.controller.signal !== signal) return;
    request.current = null;
    setOperation(null);
  }, []);

  const cancel = useCallback((kind: Operation) => {
    const active = request.current;
    if (active?.kind !== kind) return;
    active.controller.abort();
    finish(active.controller.signal);
  }, [finish]);

  return { operation, isPending, start, finish, cancel };
}
