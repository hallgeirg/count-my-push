import { addDays, dayKey, daysBetween } from "./dates";
import type {
  AppData,
  DayKey,
  StreakChallengeConfig,
  StreakChallengePresetId,
} from "./types";

export type StreakPreset = {
  id: StreakChallengePresetId;
  title: string;
  description: string;
  startTarget: number;
  endTarget: number;
  includeRecoveryDays: boolean;
};

export const STREAK_PRESETS: readonly StreakPreset[] = [
  {
    id: "steady_builder",
    title: "Rolig oppbygging",
    description: "Gradvis økning over 30 dager med lettere restitusjonsdag hver 7. dag.",
    startTarget: 10,
    endTarget: 40,
    includeRecoveryDays: true,
  },
  {
    id: "progressive_ramp",
    title: "30-dagers progresjon",
    description: "Jevn daglig økning fra startmål til topp på dag 30.",
    startTarget: 15,
    endTarget: 60,
    includeRecoveryDays: false,
  },
  {
    id: "daily_habit",
    title: "Fast daglig vane",
    description: "Samme rolige dagsmål 30 dager på rad for å bygge vanen.",
    startTarget: 20,
    endTarget: 20,
    includeRecoveryDays: false,
  },
];

export type ChallengeDayState = "hit" | "today" | "partial" | "missed" | "upcoming";

export type ChallengeDay = {
  dayNumber: number;
  date: DayKey;
  target: number;
  done: number;
  isRecovery: boolean;
  state: ChallengeDayState;
};

export type StreakMilestone = {
  id: string;
  kind: "streak" | "volume";
  threshold: number;
  title: string;
  subtitle: string;
  badgeValue: string;
  unlocked: boolean;
  unlockedDate: DayKey | null;
};

export type StreakChallengeSnapshot = {
  config: StreakChallengeConfig;
  endDay: DayKey;
  currentDayNumber: number;
  elapsedDays: number;
  isFinished: boolean;
  todayTarget: number;
  todayDone: number;
  todayHit: boolean;
  daysHit: number;
  currentStreak: number;
  longestStreak: number;
  totalReps: number;
  plannedTotalReps: number;
  days: ChallengeDay[];
  milestones: StreakMilestone[];
  latestUnlockedMilestone: StreakMilestone | null;
  nextMilestone: StreakMilestone | null;
};

/**
 * Pushups per day counting both daily pushup entries and completed `push` sessions,
 * matching the Make More Health backend activity rule (`docs/health-api.md`).
 */
export function dailyPushupTotalsWithSessions(
  data: Pick<AppData, "pushEntries" | "sessions">,
): Map<DayKey, number> {
  const totals = new Map<DayKey, number>();
  for (const e of data.pushEntries) {
    const key = dayKey(new Date(e.at));
    totals.set(key, (totals.get(key) ?? 0) + e.count);
  }
  for (const s of data.sessions) {
    if (s.prescription.kind !== "push") continue;
    const reps = s.sets.reduce((sum, n) => sum + n, 0);
    if (reps > 0) {
      totals.set(s.day, (totals.get(s.day) ?? 0) + reps);
    }
  }
  return totals;
}

/** Progressive daily target for 1-based `dayNumber` in [1..durationDays]. */
export function targetForChallengeDay(
  config: Pick<
    StreakChallengeConfig,
    "durationDays" | "startTarget" | "endTarget" | "includeRecoveryDays"
  >,
  dayNumber: number,
): { target: number; isRecovery: boolean } {
  const duration = Math.max(1, Math.floor(config.durationDays));
  const clamped = Math.max(1, Math.min(duration, Math.floor(dayNumber)));
  const progress = duration <= 1 ? 1 : (clamped - 1) / (duration - 1);
  const base = Math.round(
    config.startTarget + (config.endTarget - config.startTarget) * progress,
  );
  const isRecovery =
    config.includeRecoveryDays && clamped < duration && clamped % 7 === 0;
  const target = isRecovery
    ? Math.max(5, Math.round(base * 0.5))
    : Math.max(1, base);
  return { target, isRecovery };
}

