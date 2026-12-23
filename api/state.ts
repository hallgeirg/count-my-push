import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getPeriodBounds, resolveTimeZone } from "./_lib/buckets.js";
import { getSql } from "./_lib/db.js";
import { sendJson } from "./_lib/json.js";

function normalizeQuickAdd(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [10, 20, 30];
  const nums = raw
    .map((n) => (typeof n === "number" ? Math.floor(n) : Number.NaN))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (nums.length === 0) return [10, 20, 30];
  return nums.slice(0, 4);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    const tz = resolveTimeZone(
      typeof req.query.tz === "string" ? req.query.tz : undefined,
    );
    const historyFrom =
      typeof req.query.historyFrom === "string"
        ? req.query.historyFrom
        : undefined;
    const b = getPeriodBounds(tz, new Date(), historyFrom);
    const sql = getSql();

    const goalsRows = await sql`
      SELECT daily_goal AS "dailyGoal", weekly_goal AS "weeklyGoal", monthly_goal AS "monthlyGoal"
      FROM goals WHERE id = 1
    `;
    const goalsRow = goalsRows[0] as
      | { dailyGoal: number; weeklyGoal: number; monthlyGoal: number }
      | undefined;
    if (!goalsRow) {
      sendJson(res, 500, { error: "Goals not initialized. Run db/001_init.sql." });
      return;
    }

    const settingsRows = await sql`
      SELECT quick_add AS "quickAdd" FROM settings WHERE id = 1
    `;
    const settingsRow = settingsRows[0] as { quickAdd: unknown } | undefined;
    if (!settingsRow) {
      sendJson(res, 500, {
        error: "Settings not initialized. Run db/001_init.sql.",
      });
      return;
    }

    const [dayRows, weekRows, monthRows, historyRows] = await Promise.all([
      sql`
        SELECT COALESCE(SUM(count), 0)::int AS total FROM entries
        WHERE performed_at >= ${b.dayStart} AND performed_at < ${b.dayEndExclusive}
      `,
      sql`
        SELECT COALESCE(SUM(count), 0)::int AS total FROM entries
        WHERE performed_at >= ${b.weekStart} AND performed_at < ${b.weekEndExclusive}
      `,
      sql`
        SELECT COALESCE(SUM(count), 0)::int AS total FROM entries
        WHERE performed_at >= ${b.monthStart} AND performed_at < ${b.monthEndExclusive}
      `,
      sql`
        SELECT count, performed_at AS "performedAt"
        FROM entries
        WHERE performed_at >= ${b.historyStart} AND performed_at < ${b.dayEndExclusive}
      `,
    ]);

    const dayFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const historyTotals = new Map<string, number>();
    for (const row of historyRows as { count: number; performedAt: Date | string }[]) {
      const date =
        row.performedAt instanceof Date
          ? row.performedAt
          : new Date(row.performedAt);
      const day = dayFormatter.format(date);
      historyTotals.set(day, (historyTotals.get(day) ?? 0) + Number(row.count));
    }
    const dailyHistory = [...historyTotals.entries()]
      .sort(([a], [bDay]) => (a < bDay ? -1 : a > bDay ? 1 : 0))
      .map(([day, total]) => ({ day, total }));
    const historyStartDay = dayFormatter.format(b.historyStart);

    const recent = await sql`
      SELECT id, count, performed_at AS "performedAt"
      FROM entries
      ORDER BY performed_at DESC, id DESC
      LIMIT 25
    `;

    const d = dayRows[0] as { total: number } | undefined;
    const w = weekRows[0] as { total: number } | undefined;
    const m = monthRows[0] as { total: number } | undefined;

    sendJson(res, 200, {
      timeZone: tz,
      goals: {
        dailyGoal: goalsRow.dailyGoal,
        weeklyGoal: goalsRow.weeklyGoal,
        monthlyGoal: goalsRow.monthlyGoal,
      },
      quickAdd: normalizeQuickAdd(settingsRow.quickAdd),
      totals: {
        daily: d?.total ?? 0,
        weekly: w?.total ?? 0,
        monthly: m?.total ?? 0,
      },
      historyStartDay,
      dailyHistory,
      recentEntries: (
        recent as {
          id: bigint | number;
          count: number;
          performedAt: Date | string;
        }[]
      ).map((r) => ({
        id: Number(r.id),
        count: r.count,
        performedAt:
          r.performedAt instanceof Date
            ? r.performedAt.toISOString()
            : new Date(r.performedAt).toISOString(),
      })),
    });
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: "Server error" });
  }
}
