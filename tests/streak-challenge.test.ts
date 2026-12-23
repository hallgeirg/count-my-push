import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  buildMilestoneSummaryText,
  createChallengeConfig,
  evaluateStreakChallenge,
  targetForChallengeDay,
} from "../src/lib/streakChallenge";

const START = "2026-12-01";

describe("30-day streak challenge (web)", () => {
  it("computes smooth progressive daily targets from Day 1 to Day 30 with optional recovery days", () => {
    const cfg = createChallengeConfig("steady_builder", START, {
      startTarget: 10,
      endTarget: 40,
      includeRecoveryDays: true,
    });
    expect(targetForChallengeDay(cfg, 1)).toEqual({ target: 10, isRecovery: false });
    expect(targetForChallengeDay(cfg, 30)).toEqual({ target: 40, isRecovery: false });

    const day7 = targetForChallengeDay(cfg, 7);
    expect(day7.isRecovery).toBe(true);
    expect(day7.target).toBeLessThan(targetForChallengeDay(cfg, 6).target);
    expect(day7.target).toBeGreaterThanOrEqual(5);

    const day15 = targetForChallengeDay(cfg, 15);
    expect(day15.isRecovery).toBe(false);
    expect(day15.target).toBeGreaterThan(10);
    expect(day15.target).toBeLessThan(40);
  });

  it("tracks active streak ending yesterday when today is not yet completed", () => {
    const cfg = createChallengeConfig("daily_habit", START, {
      startTarget: 20,
      endTarget: 20,
    });
    const totals = new Map<string, number>([
      [addCalendarDays(START, 0), 20],
      [addCalendarDays(START, 1), 25],
      [addCalendarDays(START, 2), 20],
      [addCalendarDays(START, 3), 5], // today partial
    ]);
    const snap = evaluateStreakChallenge(cfg, totals, addCalendarDays(START, 3));
    expect(snap.currentDayNumber).toBe(4);
    expect(snap.daysHit).toBe(3);
    expect(snap.currentStreak).toBe(3);
    expect(snap.todayHit).toBe(false);
    expect(snap.days[3]!.state).toBe("today");
    expect(snap.milestones.find((m) => m.id === "streak_3")?.unlocked).toBe(true);
    expect(snap.milestones.find((m) => m.id === "streak_7")?.unlocked).toBe(false);
  });

  it("unlocks 30-day finisher and volume milestones when all 30 progressive targets are met", () => {
    const cfg = createChallengeConfig("progressive_ramp", START, {
      startTarget: 20,
      endTarget: 60,
      includeRecoveryDays: false,
    });
    const totals = new Map<string, number>();
    for (let i = 0; i < 30; i++) {
      const { target } = targetForChallengeDay(cfg, i + 1);
      totals.set(addCalendarDays(START, i), target);
    }
    const snap = evaluateStreakChallenge(cfg, totals, addCalendarDays(START, 29));
    expect(snap.daysHit).toBe(30);
    expect(snap.currentStreak).toBe(30);
    expect(snap.longestStreak).toBe(30);
    expect(snap.totalReps).toBe(snap.plannedTotalReps);
    expect(snap.totalReps).toBeGreaterThanOrEqual(1000);
    expect(snap.milestones.find((m) => m.id === "streak_30")?.unlocked).toBe(true);
    expect(snap.milestones.find((m) => m.id === "volume_1000")?.unlocked).toBe(true);
    // Day 30 unlocks streak_30 (latest date, streak prioritized over volume on ties)
    expect(snap.latestUnlockedMilestone?.id).toBe("streak_30");

    const text = buildMilestoneSummaryText(snap, snap.milestones.find((m) => m.id === "streak_30")!);
    expect(text).toContain("30-Day Finisher");
    expect(text).toContain("30/30");
  });

  it("picks the most recently unlocked milestone by date rather than static array order", () => {
    const cfg = createChallengeConfig("daily_habit", START, {
      startTarget: 25,
      endTarget: 25,
    });
    // Day 4 crosses 100 reps; Day 7 unlocks Week 1 Complete (streak_7)
    const totals = new Map<string, number>();
    for (let i = 0; i < 7; i++) {
      totals.set(addCalendarDays(START, i), 25);
    }
    const snap = evaluateStreakChallenge(cfg, totals, addCalendarDays(START, 6));
    expect(snap.milestones.find((m) => m.id === "volume_100")?.unlockedDate).toBe(
      addCalendarDays(START, 3),
    );
    expect(snap.milestones.find((m) => m.id === "streak_7")?.unlockedDate).toBe(
      addCalendarDays(START, 6),
    );
    expect(snap.latestUnlockedMilestone?.id).toBe("streak_7");
  });

  it("resets current streak after a missed day while preserving longestStreak", () => {
    const cfg = createChallengeConfig("daily_habit", START, {
      startTarget: 15,
      endTarget: 15,
    });
    const totals = new Map<string, number>([
      [addCalendarDays(START, 0), 15],
      [addCalendarDays(START, 1), 15],
      [addCalendarDays(START, 2), 15],
      // day 3 missed (0)
      [addCalendarDays(START, 4), 15],
    ]);
    const snap = evaluateStreakChallenge(cfg, totals, addCalendarDays(START, 4));
    expect(snap.longestStreak).toBe(3);
    expect(snap.currentStreak).toBe(1);
    expect(snap.days[3]!.state).toBe("missed");
  });
});
