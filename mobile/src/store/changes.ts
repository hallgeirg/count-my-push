import { GOAL_PRESETS } from "../program/catalog";
import { addDays, dayKey, fromDayKey, mondayOf, programWeek, weekdayIndex } from "../program/dates";
import { goalTargetForWeek, weekPlan } from "../program/progression";
import {
  PUSHUP_GOAL_ID,
  type AppData,
  type DayKey,
  type Goal,
  type StreakChallengeConfig,
  type WorkoutKind,
} from "../program/types";
import { emptyData, goalFromPreset, newId } from "./migrate";

/** The programme week a day falls in, never negative. */
export function weekOf(data: Pick<AppData, "startDay">, day: DayKey): number {
  return Math.max(0, programWeek(data.startDay, day));
}

/** Logs an amount now, or at noon of an earlier `day`. */
export function logEntry(data: AppData, goalId: string, count: number, now: Date, day?: DayKey): AppData {
  const today = dayKey(now);
  const on = day ?? today;
  const entry = { id: newId(), goalId, count, day: on };
  const logged = on === today ? { ...entry, at: now.toISOString() } : { ...entry, at: fromDayKey(on).toISOString(), late: true as const };
  return { ...data, entries: [...data.entries, logged] };
}

/**
 * Adds or changes a goal. A new target, new days or a new way of adjusting starts today, so the
 * weekly review never judges days from before the goal looked like this.
 */
export function saveGoal(data: AppData, goal: Goal, today: DayKey): AppData {
  const week = weekOf(data, today);
  const old = data.goals.find((g) => g.id === goal.id);
  if (!old) return { ...data, goals: [...data.goals, { ...goal, targetWeek: week, since: today }] };
  const sameRules =
    old.unit === goal.unit &&
    old.adaptive === goal.adaptive &&
    old.days.join() === goal.days.join() &&
    goalTargetForWeek(data, old, week) === goal.target;
  const next = sameRules
    ? { ...old, name: goal.name, quickAdd: goal.quickAdd }
    : { ...goal, targetWeek: week, since: today };
  return { ...data, goals: data.goals.map((g) => (g.id === goal.id ? next : g)) };
}

/** Changes the weekly plan from today on; earlier days this week keep what was planned then. */
export function setSchedule(data: AppData, schedule: (WorkoutKind | null)[], today: DayKey): AppData {
  const monday = mondayOf(today);
  const current = weekPlan(data, monday);
  const before = (data.planThisWeek?.monday === monday ? data.planThisWeek.before : undefined) ?? current;
  const passed = current.slice(0, weekdayIndex(today));
  return { ...data, schedule, planThisWeek: { monday, before, workouts: [...passed, ...schedule.slice(passed.length)] } };
}

export type Setup = Pick<AppData, "goals" | "schedule" | "levelOverrides">;

/**
 * Week 1 starts the day setup is finished, with the targets shown there. A running 30-day
 * challenge keeps the pushup goal it is logged on, also when it was left out in setup.
 */
export function completeSetup(data: AppData, setup: Setup, today: DayKey): AppData {
  const kept =
    challengeRunning(data, today) && !setup.goals.some((g) => g.id === PUSHUP_GOAL_ID)
      ? data.goals.filter((g) => g.id === PUSHUP_GOAL_ID)
      : [];
  return {
    ...data,
    ...setup,
    goals: [...setup.goals, ...kept].map((g) => ({ ...g, targetWeek: 0, since: today })),
    startDay: today,
    planThisWeek: null,
    onboarded: true,
  };
}

/** Clears levels and sessions and opens setup again. Goals keep the target they had reached. */
export function restartProgram(data: AppData, today: DayKey): AppData {
  const week = weekOf(data, today);
  return {
    ...emptyData(today),
    goals: data.goals.map((g) => ({ ...g, target: goalTargetForWeek(data, g, week), targetWeek: 0, since: today })),
    entries: data.entries,
    schedule: data.schedule,
    streakChallenge: data.streakChallenge ?? null,
  };
}

/** The 30-day challenge has not reached its last day yet. */
export function challengeRunning(data: Pick<AppData, "streakChallenge">, today: DayKey): boolean {
  const c = data.streakChallenge;
  return !!c && today < addDays(c.startDay, c.durationDays);
}

/** Sets or ends the 30-day challenge. It counts pushups, so there must be a pushup goal to log on. */
export function setStreakChallenge(
  data: AppData,
  challenge: StreakChallengeConfig | null,
  today: DayKey,
): AppData {
  const next = { ...data, streakChallenge: challenge };
  if (!challenge || data.goals.some((g) => g.id === PUSHUP_GOAL_ID)) return next;
  return saveGoal(next, goalFromPreset(GOAL_PRESETS.find((p) => p.id === PUSHUP_GOAL_ID)!), today);
}
