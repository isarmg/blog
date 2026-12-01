// Public submissions follow Rust str::trim, which differs from JavaScript trim
// at U+0085 and U+FEFF.
export const normalizeText = (value: string): string =>
  value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");

// The server's limit is measured in Unicode scalar values.
export const exceedsCharacterLimit = (value: string, limit: number): boolean =>
  value.length > limit && [...value].length > limit;
