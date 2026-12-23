export type AppState = {
  timeZone: string;
  goals: {
    dailyGoal: number;
    weeklyGoal: number;
    monthlyGoal: number;
  };
  quickAdd: number[];
  totals: {
    daily: number;
    weekly: number;
    monthly: number;
  };
  /** Earliest local YYYY-MM-DD covered by `dailyHistory` (inclusive). */
  historyStartDay?: string;
  /** Optional aggregated daily totals for 30-day streak tracking. */
  dailyHistory?: Array<{
    day: string;
    total: number;
  }>;
  recentEntries: Array<{
    id: number;
    count: number;
    performedAt: string;
  }>;
};
