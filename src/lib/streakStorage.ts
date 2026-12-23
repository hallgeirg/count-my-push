import { addCalendarDays, type StreakChallengeConfig } from "./streakChallenge";

const STORAGE_KEY = "count-my-push:streak-challenge:v1";
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDayKey(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_KEY_RE.test(value)) return false;
  return addCalendarDays(value, 0) === value;
}

function sanitizeArchivedTotals(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (isValidDayKey(k) && typeof v === "number" && Number.isFinite(v) && v >= 0) {
      out[k] = Math.floor(v);
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function loadStoredChallenge(): StreakChallengeConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StreakChallengeConfig>;
    if (
      !isValidDayKey(parsed.startDay) ||
      typeof parsed.startTarget !== "number" ||
      !Number.isFinite(parsed.startTarget) ||
      typeof parsed.endTarget !== "number" ||
      !Number.isFinite(parsed.endTarget)
    ) {
      return null;
    }
    const startTarget = Math.max(5, Math.min(250, Math.round(parsed.startTarget)));
    const endTarget = Math.max(startTarget, Math.min(300, Math.round(parsed.endTarget)));
    return {
      id: typeof parsed.id === "string" && parsed.id.length > 0 ? parsed.id : `c30-${parsed.startDay}`,
      preset:
        parsed.preset === "progressive_ramp" || parsed.preset === "daily_habit"
          ? parsed.preset
          : "steady_builder",
      startDay: parsed.startDay,
      durationDays: 30,
      startTarget,
      endTarget,
      includeRecoveryDays: Boolean(parsed.includeRecoveryDays),
      syncDailyTarget: Boolean(parsed.syncDailyTarget),
      archivedTotals: sanitizeArchivedTotals(parsed.archivedTotals),
    };
  } catch {
    return null;
  }
}

export function saveStoredChallenge(config: StreakChallengeConfig | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!config) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}
