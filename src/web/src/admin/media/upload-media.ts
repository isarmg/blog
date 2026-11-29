import { t } from "@xcss/web/admin-ui/i18n";
import { DisplayError, type ResponseValidator } from "../../api/client";
import { isUploadedImage } from "../../api/admin-contracts";
import { isRecord } from "../../api/contracts";
import { uploadFilename } from "./upload-filename";

type MediaClient = {
  request<T>(path: string, validate: ResponseValidator<T>, options?: RequestInit): Promise<T>;
};

export type MediaKind = 'image' | 'video';

export const imageMimeTypes: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const imageTypes = imageMimeTypes.join(',');
export const videoTypes = 'video/mp4,video/webm';

export function isUploadedVideo(value: unknown): value is { id: number; path: string; mime_type: string; size: number } {
  if (!isRecord(value) || !Number.isSafeInteger(value.id) || Number(value.id) < 1
    || !Number.isSafeInteger(value.size) || Number(value.size) < 1 || typeof value.path !== 'string') return false;
  const extension = /^\/media\/[a-f0-9]{64}\.(mp4|webm)$/.exec(value.path)?.[1];
  return Boolean(extension && value.mime_type === `video/${extension}`);
}

export async function uploadMedia(client: MediaClient, kind: MediaKind, file: File, signal: AbortSignal) {
  const types = kind === 'video' ? videoTypes.split(',') : imageMimeTypes;
  const limit = kind === 'video' ? 50 : 10;
  if (!types.includes(file.type) || file.size === 0 || file.size > limit * 1024 * 1024) {
    throw new DisplayError(t(
      '请选择格式受支持且大小不超过 {0} MiB 的文件。',
      'Choose a supported file up to {0} MiB.',
      [limit],
    ));
  }
  return requestMediaUpload(client, kind, file, signal);
}

export function requestMediaUpload(client: MediaClient, kind: MediaKind, file: File, signal?: AbortSignal) {
  const options: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': uploadFilename(file.name) },
    body: file,
    signal,
  };
  if (kind === 'video') {
    return client.request('/api/v1/content/upload-video', isUploadedVideo, options);
  }
  return client.request('/api/v1/content/upload', isUploadedImage, options);
}
