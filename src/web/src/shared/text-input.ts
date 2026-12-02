// The server uses Rust str::trim, which differs from JavaScript trim
// at U+0085 and U+FEFF.
export const normalizeText = (value: string): string =>
  value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");

// The server's limit is measured in Unicode scalar values.
export function exceedsCharacterLimit(value: string, limit: number): boolean {
  if (value.length <= limit) return false;
  let count = 0;
  for (const _ of value) {
    if (++count > limit) return true;
  }
  return false;
}

export function isTrimmedTextWithinLimit(value: string, limit: number): boolean {
  const text = normalizeText(value);
  return text.length > 0 && !exceedsCharacterLimit(text, limit);
}

// Some inputs preserve surrounding whitespace in storage and limit the raw text.
export function requiredTextIssue(value: string, limit: number): "empty" | "too-long" | null {
  if (!normalizeText(value)) return "empty";
  return exceedsCharacterLimit(value, limit) ? "too-long" : null;
}
