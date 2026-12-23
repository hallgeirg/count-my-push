import { describe, expect, it } from "vitest";
import { isLeaderboardFor } from "./leaderboard";
import type { Leaderboard } from "./types";

const board = (exercise?: string): Leaderboard => ({ from: "2026-12-21", to: "2026-12-23", exercise, rows: [] });

describe("isLeaderboardFor", () => {
  it("rejects a late answer for the exercise picked before", () => {
    expect(isLeaderboardFor(board("pushups"), "plank")).toBe(false);
    expect(isLeaderboardFor(board("plank"), "plank")).toBe(true);
  });

  it("reads an answer without an exercise as pushups", () => {
    expect(isLeaderboardFor(board(), "pushups")).toBe(true);
    expect(isLeaderboardFor(board(), "squats")).toBe(false);
  });
});
