import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useState } from "react";
import { timeTogether } from "./love-time";

const clockUnits = [
  { key: "years", label: "年", singular: "year", plural: "years" },
  { key: "months", label: "月", singular: "month", plural: "months" },
  { key: "days", label: "日", singular: "day", plural: "days" },
  { key: "hours", label: "时", singular: "hour", plural: "hours" },
  { key: "minutes", label: "分", singular: "minute", plural: "minutes" },
  { key: "seconds", label: "秒", singular: "second", plural: "seconds" },
] as const;

export function LoveTimer({ since, countdown, countdownTitle }: {
  since: number;
  countdown: number;
  countdownTitle?: string | null;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const elapsed = timeTogether(since, now);
  const target = new Date(countdown),
    current = new Date(now);
  const left = Number.isFinite(countdown)
    ? Math.round(
        (Date.UTC(
          target.getUTCFullYear(),
          target.getUTCMonth(),
          target.getUTCDate(),
        ) -
          Date.UTC(
            current.getUTCFullYear(),
            current.getUTCMonth(),
            current.getUTCDate(),
          )) /
          86400000,
      )
    : null;

  return (
    <section className="love-timer">
      <h1>{t("这是我们一起走过的", "Our journey together")}</h1>
      {elapsed ? (
        <div
          className="love-clock"
          aria-label={t("相伴时长", "Time spent together")}
        >
          <span className="love-clock-prefix">
            {t("第", "Together for")}
          </span>
          {clockUnits.map(({ key, label, singular, plural }) => (
            <div key={key} data-unit={key}>
              <strong>{elapsed[key]}</strong>
              <span>{t(label, elapsed[key] === 1 ? singular : plural)}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="love-timer-empty">
          <strong>
            {Number.isFinite(since)
              ? t("新的旅程即将开始", "A new journey begins soon")
              : t("从第一份回忆开始", "Start with your first memory")}
          </strong>
          <p>
            {t(
              "留下相识的日期，让时间替我们记住每一个日子。",
              "Add the day you met and keep track of each day together.",
            )}
          </p>
        </div>
      )}
      {left !== null && (
        <p className="love-countdown">
          <span>
            {countdownTitle ||
              t("下一件值得期待的事", "Something to look forward to")}
            ：
          </span>
          <strong>
            {left > 0
              ? t(
                  "还有 {0} 天",
                  left === 1 ? "{0} day to go" : "{0} days to go",
                  [left],
                )
              : left === 0
                ? t("就是今天", "Today is the day")
                : t(
                    "已过去 {0} 天",
                    left === -1 ? "{0} day ago" : "{0} days ago",
                    [-left],
                  )}
          </strong>
        </p>
      )}
    </section>
  );
}
