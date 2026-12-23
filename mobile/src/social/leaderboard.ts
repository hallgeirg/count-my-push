import type { Leaderboard } from "./types";

/** Whether an answer ranks the chosen exercise. Servers older than exercises always rank pushups and don't say so. */
export function isLeaderboardFor(board: Leaderboard, exercise: string): boolean {
  return (board.exercise ?? "pushups") === exercise;
}
