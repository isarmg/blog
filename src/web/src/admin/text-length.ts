export function isTextLengthValid(value: string, maximum: number): boolean {
  const text = value.trim();
  if (!text) return false;
  // UTF-16 length is an upper bound on the code-point count.
  if (text.length <= maximum) return true;
  let count = 0;
  for (const _ of text) {
    if (++count > maximum) return false;
  }
  return true;
}
