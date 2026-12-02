import { useCallback, useEffect, useRef, useState } from "react";
import { isDeleted } from "../api/admin-contracts";
import type { ResponseValidator } from "../api/client";
import { useAdminApplication } from "./shell";

type TaxonomyCollection<T> = {
  listPath: string;
  writePath: string;
  list: ResponseValidator<T[]>;
  item: ResponseValidator<T>;
  loadError: () => string;
  saveError: (reason: unknown, id: number | null) => string;
  deleteError: (reason: unknown) => string;
  savedMessage: () => string;
  deletedMessage: () => string;
  confirmDelete: () => string;
};

export function useTaxonomyCollection<T extends { id: number }>(collection: TaxonomyCollection<T>) {
  const { client, notify } = useAdminApplication();
  const [rows, setRows] = useState<T[] | null>(null);
  const [loadFailure, setLoadFailure] = useState("");
  const [writeFailure, setWriteFailure] = useState("");
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(true);
  const [editing, setEditing] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<number | null>(null);
  const editingId = useRef<number | null>(null);
  const loadRequest = useRef<AbortController | null>(null);
  const saveRequest = useRef<AbortController | null>(null);
  const deleteRequest = useRef<{ id: number; controller: AbortController } | null>(null);

  useEffect(() => {
    setSaving(false);
    setDeleting(null);
    return () => {
      saveRequest.current?.abort();
      deleteRequest.current?.controller.abort();
      saveRequest.current = null;
      deleteRequest.current = null;
    };
  }, [client]);

  useEffect(() => {
    const controller = new AbortController();
    loadRequest.current = controller;
    const { signal } = controller;
    setBusy(true);
    setLoadFailure("");
    void client.request(collection.listPath, collection.list, { signal }).then(
      value => {
        if (!signal.aborted) {
          setRows(value);
          setBusy(false);
        }
      },
      () => {
        if (!signal.aborted) {
          setLoadFailure(collection.loadError());
          setBusy(false);
        }
      },
    );
    return () => {
      controller.abort();
      if (loadRequest.current === controller) loadRequest.current = null;
    };
  }, [client, collection, version]);

  const refresh = useCallback(() => {
    // A pre-mutation snapshot must not replace the rows after a successful delete.
    loadRequest.current?.abort();
    setVersion(value => value + 1);
  }, []);

  function retry() {
    setWriteFailure("");
    refresh();
  }

  const select = useCallback((id: number | null) => {
    if (saveRequest.current && id !== null) return false;
    editingId.current = id;
    setEditing(id);
    return true;
  }, []);

  async function save(prepare: () => object | null, reset: () => void) {
    const id = editingId.current;
    if (saveRequest.current || deleteRequest.current?.id === id) return;
    setWriteFailure("");
    const input = prepare();
    if (input === null) return;

    const controller = new AbortController();
    saveRequest.current = controller;
    setSaving(true);
    try {
      await client.request(id === null ? collection.writePath : `${collection.writePath}/${id}`, collection.item, {
        method: id === null ? "POST" : "PUT",
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      reset();
      refresh();
      notify(collection.savedMessage());
    } catch (reason) {
      if (!controller.signal.aborted) setWriteFailure(collection.saveError(reason, id));
    } finally {
      if (saveRequest.current === controller) {
        saveRequest.current = null;
        setSaving(false);
      }
    }
  }

  const remove = useCallback(async (id: number, reset: () => void, beforeRemove?: () => void) => {
    if (saveRequest.current || deleteRequest.current || !window.confirm(collection.confirmDelete())) return;

    const controller = new AbortController();
    deleteRequest.current = { id, controller };
    setDeleting(id);
    setWriteFailure("");
    try {
      await client.request(`${collection.writePath}/${id}`, isDeleted, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      beforeRemove?.();
      setRows(current => current?.filter(item => item.id !== id) ?? null);
      if (editingId.current === id) reset();
      refresh();
      notify(collection.deletedMessage());
    } catch (reason) {
      if (!controller.signal.aborted) setWriteFailure(collection.deleteError(reason));
    } finally {
      if (deleteRequest.current?.controller === controller) {
        deleteRequest.current = null;
        setDeleting(null);
      }
    }
  }, [client, collection, notify, refresh]);

  return { rows, busy, loadFailure, writeFailure, editing, saving, deleting, retry, select, save, remove };
}
