import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getPeriodBounds } from "../api/_lib/buckets.js";
import entriesHandler from "../api/entries.js";
import stateHandler from "../api/state.js";
import { call, useTestDb } from "./health/harness.js";

describe("GET /api/state dailyHistory", () => {
  let dbHandle: Awaited<ReturnType<typeof useTestDb>>;

  beforeEach(async () => {
    dbHandle = await useTestDb();
  });

  afterEach(async () => {
    await dbHandle.close();
  });

  it("aggregates daily pushup totals across the last 35 days in the requested timezone", async () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    const fiftyDaysAgo = new Date(now.getTime() - 50 * 24 * 60 * 60 * 1000);

    await dbHandle.db.query(
      "INSERT INTO entries (count, performed_at) VALUES ($1, $2), ($3, $4), ($5, $6), ($7, $8), ($9, $10)",
      [
        15,
        now.toISOString(),
        10,
        now.toISOString(),
        20,
        yesterday.toISOString(),
        30,
        tenDaysAgo.toISOString(),
        99,
        fiftyDaysAgo.toISOString(),
      ],
    );

    const res = await call(stateHandler, {
      method: "GET",
      query: { tz: "UTC" },
    });

    expect(res.status).toBe(200);
    expect(res.body.totals.daily).toBe(25);

    const fmt = (d: Date) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);

    const byDay = new Map<string, number>(
      (res.body.dailyHistory as Array<{ day: string; total: number }>).map(
        (r) => [r.day, r.total],
      ),
    );
    expect(byDay.get(fmt(now))).toBe(25);
    expect(byDay.get(fmt(yesterday))).toBe(20);
    expect(byDay.get(fmt(tenDaysAgo))).toBe(30);
    // Outside default 35-day window
    expect(byDay.has(fmt(fiftyDaysAgo))).toBe(false);

    // Expanding the window with `historyFrom` includes completed older challenges
    const extended = await call(stateHandler, {
      method: "GET",
      query: { tz: "UTC", historyFrom: fmt(fiftyDaysAgo) },
    });
    expect(extended.status).toBe(200);
    const extendedMap = new Map<string, number>(
      (extended.body.dailyHistory as Array<{ day: string; total: number }>).map(
        (r) => [r.day, r.total],
      ),
    );
    expect(extendedMap.get(fmt(fiftyDaysAgo))).toBe(99);
  });

  it("deduplicates retried POST /api/entries using idempotencyKey without creating duplicate rows", async () => {
    const key = "cam-retry-test-key-1234";
    const first = await call(entriesHandler, {
      method: "POST",
      body: { count: 12, idempotencyKey: key },
    });
    expect(first.status).toBe(201);

    const retry = await call(entriesHandler, {
      method: "POST",
      body: { count: 12, idempotencyKey: key },
    });
    expect(retry.status).toBe(200);
    expect(retry.body.entry.id).toBe(first.body.entry.id);

    const conflict = await call(entriesHandler, {
      method: "POST",
      body: { count: 20, idempotencyKey: key },
    });
    expect(conflict.status).toBe(409);

    const state = await call(stateHandler, {
      method: "GET",
      query: { tz: "UTC", historyFrom: "2026-99-99" },
    });
    expect(state.status).toBe(200);
    expect(state.body.totals.daily).toBe(12);
    expect(state.body.historyStartDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("getPeriodBounds DST handling", () => {
  it("handles spring-forward-at-midnight DST transitions (America/Santiago 2026-09-06)", () => {
    const noonSantiago = new Date("2026-09-06T15:00:00Z");
    const bounds = getPeriodBounds("America/Santiago", noonSantiago);
    const localDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(bounds.dayStart);
    expect(localDay).toBe("2026-09-06");
  });
});
