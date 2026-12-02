import { useRef, useState } from "react";
import { useAdminApplication } from "./shell";
import { isDeleted } from "../api/admin-contracts";
import type { ResponseValidator } from "../api/client";
import type { Page } from "../api/contracts";
import { useAdminPage } from "./pagination";
import { useRowMutation } from "./row-mutation";

export function useModerationPage<T>(
  path: string,
  validate: ResponseValidator<Page<T>>,
  messages: { load: string; confirm: string; deleted: string; deleteFailed: string },
) {
  const { client, notify } = useAdminApplication();
  const page = useAdminPage(client, path, validate, messages.load);
  const { mutate } = useRowMutation(client);
  const [failure, setFailure] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  function remove(id: number, button: HTMLButtonElement) {
    return mutate(id, async (signal) => {
      if (!window.confirm(messages.confirm)) return;
      setFailure("");
      try {
        await client.request(`${path}/${id}`, isDeleted, { method: "DELETE", signal });
        if (signal.aborted) return;
        if (document.activeElement === button) heading.current?.focus();
        page.reload();
        notify(messages.deleted);
      } catch {
        if (!signal.aborted) setFailure(messages.deleteFailed);
      }
    });
  }

  function retryLoad() {
    // The retry button is removed while loading; retain focus in the page.
    if (document.activeElement?.matches(".blog-error button")) heading.current?.focus();
    page.reload();
  }

  return { ...page, heading, failure, remove, retryLoad };
}
