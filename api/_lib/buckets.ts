import {
  addDays,
  addMonths,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";

export function resolveTimeZone(tz: string | undefined): string {
  if (!tz || typeof tz !== "string") return "UTC";
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format();
    return tz;
  } catch {
    return "UTC";
  }
}

function localDayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Resolve the exact UTC instant when local calendar day `(year, month, day)` starts
 * in `timeZone`. Handles spring-forward-at-midnight DST transitions (e.g. America/Santiago
 * where 00:00 does not exist and `fromZonedTime` rolls back to 23:00 the previous day).
 */
export function startOfLocalCalendarDay(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  const pad = (n: number) => String(n).padStart(2, "0");
  const targetKey = `${year}-${pad(month)}-${pad(day)}`;
  let candidate = fromZonedTime(new Date(year, month - 1, day, 0, 0, 0, 0), timeZone);

  if (localDayKey(candidate, timeZone) < targetKey) {
    // Advance in 30-minute increments (covers 30m and 60m DST jumps) until we enter targetKey.
    let lo = candidate.getTime();
    let hi = lo;
    for (let i = 0; i < 6; i++) {
      hi += 30 * 60 * 1000;
      if (localDayKey(new Date(hi), timeZone) >= targetKey) break;
    }
    // Binary search exact first millisecond on `targetKey`.
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (localDayKey(new Date(mid), timeZone) < targetKey) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    candidate = new Date(hi);
  }
  return candidate;
}

export type PeriodBounds = {
  dayStart: Date;
  dayEndExclusive: Date;
  weekStart: Date;
  weekEndExclusive: Date;
  monthStart: Date;
  monthEndExclusive: Date;
  historyStart: Date;
};

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function getPeriodBounds(
  timeZone: string,
  now = new Date(),
  historyFrom?: string,
): PeriodBounds {
  const zoned = toZonedTime(now, timeZone);
  const y = zoned.getFullYear();
  const m = zoned.getMonth() + 1;
  const d = zoned.getDate();

  const dayStart = startOfLocalCalendarDay(y, m, d, timeZone);
  const nextDayZ = addDays(new Date(y, m - 1, d, 12, 0, 0), 1);
  const dayEndExclusive = startOfLocalCalendarDay(
    nextDayZ.getFullYear(),
    nextDayZ.getMonth() + 1,
    nextDayZ.getDate(),
    timeZone,
  );

  const defaultHistZ = addDays(new Date(y, m - 1, d, 12, 0, 0), -34);
  const maxHistZ = addDays(new Date(y, m - 1, d, 12, 0, 0), -366);
  let historyStart = startOfLocalCalendarDay(
    defaultHistZ.getFullYear(),
    defaultHistZ.getMonth() + 1,
    defaultHistZ.getDate(),
    timeZone,
  );
  if (historyFrom && DAY_KEY_RE.test(historyFrom)) {
    const [, fy, fm, fd] = DAY_KEY_RE.exec(historyFrom)!;
    const yr = Number(fy);
    const mo = Number(fm);
    const dy = Number(fd);
    const probe = new Date(Date.UTC(yr, mo - 1, dy, 12, 0, 0));
    const validCalendarDate =
      probe.getUTCFullYear() === yr &&
      probe.getUTCMonth() + 1 === mo &&
      probe.getUTCDate() === dy;
    if (validCalendarDate) {
      const requested = startOfLocalCalendarDay(yr, mo, dy, timeZone);
      const earliest = startOfLocalCalendarDay(
        maxHistZ.getFullYear(),
        maxHistZ.getMonth() + 1,
        maxHistZ.getDate(),
        timeZone,
      );
      if (requested < historyStart) {
        historyStart = requested < earliest ? earliest : requested;
      }
    }
  }

  const weekStartZ = startOfWeek(new Date(y, m - 1, d, 12, 0, 0), {
    weekStartsOn: 1,
  });
  const weekStart = startOfLocalCalendarDay(
    weekStartZ.getFullYear(),
    weekStartZ.getMonth() + 1,
    weekStartZ.getDate(),
    timeZone,
  );
  const weekEndZ = addDays(weekStartZ, 7);
  const weekEndExclusive = startOfLocalCalendarDay(
    weekEndZ.getFullYear(),
    weekEndZ.getMonth() + 1,
    weekEndZ.getDate(),
    timeZone,
  );

  const monthStartZ = startOfMonth(new Date(y, m - 1, d, 12, 0, 0));
  const monthStart = startOfLocalCalendarDay(
    monthStartZ.getFullYear(),
    monthStartZ.getMonth() + 1,
    monthStartZ.getDate(),
    timeZone,
  );
  const monthEndZ = addMonths(monthStartZ, 1);
  const monthEndExclusive = startOfLocalCalendarDay(
    monthEndZ.getFullYear(),
    monthEndZ.getMonth() + 1,
    monthEndZ.getDate(),
    timeZone,
  );

  return {
    dayStart,
    dayEndExclusive,
    weekStart,
    weekEndExclusive,
    monthStart,
    monthEndExclusive,
    historyStart,
  };
}
