export type ChallengePresetId =
  | "steady_builder"
  | "progressive_ramp"
  | "daily_habit";

export type StreakChallengeConfig = {
  id: string;
  preset: ChallengePresetId;
  /** Local YYYY-MM-DD start date (Day 1). */
  startDay: string;
  /** Length of challenge (30 days). */
  durationDays: number;
  /** Day 1 daily target. */
  startTarget: number;
  /** Day 30 peak daily target. */
  endTarget: number;
  /** Make days 7, 14, 21, 28 lighter 50% active-recovery days (min 5). */
  includeRecoveryDays: boolean;
  /** Whether to offer/sync today's progressive target to the main daily goal. */
  syncDailyTarget: boolean;
  /** Archived per-day totals inside [startDay..endDay] so completed challenges keep full history. */
  archivedTotals?: Record<string, number>;
};

export type ChallengePreset = {
  id: ChallengePresetId;
  name: string;
  description: string;
  startTarget: number;
  endTarget: number;
  includeRecoveryDays: boolean;
};

export const CHALLENGE_PRESETS: readonly ChallengePreset[] = [
  {
    id: "steady_builder",
    name: "Steady Builder",
    description: "Gentle progressive climb with lighter recovery days every 7th day.",
    startTarget: 15,
    endTarget: 45,
    includeRecoveryDays: true,
  },
  {
    id: "progressive_ramp",
    name: "30-Day Ramp",
    description: "Daily progressive volume climb from baseline to peak on Day 30.",
    startTarget: 20,
    endTarget: 80,
    includeRecoveryDays: false,
  },
  {
    id: "daily_habit",
    name: "Daily Habit",
    description: "Hold one calm, repeatable daily target for 30 consecutive days.",
    startTarget: 25,
    endTarget: 25,
    includeRecoveryDays: false,
  },
];

export type ChallengeDayState =
  | "hit"
  | "today"
  | "partial"
  | "missed"
  | "upcoming";

export type ChallengeDay = {
  dayNumber: number;
  date: string;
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
  unlockedDate: string | null;
};

export type StreakChallengeSnapshot = {
  config: StreakChallengeConfig;
  endDay: string;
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

/** Add whole calendar days to a YYYY-MM-DD key using UTC noon to avoid DST drift. */
export function addCalendarDays(dayKey: string, delta: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + delta);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function calendarDaysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  const ta = Date.UTC(ay!, am! - 1, ad!, 12, 0, 0);
  const tb = Date.UTC(by!, bm! - 1, bd!, 12, 0, 0);
  return Math.round((tb - ta) / 86_400_000);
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
  const clampedDay = Math.max(1, Math.min(duration, Math.floor(dayNumber)));
  const progress = duration <= 1 ? 1 : (clampedDay - 1) / (duration - 1);
  const base = Math.round(
    config.startTarget + (config.endTarget - config.startTarget) * progress,
  );
  const isRecovery =
    config.includeRecoveryDays &&
    clampedDay < duration &&
    clampedDay % 7 === 0;
  const target = isRecovery
    ? Math.max(5, Math.round(base * 0.5))
    : Math.max(1, base);
  return { target, isRecovery };
}

export function createChallengeConfig(
  presetId: ChallengePresetId,
  startDay: string,
  overrides: Partial<
    Pick<
      StreakChallengeConfig,
      "startTarget" | "endTarget" | "includeRecoveryDays" | "syncDailyTarget"
    >
  > = {},
): StreakChallengeConfig {
  const preset =
    CHALLENGE_PRESETS.find((p) => p.id === presetId) ?? CHALLENGE_PRESETS[0]!;
  const startTarget = Math.max(
    5,
    Math.min(250, Math.round(overrides.startTarget ?? preset.startTarget)),
  );
  const endTarget = Math.max(
    startTarget,
    Math.min(300, Math.round(overrides.endTarget ?? preset.endTarget)),
  );
  return {
    id: `c30-${startDay}-${presetId}`,
    preset: preset.id,
    startDay,
    durationDays: 30,
    startTarget,
    endTarget,
    includeRecoveryDays:
      overrides.includeRecoveryDays ?? preset.includeRecoveryDays,
    syncDailyTarget: overrides.syncDailyTarget ?? false,
  };
}

const STREAK_MILESTONES: ReadonlyArray<{
  id: string;
  days: number;
  title: string;
  subtitle: string;
}> = [
  { id: "streak_1", days: 1, title: "Day 1 Locked", subtitle: "You showed up and started the streak." },
  { id: "streak_3", days: 3, title: "3-Day Momentum", subtitle: "Three consecutive targets hit." },
  { id: "streak_7", days: 7, title: "Week 1 Complete", subtitle: "Seven straight days of discipline." },
  { id: "streak_14", days: 14, title: "Two Weeks Strong", subtitle: "Halfway through the 30-day climb." },
  { id: "streak_21", days: 21, title: "21-Day Habit", subtitle: "Three full weeks without breaking the chain." },
  { id: "streak_30", days: 30, title: "30-Day Finisher", subtitle: "Every single day of the 30-day challenge." },
];

