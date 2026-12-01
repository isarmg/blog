import { t } from "@xcss/web/admin-ui/i18n";
import { isApiClientError, requestJson } from "@xcss/web/http-client";

function invalidResponseMessage() {
  return t(
    "服务器响应格式无效，无法确认操作结果。",
    "The server response was invalid. The operation result could not be confirmed.",
  );
}

/** Only locally authored validation text may be shown verbatim. */
export class DisplayError extends Error {}
export function writeRejectionStatus(error: unknown): number | undefined {
  if (isApiClientError(error) && error.envelope !== undefined &&
    [400, 401, 403, 404, 409, 413, 429].includes(error.status)) {
    return error.status;
  }
}

export function publicErrorMessage(
  error: unknown,
  fallback = t("请求失败，请重试。", "Request failed. Please retry."),
): string {
  if (error instanceof DisplayError) return error.message;
  if (!isApiClientError(error)) return fallback;
  const { status } = error;
  if ((status >= 200 && status < 300) || (status === 0 && error.code === "invalid_response_shape"))
    return invalidResponseMessage();
  if (status === 400)
    return t("请检查输入内容后重试。", "Check the input and try again.");
  if (status === 401)
    return t(
      "请检查登录信息，或重新登录后重试。",
      "Check your credentials or sign in again.",
    );
  if (status === 403)
    return t(
      "没有执行此操作的权限。",
      "You do not have permission to perform this action.",
    );
  if (status === 404)
    return t(
      "内容不存在或已被删除。",
      "This content was not found or has been deleted.",
    );
  if (status === 409)
    return t(
      "内容或状态已变化，请刷新后重试。",
      "The content or state has changed. Refresh and try again.",
    );
  if (status === 413)
    return t(
      "上传内容过大，请缩小后重试。",
      "The upload is too large. Reduce its size and try again.",
    );
  if (status === 429)
    return t(
      "请求过于频繁，请稍后重试。",
      "Too many requests. Please try again later.",
    );
  if (status >= 500)
    return t(
      "服务暂时不可用，请稍后重试。",
      "The service is temporarily unavailable. Please try again later.",
    );
  return fallback;
}

export type ResponseValidator<T> = (value: unknown) => value is T;

export const fetchJsonResponse: typeof fetch = async (input, options) => {
  const response = await fetch(input, options);
  const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/json" && !mediaType?.endsWith("+json")) {
    // A rejected response may still be streaming. Release its connection.
    void response.body?.cancel().catch(() => {});
  }
  return response;
};

export async function request<T>(
  path: string,
  validate: ResponseValidator<T>,
  { signal, ...init }: RequestInit = {},
): Promise<T> {
  let headers = init.headers;
  if (init.body !== undefined) {
    const bodyHeaders = new Headers(headers);
    if (!bodyHeaders.has("Content-Type")) bodyHeaders.set("Content-Type", "application/json");
    headers = bodyHeaders;
  }
  const data = await requestJson<unknown>(path, {
    ...init,
    headers,
    signal: signal ?? undefined,
    fetchImpl: fetchJsonResponse,
  });
  if (!validate(data)) throw new DisplayError(invalidResponseMessage());
  return data;
}
