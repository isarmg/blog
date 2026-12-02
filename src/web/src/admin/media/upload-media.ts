import { t } from "../../shared/i18n";
import { DisplayError, type ResponseValidator } from "../../api/client";
import { isCount, isId, isRecord } from "../../api/contracts";
import { uploadFilename } from "./upload-filename";

type MediaClient = {
  request<T>(path: string, validate: ResponseValidator<T>, options?: RequestInit): Promise<T>;
};

const uploadKinds = {
  image: {
    path: '/api/v1/content/upload',
    mebibytes: 10,
    formats: { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' },
  },
  video: {
    path: '/api/v1/content/upload-video',
    mebibytes: 50,
    formats: { mp4: 'video/mp4', webm: 'video/webm' },
  },
} as const;
type MediaKind = keyof typeof uploadKinds;
type UploadedMedia = { id: number; path: string; mime_type: string; size: number };

export const imageTypes = Object.values(uploadKinds.image.formats).join(',');
export const videoTypes = Object.values(uploadKinds.video.formats).join(',');

function isUploadedMedia(value: unknown, limit: number, formats: Readonly<Record<string, string>>): value is UploadedMedia {
  if (!isRecord(value) || !isId(value.id) || !isCount(value.size) || value.size === 0 || value.size > limit ||
      typeof value.path !== 'string' || typeof value.mime_type !== 'string') return false;
  const extension = /^\/media\/[a-f0-9]{64}\.([a-z0-9]+)$/.exec(value.path)?.[1];
  return extension !== undefined && Object.hasOwn(formats, extension) && formats[extension] === value.mime_type;
}

export async function uploadMedia(client: MediaClient, kind: MediaKind, file: File, signal: AbortSignal) {
  const { path, mebibytes, formats } = uploadKinds[kind];
  const limit = mebibytes * 1024 * 1024;
  if (file.size === 0 || file.size > limit) {
    throw new DisplayError(t(
      '请选择非空且大小不超过 {0} MiB 的文件。',
      'Choose a non-empty file up to {0} MiB.',
      [mebibytes],
    ));
  }

  // The server detects the actual format from the bytes. A browser's MIME hint can be missing.
  const options: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': uploadFilename(file.name) },
    body: file,
    signal,
  };
  return client.request(path, (value): value is UploadedMedia => isUploadedMedia(value, limit, formats), options);
}
