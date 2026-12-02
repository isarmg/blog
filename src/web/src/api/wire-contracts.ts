import { isRecord } from "./contracts";

export const MAX_ERROR_CODE_BYTES = 128;
export const ADMINISTRATOR_USERNAME_MIN_BYTES = 3;
export const ADMINISTRATOR_USERNAME_MAX_BYTES = 64;
export const AUTHENTICATION_TOKEN_ENCODED_BYTES = 43;
export const ADMINISTRATOR_ROLE = "admin" as const;
export const ADMIN_ACCOUNT_PATH = "/api/v1/platform/administrators/self";
export const ADMIN_AUTH_PATHS = Object.freeze({
  login: "/api/v1/auth/login",
  session: "/api/v1/auth/session",
  logout: "/api/v1/auth/logout",
} as const);

export type ErrorCode = string;
export type RequestId = string;

export type AdministratorRole = typeof ADMINISTRATOR_ROLE;

// Login fields are bounded untrusted candidates. The server-side
// administrator authentication module owns canonicalization and password verification;
// accepting a candidate here is not acceptance of a noncurrent credential.
export type AdministratorLoginRequest = {
  username: string;
  password: string;
};

export type AdministratorSession = {
  readonly authenticated: true;
  readonly user_id: string;
  readonly username: string;
  readonly role: AdministratorRole;
  readonly csrf_token: string;
};

export type AdministratorAccountRequest = { username: string; current_password: string; new_password?: string };
export function isAdministratorAccountRequest(value: unknown): value is AdministratorAccountRequest {
  return isRecord(value) && hasExactKeys(value, value.new_password === undefined ? ["username", "current_password"] : ["username", "current_password", "new_password"])
    && isAdministratorLoginRequest({ username: value.username, password: value.current_password })
    && (value.new_password === undefined || isBoundedCredentialText(value.new_password, 1_024));
}

export type ErrorEnvelope = {
  code: ErrorCode;
  message: string;
  request_id?: string;
  retryable: boolean;
  details?: Record<string, unknown>;
};

const IDENTIFIER_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const ERROR_CODE_PATTERN = /^[a-z][a-z0-9._-]*$/;
const CANONICAL_ADMINISTRATOR_USERNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])$/;
const ADMINISTRATOR_USERNAME_CANDIDATE_PATTERN =
  /^[\x20-\x7e]+$/;
// 32 bytes produce 42 complete base64url sextets plus four payload bits;
// canonical unpadded encoding therefore restricts the final character.
const AUTHENTICATION_TOKEN_PATTERN =
  /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
export function isAdministratorLoginRequest(
  value: unknown,
): value is AdministratorLoginRequest {
  return (
    isRecord(value) &&
    hasExactKeys(value, ["username", "password"]) &&
    typeof value.username === "string" &&
    value.username.length <= ADMINISTRATOR_USERNAME_MAX_BYTES &&
    ADMINISTRATOR_USERNAME_CANDIDATE_PATTERN.test(value.username) &&
    isBoundedCredentialText(value.password, 1_024)
  );
}

export function isAdministratorSession(value: unknown): value is AdministratorSession {
  return (
    isRecord(value) &&
    hasExactKeys(value, [
      "authenticated",
      "user_id",
      "username",
      "role",
      "csrf_token",
    ]) &&
    value.authenticated === true &&
    isIdentifier(value.user_id) &&
    isCanonicalAdministratorUsername(value.username) &&
    value.role === ADMINISTRATOR_ROLE &&
    isAuthenticationToken(value.csrf_token)
  );
}

export function isCanonicalAdministratorUsername(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= ADMINISTRATOR_USERNAME_MIN_BYTES &&
    value.length <= ADMINISTRATOR_USERNAME_MAX_BYTES &&
    CANONICAL_ADMINISTRATOR_USERNAME_PATTERN.test(value)
  );
}

export function isAuthenticationToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === AUTHENTICATION_TOKEN_ENCODED_BYTES &&
    AUTHENTICATION_TOKEN_PATTERN.test(value)
  );
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return (
    typeof value === "string" &&
    value.length <= MAX_ERROR_CODE_BYTES &&
    ERROR_CODE_PATTERN.test(value)
  );
}

export function isRequestId(value: unknown): value is RequestId {
  return typeof value === "string" && IDENTIFIER_PATTERN.test(value);
}

export function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  if (
    !isRecord(value) ||
    !hasRequiredAndAllowedKeys(
      value,
      ["code", "message", "retryable"],
      ["request_id", "details"],
    )
  ) return false;
  return (
    isErrorCode(value.code) &&
    typeof value.message === "string" &&
    typeof value.retryable === "boolean" &&
    (!Object.hasOwn(value, "request_id") || isRequestId(value.request_id)) &&
    (!Object.hasOwn(value, "details") || isRecord(value.details))
  );
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && IDENTIFIER_PATTERN.test(value);
}

function isBoundedCredentialText(value: unknown, maximumCodePoints: number): value is string {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f]/.test(value)) return false;
  const length = [...value].length;
  return length >= 1 && length <= maximumCodePoints;
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function hasRequiredAndAllowedKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
): boolean {
  const actual = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => Object.hasOwn(value, key)) &&
    actual.every((key) => allowed.has(key));
}
