import { describe, expect, it } from "vitest";
import { dayKey } from "../program/dates";
import type { LogEntry, SessionLog } from "../program/types";
import { buildSyncPayload } from "./syncPayload";

// Local noon on Monday 2026-11-16.
const NOW = new Date(2026, 10, 16, 12);

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

const entry = (id: string, goalId: string, count: number, iso: string): LogEntry => ({
  id,
  goalId,
  count,
  at: iso,
  day: dayKey(new Date(iso)),
});

function session(partial: Partial<SessionLog> = {}): SessionLog {
  return {
    id: "s1",
    day: "2026-11-16",
    at: at(2026, 11, 16, 8),
    prescription: { kind: "push", levelIndex: 2, sets: 3, reps: 5 },
    sets: [5, 5, 4],
    effort: "good",
    ...partial,
  };
}

describe("buildSyncPayload", () => {
  it("sends a 120-day window ending today", () => {
    const p = buildSyncPayload({ entries: [], sessions: [] }, NOW);
    expect(p.today).toBe("2026-11-16");
    expect(p.since).toBe("2026-07-20");
  });

  it("adds the local day to entries and drops those before the window", () => {
    const p = buildSyncPayload(
      {
        entries: [
          entry("old", "pushups", 10, at(2026, 7, 19)),
          entry("first", "pushups", 10, at(2026, 7, 20, 0)),
          entry("late", "pushups", 20, at(2026, 11, 15, 23)),
        ],
        sessions: [],
      },
      NOW,
    );
    expect(p.entries).toEqual([
      { id: "first", exercise: "pushups", count: 10, at: at(2026, 7, 20, 0), day: "2026-07-20" },
      { id: "late", exercise: "pushups", count: 20, at: at(2026, 11, 15, 23), day: "2026-11-15" },
    ]);
  });

  it("leaves out entries the API would reject and custom goals", () => {
    const p = buildSyncPayload(
      {
        entries: [
          entry("zero", "pushups", 0, at(2026, 11, 16)),
          entry("huge", "plank", 3601, at(2026, 11, 16)),
          entry("ok", "pushups", 500, at(2026, 11, 16)),
          entry("plank", "plank", 3600, at(2026, 11, 16)),
          entry("custom", "m4k2-abc123", 10, at(2026, 11, 16)),
        ],
        sessions: [],
      },
      NOW,
    );
    expect(p.entries.map((e) => [e.id, e.exercise])).toEqual([
      ["ok", "pushups"],
      ["plank", "plank"],
    ]);
  });

  it("does not reach back before this phone started when a forgotten day is logged", () => {
    const late = { ...entry("late", "pushups", 10, at(2026, 11, 15)), late: true as const };
    const p = buildSyncPayload({ entries: [late], sessions: [] }, NOW, "2026-11-16");
    expect(p).toMatchObject({ since: "2026-11-16", entries: [] });
    // Once tracked, the forgotten day is sent like any other.
    expect(buildSyncPayload({ entries: [late], sessions: [] }, NOW, "2026-11-10").entries).toHaveLength(1);
  });

  it("keeps the day an entry was logged on when the phone has moved to another time zone", () => {
    const moved = { ...entry("late", "pushups", 10, at(2026, 11, 15, 23)), day: "2026-11-14" };
    expect(buildSyncPayload({ entries: [moved], sessions: [] }, NOW).entries[0]!.day).toBe("2026-11-14");
  });

  it("flattens sessions to the API shape", () => {
    const p = buildSyncPayload(
      { entries: [], sessions: [session(), session({ id: "old", day: "2026-07-01" })] },
      NOW,
    );
    expect(p.sessions).toEqual([
      {
        id: "s1",
        day: "2026-11-16",
        at: at(2026, 11, 16, 8),
        kind: "push",
        levelIndex: 2,
        sets: [5, 5, 4],
        effort: "good",
      },
    ]);
  });

  it("never replaces server history from before this phone started tracking", () => {
    const empty = buildSyncPayload({ entries: [], sessions: [] }, NOW, "2026-11-10");
    expect(empty.since).toBe("2026-11-10");
    expect(empty.entries).toEqual([]);
  });

  it("still includes older local records when the install marker is newer", () => {
    const p = buildSyncPayload(
      { entries: [entry("a", "pushups", 5, new Date(2026, 10, 1, 9).toISOString())], sessions: [] },
      NOW,
      "2026-11-10",
    );
    expect(p.since).toBe("2026-11-01");
    expect(p.entries).toHaveLength(1);
  });
});
