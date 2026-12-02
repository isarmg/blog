import { t } from "../shared/i18n";
import {
  useLayoutEffect,
  useRef,
  type MouseEventHandler,
  type ReactNode,
  type Ref,
} from "react";
import type { Page } from "../api/contracts";
import { publicCorner, useCornerRef } from "./public-corners";

type BrowseData = {
  value: Page<unknown> | null;
  busy: boolean;
  error: string;
  retry: () => void;
};

export function useBrowseFocus({ value, error, retry }: BrowseData) {
  const resultsRef = useRef<HTMLElement>(null);
  const pagerRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!active?.matches(":focus-visible")) return;
    const pagerHasFocus = pagerRef.current?.contains(active);
    if (error && (pagerHasFocus || active === resultsRef.current)) {
      buttonRef.current?.focus();
    } else if (pagerHasFocus) {
      active.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [value, error]);

  const onRetry: MouseEventHandler<HTMLButtonElement> = (event) => {
    if (event.currentTarget.matches(":focus-visible")) {
      resultsRef.current?.focus({ preventScroll: true });
    }
    retry();
  };
  return { resultsRef, pagerRef, retryProps: { buttonRef, onRetry } };
}

export function BrowseError({ error, onRetry, buttonRef, disabled }: {
  error: string;
  onRetry: MouseEventHandler<HTMLButtonElement>;
  buttonRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
}) {
  const retryRef = useCornerRef("control", buttonRef);
  if (!error) return null;
  return (
    <p role="alert">
      {error}{" "}
      <button ref={retryRef} type="button" disabled={disabled} onClick={onRetry}>
        {t("重试", "Try again")}
      </button>
    </p>
  );
}

export function BrowsePager({ ref, data, page, visible, label, onPageChange, children }: {
  ref: Ref<HTMLElement>;
  data: BrowseData;
  page: number;
  visible: boolean;
  label: string;
  onPageChange: (page: number) => void;
  children?: ReactNode;
}) {
  const previousDisabled = data.busy || page <= 1;
  const nextDisabled = !data.value || page * data.value.size >= data.value.total;
  return (
    <nav ref={ref} className="pager browse-pager" data-visible={visible} aria-label={label}>
      <button
        type="button"
        ref={publicCorner.control}
        aria-disabled={previousDisabled}
        tabIndex={previousDisabled ? -1 : undefined}
        onClick={() => {
          if (!previousDisabled) onPageChange(page - 1);
        }}
      >
        {t("上一页", "Previous page")}
      </button>
      <span>{children ?? t("第 {0} 页", "Page {0}", [page])}</span>
      <button
        type="button"
        ref={publicCorner.control}
        aria-disabled={nextDisabled}
        tabIndex={nextDisabled ? -1 : undefined}
        onClick={() => {
          if (!nextDisabled) onPageChange(page + 1);
        }}
      >
        {t("下一页", "Next page")}
      </button>
    </nav>
  );
}
