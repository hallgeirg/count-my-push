import { describe, expect, it } from "vitest";
import { addDays, fromDayKey } from "./dates";
import { emptyData } from "../store/migrate";
import { goalTotals, todayPlan } from "./progression";
import {
  activeChallengeTargetForDay,
  buildMobileMilestoneShareText,
  createStreakChallengeConfig,
  evaluateStreakChallenge,
  targetForChallengeDay,
} from "./streakChallenge";
import type { AppData } from "./types";

const START = "2026-12-01"; // Tuesday

function makeData(partial: Partial<AppData> = {}): AppData {
  return { ...emptyData(START), onboarded: true, ...partial };
}

const pushups = (d: AppData, now: Date) => todayPlan(d, now).goals.find((g) => g.goal.id === "pushups")!;

describe("30-day streak challenge (mobile)", () => {
  it("computes progressive daily targets and lighter weekly recovery days", () => {
    const cfg = createStreakChallengeConfig("steady_builder", START, {
      startTarget: 10,
      endTarget: 40,
      includeRecoveryDays: true,
    });
    expect(targetForChallengeDay(cfg, 1)).toEqual({ target: 10, isRecovery: false });
    expect(targetForChallengeDay(cfg, 7).isRecovery).toBe(true);
    expect(targetForChallengeDay(cfg, 14).isRecovery).toBe(true);
    expect(targetForChallengeDay(cfg, 30)).toEqual({ target: 40, isRecovery: false });
  });

  it("counts both daily pushup entries and push workout sessions toward challenge days", () => {
    const d = makeData({
      entries: [{ id: "e1", goalId: "pushups", count: 10, day: START, at: fromDayKey(START).toISOString() }],
      sessions: [
        {
          id: "s1",
          day: START,
          at: fromDayKey(START).toISOString(),
          prescription: { kind: "push", levelIndex: 1, sets: 3, reps: 5 },
          sets: [5, 5, 5],
          effort: "good",
        },
        {
          id: "s2",
          day: START,
          at: fromDayKey(START).toISOString(),
          prescription: { kind: "squat", levelIndex: 0, sets: 3, reps: 10 },
          sets: [10, 10, 10],
          effort: "good",
        },
      ],
    });
    const totals = goalTotals(d, "pushups");
    expect(totals.get(START)).toBe(25);
  });

  it("drives the pushup goal when syncDailyTarget is enabled inside the 30-day window", () => {
    const cfg = createStreakChallengeConfig("progressive_ramp", START, {
      startTarget: 20,
      endTarget: 50,
      includeRecoveryDays: false,
      syncDailyTarget: true,
    });
    const day10 = addDays(START, 9);
    const expected = targetForChallengeDay(cfg, 10).target;
    expect(activeChallengeTargetForDay(cfg, day10)).toBe(expected);
    expect(activeChallengeTargetForDay(cfg, addDays(START, 30))).toBeNull();

    const plan = pushups(makeData({ streakChallenge: cfg }), fromDayKey(day10));
    expect(plan.fromChallenge).toBe(true);
    expect(plan.target).toBe(expected);

    const unsynced = pushups(
      makeData({ streakChallenge: { ...cfg, syncDailyTarget: false } }),
      fromDayKey(day10),
    );
    expect(unsynced.target).not.toBe(expected);
  });

  it("unlocks Norwegian milestones and formats clean share text", () => {
    const cfg = createStreakChallengeConfig("daily_habit", START, {
      startTarget: 20,
      endTarget: 20,
    });
    const totals = new Map<string, number>();
    for (let i = 0; i < 7; i++) {
      totals.set(addDays(START, i), 20);
    }
    const snap = evaluateStreakChallenge(cfg, totals, addDays(START, 6));
    expect(snap.currentStreak).toBe(7);
    expect(snap.totalReps).toBe(140);
    expect(snap.milestones.find((m) => m.id === "streak_7")?.unlocked).toBe(true);
    expect(snap.milestones.find((m) => m.id === "volume_100")?.unlocked).toBe(true);

    const text = buildMobileMilestoneShareText(
      snap,
      snap.milestones.find((m) => m.id === "streak_7")!,
    );
    expect(text).toContain("Uke 1 fullført");
    expect(text).toContain("7/30");
    // Day 7 unlocks streak_7 after Day 5's volume_100
    expect(snap.latestUnlockedMilestone?.id).toBe("streak_7");
  });

  it("schedules pushups on the push day, and counts the session, while a synced challenge is active", () => {
    const monday = "2026-11-30"; // Monday (heavy push day)
    const cfg = createStreakChallengeConfig("daily_habit", monday, {
      startTarget: 15,
      endTarget: 15,
      syncDailyTarget: true,
    });
    const d = makeData({
      startDay: monday,
      streakChallenge: cfg,
      sessions: [
        {
          id: "push-mon",
          day: monday,
          at: fromDayKey(monday).toISOString(),
          prescription: { kind: "push", levelIndex: 1, sets: 3, reps: 5 },
          sets: [5, 5, 5],
          effort: "good",
        },
      ],
    });
    expect(pushups(d, fromDayKey(monday))).toMatchObject({ scheduled: true, fromChallenge: true, target: 15, done: 15 });
  });
});
