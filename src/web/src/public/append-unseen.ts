export function appendUnseenById<T extends { id: number }>(current: T[], incoming: T[]) {
  // Keep the displayed copy when a later response overlaps the current list.
  return [...current, ...incoming.filter((item) => !current.some((existing) => existing.id === item.id))];
}
