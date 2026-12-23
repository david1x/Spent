import "server-only";

import { addDays } from "./math";

/**
 * Holidays that move money in Israel. They follow the Hebrew calendar, so
 * they land on another date (often another month) each year and a plain
 * month-to-month comparison misses them.
 */
export type HolidayName = "passover" | "tishrei";

interface HolidayRule {
  name: HolidayName;
  month: string;
  day: number;
  /** Shopping starts this many days before. */
  daysBefore: number;
  daysAfter: number;
}

const RULES: HolidayRule[] = [
  { name: "passover", month: "Nisan", day: 15, daysBefore: 16, daysAfter: 7 },
  // Rosh Hashanah through Simchat Torah.
  { name: "tishrei", month: "Tishri", day: 1, daysBefore: 10, daysAfter: 22 },
];

export interface Holiday {
  name: HolidayName;
  /** First day (YYYY-MM-DD). */
  day: string;
  daysBefore: number;
  daysAfter: number;
}

const hebrew = new Intl.DateTimeFormat("en-u-ca-hebrew", { day: "numeric", month: "long" });

function hebrewDay(day: string): { month: string; day: number } {
  const [y, m, d] = day.split("-").map(Number);
  const parts = hebrew.formatToParts(new Date(y, m - 1, d, 12));
  return {
    month: parts.find((p) => p.type === "month")?.value ?? "",
    day: Number(parts.find((p) => p.type === "day")?.value),
  };
}

/** Holidays starting within `days` days, far enough ahead to still prepare. */
export function nextHolidays(today: string, days: number): Holiday[] {
  const out: Holiday[] = [];
  for (let i = 5; i <= days; i++) {
    const day = addDays(today, i);
    const h = hebrewDay(day);
    const rule = RULES.find((r) => r.month === h.month && r.day === h.day);
    if (rule) out.push({ name: rule.name, day, daysBefore: rule.daysBefore, daysAfter: rule.daysAfter });
  }
  return out;
}

/** The same holiday a Hebrew year earlier: 353 to 385 days before. */
export function previousHoliday(h: Holiday): string {
  const target = hebrewDay(h.day);
  for (let i = 353; i <= 385; i++) {
    const day = addDays(h.day, -i);
    const at = hebrewDay(day);
    if (at.month === target.month && at.day === target.day) return day;
  }
  return addDays(h.day, -365);
}
