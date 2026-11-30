// Calendar months retain the original day, clamped at the end of shorter months.
export function timeTogether(since: number, now: number) {
  if (!Number.isFinite(since) || !Number.isFinite(now) || since > now)
    return null;
  const start = new Date(since),
    end = new Date(now);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()))
    return null;
  const anniversary = (months: number) => {
    if (months === 0) return new Date(start);
    const date = new Date(start);
    date.setUTCDate(1);
    date.setUTCMonth(start.getUTCMonth() + months);
    date.setUTCDate(
      Math.min(
        start.getUTCDate(),
        new Date(
          Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
        ).getUTCDate(),
      ),
    );
    return date;
  };
  let months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    end.getUTCMonth() -
    start.getUTCMonth();
  let anchor = anniversary(months).getTime();
  if (anchor > now) anchor = anniversary(--months).getTime();
  // After the calendar anniversary, a UTC day is exactly 86,400 seconds.
  const seconds = Math.floor((now - anchor) / 1000);
  return {
    years: Math.floor(months / 12),
    months: months % 12,
    days: Math.floor(seconds / 86400),
    hours: Math.floor(seconds / 3600) % 24,
    minutes: Math.floor(seconds / 60) % 60,
    seconds: seconds % 60,
  };
}
