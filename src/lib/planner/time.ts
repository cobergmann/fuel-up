export const AUSTRIA_TZ = "Europe/Vienna";

/** Offset of Vienna local time from UTC, in minutes, at the given instant. */
export function viennaOffsetMin(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: AUSTRIA_TZ,
    timeZoneName: "shortOffset",
  }).formatToParts(at);
  const tz = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = tz.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** Vienna wall-clock parts for an instant. */
export function viennaParts(at: Date): { y: number; mo: number; d: number; h: number; mi: number; weekday: number } {
  const shifted = new Date(at.getTime() + viennaOffsetMin(at) * 60_000);
  return {
    y: shifted.getUTCFullYear(),
    mo: shifted.getUTCMonth(),
    d: shifted.getUTCDate(),
    h: shifted.getUTCHours(),
    mi: shifted.getUTCMinutes(),
    weekday: shifted.getUTCDay(), // 0 = Sunday
  };
}

/** The instant of Vienna wall-clock time y-mo-d h:mi. */
export function viennaTime(y: number, mo: number, d: number, h: number, mi: number): Date {
  const guess = new Date(Date.UTC(y, mo, d, h, mi));
  const off = viennaOffsetMin(new Date(guess.getTime() - viennaOffsetMin(guess) * 60_000));
  return new Date(guess.getTime() - off * 60_000);
}

/**
 * True if a 12:00 Vienna time falls after `lookup` and at or before `arrival`.
 * Austrian stations may raise prices only at 12:00 (PRD, "Flag possible price rises").
 */
export function noonBetween(lookup: Date, arrival: Date): boolean {
  if (arrival <= lookup) return false;
  const p = viennaParts(lookup);
  let noon = viennaTime(p.y, p.mo, p.d, 12, 0);
  if (noon <= lookup) noon = viennaTime(p.y, p.mo, p.d + 1, 12, 0);
  return noon <= arrival;
}

export function addMinutes(d: Date, min: number): Date {
  return new Date(d.getTime() + min * 60_000);
}
