import { afterEach, describe, expect, it } from "vitest";
import { addDays, fromDayKey } from "../program/dates";
import { goalTargetForWeek, goalTotals, goalsOnDay, startingPrescription, todayPlan } from "../program/progression";
import { createStreakChallengeConfig } from "../program/streakChallenge";
import type { AppData, Goal } from "../program/types";
import { completeSetup, logEntry, restartProgram, saveGoal, setSchedule, setStreakChallenge } from "./changes";
import { emptyData, migrate } from "./migrate";

// 2026-11-16 is a Monday.
const MONDAY = "2026-11-16";
const day = (offset: number) => addDays(MONDAY, offset);

function data(partial: Partial<AppData> = {}): AppData {
  return { ...emptyData(MONDAY), onboarded: true, ...partial };
}

const log = (d: AppData, goalId: string, count: number, offset: number) =>
  logEntry(d, goalId, count, fromDayKey(day(offset)));

const situps: Goal = {
  id: "situps",
  name: "Situps",
  unit: "reps",
  target: 20,
  targetWeek: 0,
  days: [0, 1, 2, 3, 4, 5, 6],
  quickAdd: [10],
  adaptive: true,
};

describe("a new goal", () => {
  it("is not judged on the days before it was added", () => {
    let d = saveGoal(data(), situps, day(4));
    for (const i of [4, 5, 6]) d = log(d, "situps", 20, i);
    expect(goalTargetForWeek(d, d.goals.find((g) => g.id === "situps")!, 1)).toBe(22);
  });

  it("is not lowered because it was added late in the evening", () => {
    const d = saveGoal(data(), situps, day(6));
    expect(goalTargetForWeek(d, d.goals[1]!, 1)).toBe(20);
    expect(goalTargetForWeek(log(d, "situps", 20, 6), d.goals[1]!, 1)).toBe(22);
  });

  it("has no target on the days before it was added", () => {
    const d = saveGoal(data(), situps, day(4));
    const on = (offset: number) => goalsOnDay(d, day(offset)).find((g) => g.goal.id === "situps")!.scheduled;
    expect([on(3), on(4)]).toEqual([false, true]);
  });

  it("starts from its target when added in a later week", () => {
    const d = saveGoal(data(), situps, day(16));
    expect(goalTargetForWeek(d, d.goals[1]!, 2)).toBe(20);
  });
});

describe("a changed goal", () => {
  it("applies a new target from today, without counting earlier days against it", () => {
    let d = data();
    for (const i of [1, 2, 3]) d = log(d, "pushups", 10, i);
    d = saveGoal(d, { ...d.goals[0]!, target: 40 }, day(4));
    for (const i of [4, 5, 6]) d = log(d, "pushups", 40, i);
    expect(goalTargetForWeek(d, d.goals[0]!, 1)).toBe(42);
  });

  it("keeps the week's review when only the name or buttons change", () => {
    let d = data();
    for (const i of [1, 2, 3, 4, 5, 6]) d = log(d, "pushups", 10, i);
    const renamed = saveGoal(d, { ...d.goals[0]!, quickAdd: [1, 2, 3] }, day(6));
    expect(renamed.goals[0]).toEqual({ ...d.goals[0], quickAdd: [1, 2, 3] });
    expect(goalTargetForWeek(renamed, renamed.goals[0]!, 1)).toBe(12);
  });
});

describe("a changed weekly plan", () => {
  const thursday = fromDayKey(day(3));

  it("does not turn earlier days into forgotten workouts that were never planned", () => {
    const done = data({
      schedule: ["push", null, null, null, null, null, null],
      sessions: [
        { id: "p", day: MONDAY, at: fromDayKey(MONDAY).toISOString(), prescription: startingPrescription("push"), sets: [5, 5, 5], effort: "good" },
      ],
    });
    const d = setSchedule(done, ["squat", "core", null, "push", null, null, null], day(3));
    expect(todayPlan(d, thursday)).toMatchObject({ workout: "push", catchUp: [] });
    expect(todayPlan(d, fromDayKey(day(7))).workout).toBe("squat");
  });

  it("still remembers a workout missed under the old plan, also after several changes", () => {
    let d = data({ schedule: ["push", null, null, null, null, null, null] });
    d = setSchedule(d, [null, null, null, "core", null, null, null], day(2));
    d = setSchedule(d, ["core", null, null, "squat", null, null, null], day(3));
    expect(todayPlan(d, thursday)).toMatchObject({ workout: "squat", catchUp: ["push"] });
  });
});

