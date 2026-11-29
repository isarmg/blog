import { writeRejectionStatus } from "../api/client";

export type CreationRequest = Readonly<{ key: string; body: string }>;

export function shouldConfirmCreation(reason: unknown, replaying: boolean): boolean {
  const status = writeRejectionStatus(reason);
  // An explicit rejection ends a first attempt. During replay only a receipt
  // conflict determines that the original request cannot yield a record.
  return replaying ? status !== 409 : status === undefined;
}
