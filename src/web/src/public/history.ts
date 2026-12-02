export const publicVisitKey = "blogPublicVisit";

export function readPublicVisit(): number | undefined {
  const value: unknown = window.history.state?.[publicVisitKey];
  return typeof value === "number" ? value : undefined;
}