export function createStreakChallengeConfig(
  presetId: StreakChallengePresetId,
  startDay: DayKey,
  overrides: Partial<
    Pick<
      StreakChallengeConfig,
      "startTarget" | "endTarget" | "includeRecoveryDays" | "syncDailyTarget"
    >
  > = {},
): StreakChallengeConfig {
  const preset =
    STREAK_PRESETS.find((p) => p.id === presetId) ?? STREAK_PRESETS[0]!;
  const startTarget = Math.max(
    5,
    Math.min(150, Math.round(overrides.startTarget ?? preset.startTarget)),
  );
  const endTarget = Math.max(
    startTarget,
    Math.min(200, Math.round(overrides.endTarget ?? preset.endTarget)),
  );
  return {
    id: `streak30-${startDay}-${preset.id}`,
    preset: preset.id,
    startDay,
    durationDays: 30,
    startTarget,
    endTarget,
    includeRecoveryDays:
      overrides.includeRecoveryDays ?? preset.includeRecoveryDays,
    syncDailyTarget: overrides.syncDailyTarget ?? true,
  };
}

const STREAK_MILESTONES_NB: ReadonlyArray<{
  id: string;
  days: number;
  title: string;
  subtitle: string;
}> = [
  { id: "streak_1", days: 1, title: "Første dag i boks", subtitle: "Du møtte opp og startet rekken." },
  { id: "streak_3", days: 3, title: "3 dager på rad", subtitle: "Tre mål nådd uten opphold." },
  { id: "streak_7", days: 7, title: "Uke 1 fullført", subtitle: "Sju strake dager med progresjon." },
  { id: "streak_14", days: 14, title: "14 dager i strekk", subtitle: "Nesten halvveis i 30-dagersløpet." },
  { id: "streak_21", days: 21, title: "21-dagers vane", subtitle: "Tre fulle uker uten brudd." },
  { id: "streak_30", days: 30, title: "30 dager fullført", subtitle: "Hver eneste dag i 30-dagersutfordringen." },
];

const VOLUME_MILESTONES_NB: ReadonlyArray<{
  id: string;
  reps: number;
  title: string;
  subtitle: string;
}> = [
  { id: "volume_100", reps: 100, title: "100 pushups", subtitle: "Første hundre reps i utfordringen." },
  { id: "volume_250", reps: 250, title: "250 pushups", subtitle: "Stabilt volum som merkes." },
  { id: "volume_500", reps: 500, title: "500 pushups", subtitle: "Halvveis til tusen i utfordringen." },
  { id: "volume_1000", reps: 1000, title: "1 000 pushups", subtitle: "Firesifret volum i én 30-dagersrunde." },
];

