/** Local calendar day, formatted `YYYY-MM-DD`. */
export type DayKey = string;

/** The three structured workouts in the programme. Daily goals are logged separately. */
export type WorkoutKind = "push" | "squat" | "core";

/**
 * How a set or a day felt, measured as reps left "in the tank".
 * - easy: 4 or more reps left
 * - good: 1–3 reps left (the target: "litt igjen i magasinet")
 * - empty: nothing left
 */
export type Effort = "easy" | "good" | "empty";

export type GoalUnit = "reps" | "seconds";

/** A daily goal the user sets up: "50 pushups every weekday", "60 s plank on Saturdays". */
export type Goal = {
  id: string;
  name: string;
  unit: GoalUnit;
  /** Target per scheduled day, from programme week `targetWeek` onwards. */
  target: number;
  targetWeek: number;
  /** First day the weekly review counts: the day the goal was added or its target, days or unit changed. */
  since?: DayKey;
  /** Weekdays the goal applies, Monday = 0 … Sunday = 6. */
  days: number[];
  quickAdd: number[];
  /** Let the app adjust the target every week from hit rate and how it felt. */
  adaptive: boolean;
};

/** The built-in pushup goal, which the camera, push sessions and the 30-day challenge count towards. */
export const PUSHUP_GOAL_ID = "pushups";

export type LogEntry = {
  id: string;
  goalId: string;
  count: number;
  /** The local day it counts for, fixed when logged so travelling across time zones can't move it. */
  day: DayKey;
  /** ISO timestamp. */
  at: string;
  /** Logged afterwards for an earlier day. */
  late?: true;
};

/** What the app asked for in one workout. */
export type Prescription = {
  kind: WorkoutKind;
  levelIndex: number;
  sets: number;
  reps: number;
};

export type SessionLog = {
  id: string;
  day: DayKey;
  /** ISO timestamp of completion. */
  at: string;
  prescription: Prescription;
  /** Reps actually done in each set. */
  sets: number[];
  effort: Effort;
};

/** A manual choice of level that replaces the computed progression from `at` onwards. */
export type LevelOverride = {
  levelIndex: number;
  reps: number;
  at: string;
};

export type StreakChallengePresetId =
  | "steady_builder"
  | "progressive_ramp"
  | "daily_habit";

/** Personal 30-day progressive streak challenge stored locally on the phone. */
export type StreakChallengeConfig = {
  id: string;
  preset: StreakChallengePresetId;
  /** First calendar day (Day 1) of the 30-day challenge. */
  startDay: DayKey;
  durationDays: number;
  startTarget: number;
  endTarget: number;
  /** Lighter 50% active-recovery target on days 7, 14, 21, 28 (min 5). */
  includeRecoveryDays: boolean;
  /** When true, today's progressive challenge target drives the daily pushup target. */
  syncDailyTarget: boolean;
};

export type AppData = {
  version: 2;
  /** The first-run setup has been completed (or skipped). */
  onboarded: boolean;
  /** First day of the programme. Weeks are counted from the Monday of this day's week. */
  startDay: DayKey;
  goals: Goal[];
  entries: LogEntry[];
  /** Optional "how did it feel" rating per goal and day. */
  dailyEffort: Record<string, Record<DayKey, Effort>>;
  /** Monday-first weekly workout plan; `null` is a day without a workout. */
  schedule: (WorkoutKind | null)[];
  sessions: SessionLog[];
  levelOverrides: Partial<Record<WorkoutKind, LevelOverride>>;
  /**
   * This week's workouts when the plan was changed mid-week: days that had already passed keep
   * what was planned then. Ignored once `monday` is no longer this week.
   */
  planThisWeek?: {
    monday: DayKey;
    workouts: (WorkoutKind | null)[];
    /** The week's plan before its first change; tells a moved workout from an extra one. */
    before?: (WorkoutKind | null)[];
  } | null;
  /** Optional active 30-day streak challenge. */
  streakChallenge?: StreakChallengeConfig | null;
};