describe("a workout moved to a later day", () => {
  const push = (offset: number) => ({
    id: `p${offset}`, day: day(offset), at: fromDayKey(day(offset)).toISOString(), prescription: startingPrescription("push"), sets: [5, 5, 5], effort: "good" as const,
  });
  const on = (d: AppData, offset: number) => {
    const { workout, catchUp } = todayPlan(d, fromDayKey(day(offset)));
    return { workout, catchUp };
  };
  const old = data({ schedule: ["push", null, null, null, null, null, null] });

  it("is one workout, whichever day is tapped first", () => {
    const mondayFirst = setSchedule(setSchedule(old, Array(7).fill(null), day(1)), [null, null, "push", null, null, null, null], day(1));
    const wednesdayFirst = setSchedule(setSchedule(old, ["push", null, "push", null, null, null, null], day(1)), [null, null, "push", null, null, null, null], day(1));
    for (const d of [mondayFirst, wednesdayFirst]) {
      expect(on(d, 1)).toEqual({ workout: null, catchUp: [] });
      expect(on(d, 2)).toEqual({ workout: "push", catchUp: [] });
      expect(on(d, 3)).toEqual({ workout: null, catchUp: ["push"] });
      expect(on({ ...d, sessions: [push(2)] }, 3)).toEqual({ workout: null, catchUp: [] });
    }
  });

  it("is not forgotten when it was done before it was moved", () => {
    const d = setSchedule({ ...old, sessions: [push(0)] }, [null, null, null, "push", null, null, null], day(1));
    expect(on(d, 4)).toEqual({ workout: null, catchUp: [] });
  });

  it("is one workout in a first week that started midweek", () => {
    const core = (offset: number) => ({ ...push(offset), id: `c${offset}`, prescription: startingPrescription("core") });
    // Started Wednesday with situps Tuesday, Thursday and Saturday; Thursday is missed and moved to Sunday.
    const started = data({ startDay: day(2), schedule: [null, "core", null, "core", null, "core", null] });
    const d = setSchedule(started, [null, "core", null, null, null, "core", "core"], day(4));
    expect(on(d, 4)).toEqual({ workout: null, catchUp: [] });
    expect(on({ ...d, sessions: [core(5), core(6)] }, 6)).toEqual({ workout: "core", catchUp: [] });
    expect(on(started, 4)).toEqual({ workout: null, catchUp: ["core"] });
  });

  it("counts an extra workout as one more", () => {
    const d = setSchedule({ ...old, sessions: [push(0)] }, ["push", null, "push", null, null, null, null], day(1));
    expect(on(d, 3)).toEqual({ workout: null, catchUp: ["push"] });
  });
});

describe("setup and restart", () => {
  it("starts week 1 when setup is finished, with the targets shown there", () => {
    const opened = emptyData(MONDAY);
    const d = completeSetup(opened, { goals: opened.goals, schedule: opened.schedule, levelOverrides: {} }, day(17));
    expect(d).toMatchObject({ onboarded: true, startDay: day(17) });
    expect(todayPlan(d, fromDayKey(day(17)))).toMatchObject({ week: 0, catchUp: [] });
    expect(goalsOnDay(d, day(17))[0]!.target).toBe(10);
  });

  it("keeps the target reached, the log and the streak challenge when the programme restarts", () => {
    let d = data({ streakChallenge: createStreakChallengeConfig("daily_habit", day(5)) });
    for (const i of [1, 2, 3, 4, 5, 6]) d = log(d, "pushups", 10, i);
    const r = restartProgram(d, day(7));
    expect(r).toMatchObject({ onboarded: false, startDay: day(7), entries: d.entries, streakChallenge: d.streakChallenge });
    expect(r.goals[0]!.target).toBe(12);
  });
});

describe("the 30-day challenge", () => {
  it("brings the pushup goal back when it was removed", () => {
    const cfg = createStreakChallengeConfig("daily_habit", MONDAY);
    const d = setStreakChallenge(data({ goals: [situps] }), cfg, MONDAY);
    expect(d.goals.map((g) => g.id)).toEqual(["situps", "pushups"]);
    expect(setStreakChallenge(d, null, MONDAY).goals).toHaveLength(2);
  });
});

describe("setup during the 30-day challenge", () => {
  it("keeps the pushup goal while the challenge runs, but not after its last day", () => {
    const d = data({ streakChallenge: createStreakChallengeConfig("daily_habit", MONDAY) });
    const setup = { goals: [situps], schedule: d.schedule, levelOverrides: {} };
    expect(completeSetup(d, setup, day(29)).goals.map((g) => g.id)).toEqual(["situps", "pushups"]);
    expect(completeSetup(d, setup, day(30)).goals.map((g) => g.id)).toEqual(["situps"]);
  });
});

describe("days and time zones", () => {
  const tz = process.env.TZ;
  afterEach(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  it("logs on the local day on both sides of midnight", () => {
    process.env.TZ = "Europe/Oslo";
    let d = logEntry(data(), "pushups", 5, new Date("2026-11-17T22:59:00Z"));
    d = logEntry(d, "pushups", 7, new Date("2026-11-17T23:01:00Z"));
    expect([...goalTotals(d, "pushups")]).toEqual([["2026-11-17", 5], ["2026-11-18", 7]]);
  });

  it("keeps logged days when the phone moves to another time zone", () => {
    process.env.TZ = "Europe/Oslo";
    const at = "2026-11-17T23:30:00.000Z"; // 00:30 on the 18th in Oslo
    const d = migrate({ version: 1, startDay: MONDAY, pushEntries: [{ id: "a", count: 10, at }] });
    process.env.TZ = "America/New_York";
    expect(new Date(at).getDate()).toBe(17);
    expect([...goalTotals(migrate(JSON.parse(JSON.stringify(d))), "pushups")]).toEqual([["2026-11-18", 10]]);
  });

  it("logs a forgotten day on that day", () => {
    const d = logEntry(data(), "pushups", 5, fromDayKey(day(3)), day(2));
    expect(d.entries[0]).toMatchObject({ day: day(2), at: fromDayKey(day(2)).toISOString() });
  });
});