const VOLUME_MILESTONES: ReadonlyArray<{
  id: string;
  reps: number;
  title: string;
  subtitle: string;
}> = [
  { id: "volume_100", reps: 100, title: "100 Pushups", subtitle: "First hundred reps inside the challenge." },
  { id: "volume_250", reps: 250, title: "250 Pushups", subtitle: "Steady volume stacking up." },
  { id: "volume_500", reps: 500, title: "500 Pushups", subtitle: "Half a thousand pushups logged." },
  { id: "volume_1000", reps: 1000, title: "1,000 Pushups", subtitle: "Four-digit challenge milestone." },
];

export function evaluateStreakChallenge(
  config: StreakChallengeConfig,
  dailyTotals: ReadonlyMap<string, number>,
  today: string,
): StreakChallengeSnapshot {
  const duration = Math.max(1, config.durationDays);
  const endDay = addCalendarDays(config.startDay, duration - 1);

  const days: ChallengeDay[] = [];
  let daysHit = 0;
  let totalReps = 0;
  let plannedTotalReps = 0;
  let longestStreak = 0;
  let runningStreak = 0;

  const streakUnlockDates = new Map<number, string>();
  const volumeUnlockDates = new Map<number, string>();
  let cumulativeReps = 0;

  for (let i = 0; i < duration; i++) {
    const dayNumber = i + 1;
    const date = addCalendarDays(config.startDay, i);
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
      for (const vm of VOLUME_MILESTONES) {
        if (cumulativeReps >= vm.reps && !volumeUnlockDates.has(vm.reps)) {
          volumeUnlockDates.set(vm.reps, date);
        }
      }

      if (state === "hit") {
        runningStreak += 1;
        if (runningStreak > longestStreak) longestStreak = runningStreak;
        for (const sm of STREAK_MILESTONES) {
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

  // Current streak: consecutive hits ending at `today` (or ending at `yesterday` if today isn't hit yet).
  const offsetFromStart = calendarDaysBetween(config.startDay, today);
  const lastElapsedIndex = Math.min(duration - 1, offsetFromStart);
  let currentStreak = 0;
  if (lastElapsedIndex >= 0) {
    let cursor = lastElapsedIndex;
    const isTodayInWindow = offsetFromStart >= 0 && offsetFromStart < duration;
    if (isTodayInWindow && days[cursor]!.state !== "hit") {
      cursor -= 1;
    }
    while (cursor >= 0 && days[cursor]!.state === "hit") {
      currentStreak += 1;
      cursor -= 1;
    }
  }

  const currentDayNumber = Math.max(
    1,
    Math.min(duration, offsetFromStart + 1),
  );
  const elapsedDays = Math.max(0, Math.min(duration, offsetFromStart + 1));
  const isFinished = today > endDay;
  const todayEntry = days[currentDayNumber - 1]!;

  const milestones: StreakMilestone[] = [
    ...STREAK_MILESTONES.map((m) => ({
      id: m.id,
      kind: "streak" as const,
      threshold: m.days,
      title: m.title,
      subtitle: m.subtitle,
      badgeValue: m.days === 1 ? "DAY 1" : `${m.days} DAYS`,
      unlocked: streakUnlockDates.has(m.days),
      unlockedDate: streakUnlockDates.get(m.days) ?? null,
    })),
    ...VOLUME_MILESTONES.map((m) => ({
      id: m.id,
      kind: "volume" as const,
      threshold: m.reps,
      title: m.title,
      subtitle: m.subtitle,
      badgeValue: `${m.reps.toLocaleString("en-US")} REPS`,
      unlocked: volumeUnlockDates.has(m.reps),
      unlockedDate: volumeUnlockDates.get(m.reps) ?? null,
    })),
  ];

  const unlockedList = milestones.filter((m) => m.unlocked);
  const latestUnlockedMilestone =
    unlockedList.length > 0
      ? [...unlockedList].sort((a, b) => {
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

export function buildMilestoneSummaryText(
  snapshot: StreakChallengeSnapshot,
  milestone: StreakMilestone | null,
): string {
  const duration = snapshot.config.durationDays;
  const headline = milestone
    ? `${milestone.title} (${milestone.badgeValue})`
    : `Day ${snapshot.currentDayNumber} of ${duration}`;
  return [
    `Count My Push — ${headline}`,
    `Streak: ${snapshot.currentStreak}d · Days hit: ${snapshot.daysHit}/${duration} · Total: ${snapshot.totalReps} pushups`,
    `Progressive target: ${snapshot.config.startTarget} -> ${snapshot.config.endTarget}/day`,
  ].join("\n");
}