export function evaluateStreakChallenge(
  config: StreakChallengeConfig,
  dailyTotals: ReadonlyMap<DayKey, number>,
  today: DayKey,
): StreakChallengeSnapshot {
  const duration = Math.max(1, config.durationDays);
  const endDay = addDays(config.startDay, duration - 1);

  const days: ChallengeDay[] = [];
  let daysHit = 0;
  let totalReps = 0;
  let plannedTotalReps = 0;
  let longestStreak = 0;
  let runningStreak = 0;
  let cumulativeReps = 0;

  const streakUnlockDates = new Map<number, DayKey>();
  const volumeUnlockDates = new Map<number, DayKey>();

  for (let i = 0; i < duration; i++) {
    const dayNumber = i + 1;
    const date = addDays(config.startDay, i);
    const { target, isRecovery } = targetForChallengeDay(config, dayNumber);
    plannedTotalReps += target;

    const done = date <= today ? Math.max(0, dailyTotals.get(date) ?? 0) : 0;
    let state: ChallengeDayState;
    if (date > today) {
      state = "upcoming";
    } else if (done >= target) {
      state = "hit";
      daysHit += 1;
    } else if (date === today) {
      state = "today";
    } else if (done > 0) {
      state = "partial";
    } else {
      state = "missed";
    }

    if (date <= today) {
      totalReps += done;
      cumulativeReps += done;
      for (const vm of VOLUME_MILESTONES_NB) {
        if (cumulativeReps >= vm.reps && !volumeUnlockDates.has(vm.reps)) {
          volumeUnlockDates.set(vm.reps, date);
        }
      }

      if (state === "hit") {
        runningStreak += 1;
        if (runningStreak > longestStreak) longestStreak = runningStreak;
        for (const sm of STREAK_MILESTONES_NB) {
          if (runningStreak >= sm.days && !streakUnlockDates.has(sm.days)) {
            streakUnlockDates.set(sm.days, date);
          }
        }
      } else if (date < today) {
        runningStreak = 0;
      }
    }

    days.push({ dayNumber, date, target, done, isRecovery, state });
  }

  const offset = daysBetween(config.startDay, today);
  const lastElapsedIndex = Math.min(duration - 1, offset);
  let currentStreak = 0;
  if (lastElapsedIndex >= 0) {
    let cursor = lastElapsedIndex;
    const todayInside = offset >= 0 && offset < duration;
    if (todayInside && days[cursor]!.state !== "hit") {
      cursor -= 1;
    }
    while (cursor >= 0 && days[cursor]!.state === "hit") {
      currentStreak += 1;
      cursor -= 1;
    }
  }

  const currentDayNumber = Math.max(1, Math.min(duration, offset + 1));
  const elapsedDays = Math.max(0, Math.min(duration, offset + 1));
  const isFinished = today > endDay;
  const todayEntry = days[currentDayNumber - 1]!;

  const milestones: StreakMilestone[] = [
    ...STREAK_MILESTONES_NB.map((m) => ({
      id: m.id,
      kind: "streak" as const,
      threshold: m.days,
      title: m.title,
      subtitle: m.subtitle,
      badgeValue: m.days === 1 ? "DAG 1" : `${m.days} DAGER`,
      unlocked: streakUnlockDates.has(m.days),
      unlockedDate: streakUnlockDates.get(m.days) ?? null,
    })),
    ...VOLUME_MILESTONES_NB.map((m) => ({
      id: m.id,
      kind: "volume" as const,
      threshold: m.reps,
      title: m.title,
      subtitle: m.subtitle,
      badgeValue: `${m.reps.toLocaleString("nb-NO")} REPS`,
      unlocked: volumeUnlockDates.has(m.reps),
      unlockedDate: volumeUnlockDates.get(m.reps) ?? null,
    })),
  ];

  const unlocked = milestones.filter((m) => m.unlocked);
  const latestUnlockedMilestone =
    unlocked.length > 0
      ? [...unlocked].sort((a, b) => {
          const da = a.unlockedDate ?? "";
          const db = b.unlockedDate ?? "";
          if (da !== db) return da < db ? 1 : -1;
          if (a.kind !== b.kind) return a.kind === "streak" ? -1 : 1;
          return b.threshold - a.threshold;
        })[0]!
      : null;
  const nextMilestone =
    milestones.find((m) => m.kind === "streak" && !m.unlocked) ??
    milestones.find((m) => !m.unlocked) ??
    null;

  return {
    config,
    endDay,
    currentDayNumber,
    elapsedDays,
    isFinished,
    todayTarget: todayEntry.target,
    todayDone: todayEntry.done,
    todayHit: todayEntry.state === "hit",
    daysHit,
    currentStreak,
    longestStreak,
    totalReps,
    plannedTotalReps,
    days,
    milestones,
    latestUnlockedMilestone,
    nextMilestone,
  };
}

/**
 * Returns today's progressive daily target if a synced 30-day challenge covers `day`,
 * otherwise null so the standard weekly programme target applies.
 */
export function activeChallengeTargetForDay(
  config: StreakChallengeConfig | null | undefined,
  day: DayKey,
): number | null {
  if (!config || !config.syncDailyTarget) return null;
  const offset = daysBetween(config.startDay, day);
  if (offset < 0 || offset >= config.durationDays) return null;
  return targetForChallengeDay(config, offset + 1).target;
}

export function buildMobileMilestoneShareText(
  snapshot: StreakChallengeSnapshot,
  milestone: StreakMilestone | null,
): string {
  const headline = milestone
    ? `${milestone.title} (${milestone.badgeValue})`
    : `Dag ${snapshot.currentDayNumber} av 30`;
  return [
    `Make More Health · 30-dagers streak — ${headline}`,
    `Streak: ${snapshot.currentStreak} dager · Dager nådd: ${snapshot.daysHit}/30 · Totalt: ${snapshot.totalReps} pushups`,
    `Progresjon: ${snapshot.config.startTarget} → ${snapshot.config.endTarget} per dag`,
  ].join("\n");
}
