import { useEffect, useState } from "react";
import { t } from "../i18n/t.ts";

/** How long ago, in as few characters as a list row has room for: now, 12m, 3h, 9d, 4mo, 2y. */
export function shortAge(at: number, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return t("age.now");
  if (minutes < 60) return t("age.minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("age.hours", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 60) return t("age.days", { count: days });
  if (days < 365) return t("age.months", { count: Math.floor(days / 30) });
  return t("age.years", { count: Math.floor(days / 365) });
}

/** The time now, refreshed once a minute, so ages on screen keep up. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
