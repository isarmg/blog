import { useMemo } from "react";
import type { ResponseValidator } from "../api/client";
import type { Page } from "../api/contracts";
import { useResource, type ResourceOptions } from "./use-resource";

export function requestedPage<T>(validate: ResponseValidator<Page<T>>, page: number, size: number): ResponseValidator<Page<T>> {
  return (value): value is Page<T> => validate(value) && value.page === page && value.size === size;
}

export function usePageResource<T>(
  url: string | null,
  validate: ResponseValidator<Page<T>>,
  page: number,
  size: number,
  message: string,
  options?: ResourceOptions,
) {
  const validatePage = useMemo(() => requestedPage(validate, page, size), [validate, page, size]);
  return useResource(url, validatePage, message, options);
}
