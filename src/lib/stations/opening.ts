import { viennaParts, viennaTime } from "../planner/time";
import type { Opening } from "../planner/types";

/** E-Control day codes. FE = Austrian public holiday. */
export type DayCode = "MO" | "DI" | "MI" | "DO" | "FR" | "SA" | "SO" | "FE";
export type HoursEntry = { day: DayCode | string; from: string; to: string };

const WEEKDAY_CODES: DayCode[] = ["SO", "MO", "DI", "MI", "DO", "FR", "SA"]; // index = getUTCDay()

function easterSunday(year: number): { mo: number; d: number } {
  // Anonymous Gregorian algorithm.
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { mo: month - 1, d: day };
}

/** Austrian nationwide public holidays as "month-day" keys (month 0-based). */
export function austrianHolidays(year: number): Set<string> {
  const fixed = ["0-1", "0-6", "4-1", "7-15", "9-26", "10-1", "11-8", "11-25", "11-26"];
  const e = easterSunday(year);
  const base = Date.UTC(year, e.mo, e.d);
  const plus = (days: number) => {
    const t = new Date(base + days * 86_400_000);
    return `${t.getUTCMonth()}-${t.getUTCDate()}`;
  };
  // Easter Monday, Ascension, Whit Monday, Corpus Christi.
  return new Set([...fixed, plus(1), plus(39), plus(50), plus(60)]);
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
}

/**
 * Builds an Opening from E-Control opening hours.
 * Rules seen in the data: "00:00–00:00" = closed that day, "00:00–24:00" = open all day,
 * a day missing from the list = closed. A missing holiday (FE) entry falls back to Sunday.
 * Intervals that end past midnight (to < from) run into the next day.
 */
export function openingFromHours(hours: HoursEntry[]): Opening {
  const byDay = new Map<string, { from: number; to: number }[]>();
  for (const h of hours) {
    const from = minutes(h.from);
    let to = minutes(h.to);
    if (from === 0 && to === 0) continue; // closed
    if (to <= from) to += 24 * 60; // runs past midnight
    const list = byDay.get(h.day) ?? [];
    list.push({ from, to });
    byDay.set(h.day, list);
  }
  if (!byDay.has("FE") && byDay.has("SO")) byDay.set("FE", byDay.get("SO")!);

  const dayCode = (y: number, mo: number, d: number, weekday: number): string =>
    austrianHolidays(y).has(`${mo}-${d}`) ? "FE" : WEEKDAY_CODES[weekday];

  return (at: Date) => {
    const p = viennaParts(at);
    const nowMin = p.h * 60 + p.mi;
    // Check today's intervals, then yesterday's that run past midnight.
    const today = { code: dayCode(p.y, p.mo, p.d, p.weekday), offset: 0 };
    const yd = viennaParts(new Date(at.getTime() - 86_400_000));
    const yesterday = { code: dayCode(yd.y, yd.mo, yd.d, yd.weekday), offset: 24 * 60 };
    for (const { code, offset } of [today, yesterday]) {
      for (const iv of byDay.get(code) ?? []) {
        const t = nowMin + offset;
        if (t >= iv.from && t < iv.to) {
          if (iv.from === 0 && iv.to === 24 * 60) return { open: true, closesAt: null }; // all day
          const base = offset === 0 ? viennaTime(p.y, p.mo, p.d, 0, 0) : viennaTime(yd.y, yd.mo, yd.d, 0, 0);
          return { open: true, closesAt: new Date(base.getTime() + iv.to * 60_000) };
        }
      }
    }
    return { open: false, closesAt: null };
  };
}
