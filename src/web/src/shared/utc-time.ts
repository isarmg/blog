// SQLite timestamps and date inputs without an offset always refer to UTC.
export function parseUtcDate(value: string | null | undefined): number {
  if (!value) return NaN;
  let normalized = value.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) normalized += "T00:00:00";
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)) normalized += "Z";
  return Date.parse(normalized);
}

export function formatUtcTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const iso = utcIsoTime(value);
  return iso ? `${iso.slice(0, 19).replace("T", " ")} UTC` : value;
}

export function utcIsoTime(value: string | null | undefined): string | null {
  const timestamp = parseUtcDate(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}
