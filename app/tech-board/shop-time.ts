/** America/Chicago clock. Used for weekend silence and the weekday morning digest. */

export type ShopClock = {
  date: string;
  hour: number;
  minute: number;
  weekday: string;
  weekend: boolean;
  label: string;
};

export function shopClock(date: Date): ShopClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    month: "short", day: "numeric",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "";
  const weekday = get("weekday");
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  return {
    date: ymd, hour: Number(get("hour")), minute: Number(get("minute")), weekday,
    weekend: weekday === "Sat" || weekday === "Sun",
    label: `${weekday} ${get("month")} ${get("day")}`,
  };
}

/** 7:30–7:59 Central, Monday–Friday. The 15-minute cron hits 7:30; 7:45 is the backup if that tick was late. One send per date. */
export function digestDue(clock: Pick<ShopClock, "weekend" | "hour" | "minute">) {
  return !clock.weekend && clock.hour === 7 && clock.minute >= 30;
}
