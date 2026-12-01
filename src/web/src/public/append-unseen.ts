export function appendUnseenById<T extends { id: number }>(current: T[], incoming: T[]) {
  if (!current.length) return incoming;
  if (!incoming.length) return current;
  // Keep the displayed copy when a later response overlaps the current list.
  const additions = incoming.filter((item) => !current.some((existing) => existing.id === item.id));
  return additions.length ? [...current, ...additions] : current;
}
