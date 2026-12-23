import { useEffect, useMemo, useState } from "react";
import {
  CHALLENGE_PRESETS,
  addCalendarDays,
  calendarDaysBetween,
  createChallengeConfig,
  evaluateStreakChallenge,
  type ChallengePresetId,
  type StreakChallengeConfig,
  type StreakMilestone,
} from "../lib/streakChallenge";
import {
  loadStoredChallenge,
  saveStoredChallenge,
} from "../lib/streakStorage";
import { MilestoneCardModal } from "./MilestoneCardModal";

type Props = {
  todayKey: string;
  /** Calendar day corresponding to `todayTotal` from the latest successful server snapshot. */
  snapshotDayKey: string;
  todayTotal: number;
  dailyGoal: number;
  /** Earliest local YYYY-MM-DD covered by `dailyHistory` from the server. */
  historyStartDay?: string;
  dailyHistory?: Array<{ day: string; total: number }>;
  onApplyDailyGoal: (nextDailyGoal: number) => Promise<void>;
  onHistoryFromChange?: (historyFrom: string | undefined) => void;
};

function sameTotalsRecord(
  a: Record<string, number> | undefined,
  b: Record<string, number>,
): boolean {
  const keysA = a ? Object.keys(a) : [];
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysB) {
    if (!a || a[k] !== b[k]) return false;
  }
  return true;
}

export function StreakChallengeCard({
  todayKey,
  snapshotDayKey,
  todayTotal,
  dailyGoal,
  historyStartDay,
  dailyHistory,
  onApplyDailyGoal,
  onHistoryFromChange,
}: Props) {
  const [config, setConfig] = useState<StreakChallengeConfig | null>(() =>
    loadStoredChallenge(),
  );
  const [expanded, setExpanded] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [preset, setPreset] = useState<ChallengePresetId>("steady_builder");
  const [startTarget, setStartTarget] = useState("15");
  const [endTarget, setEndTarget] = useState("45");
  const [recovery, setRecovery] = useState(true);
  const [syncingGoal, setSyncingGoal] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [shareMilestone, setShareMilestone] = useState<
    StreakMilestone | null | undefined
  >(undefined);

  // Ask App to expand the server history window whenever a challenge starts older than 34 days.
  useEffect(() => {
    if (!onHistoryFromChange) return;
    if (!config) {
      onHistoryFromChange(undefined);
      return;
    }
    const ageDays = calendarDaysBetween(config.startDay, todayKey);
    onHistoryFromChange(ageDays > 34 ? config.startDay : undefined);
  }, [config, todayKey, onHistoryFromChange]);

  const dailyTotals = useMemo(() => {
    const map = new Map<string, number>();
    // Preserve archived days strictly BEFORE the server's authoritative window;
    // days inside [historyStartDay..snapshotDayKey] always obey the live server snapshot
    // so deleted entries immediately drop back to zero.
    if (config?.archivedTotals) {
      for (const [day, total] of Object.entries(config.archivedTotals)) {
        if (!historyStartDay || day < historyStartDay) {
          map.set(day, total);
        }
      }
    }
    for (const row of dailyHistory ?? []) {
      map.set(row.day, row.total);
    }
    // Bind live/optimistic daily total strictly to the snapshot's calendar day so a failed
    // midnight refresh never credits yesterday's count to the new day.
    map.set(snapshotDayKey, todayTotal);
    return map;
  }, [config?.archivedTotals, dailyHistory, historyStartDay, snapshotDayKey, todayTotal]);

  // Persist resolved totals for days inside the challenge window once per genuine change.
  // Never mutates during render and compares the final resolved object to prevent loops.
  useEffect(() => {
    if (!config) return;
    const endDay = addCalendarDays(config.startDay, config.durationDays - 1);
    const nextArchived: Record<string, number> = {};

    for (const [day, total] of dailyTotals.entries()) {
      if (day >= config.startDay && day <= endDay && total > 0) {
        nextArchived[day] = total;
      }
    }

    if (!sameTotalsRecord(config.archivedTotals, nextArchived)) {
      const updated: StreakChallengeConfig = {
        ...config,
        archivedTotals:
          Object.keys(nextArchived).length > 0 ? nextArchived : undefined,
      };
      saveStoredChallenge(updated);
      setConfig(updated);
    }
  }, [config, dailyTotals]);

  const snapshot = useMemo(() => {
    if (!config) return null;
    return evaluateStreakChallenge(config, dailyTotals, todayKey);
  }, [config, dailyTotals, todayKey]);

  function selectPreset(id: ChallengePresetId) {
    setPreset(id);
    const found = CHALLENGE_PRESETS.find((p) => p.id === id);
    if (found) {
      setStartTarget(String(found.startTarget));
      setEndTarget(String(found.endTarget));
      setRecovery(found.includeRecoveryDays);
    }
  }

  function startChallenge() {
    const startNum = Math.max(5, Math.min(250, Number(startTarget) || 15));
    const endNum = Math.max(startNum, Math.min(300, Number(endTarget) || startNum));
    const next = createChallengeConfig(preset, todayKey, {
      startTarget: startNum,
      endTarget: endNum,
      includeRecoveryDays: recovery,
    });
    saveStoredChallenge(next);
    setConfig(next);
    setShareMilestone(undefined);
    setSyncError(null);
    setConfiguring(false);
    setExpanded(true);
  }

  function endChallenge() {
    saveStoredChallenge(null);
    setConfig(null);
    setShareMilestone(undefined);
    setSyncError(null);
    setConfirmingReset(false);
    setExpanded(false);
    setConfiguring(false);
  }

  async function syncTodayTarget(target: number) {
    if (syncingGoal || target === dailyGoal) return;
    setSyncingGoal(true);
    setSyncError(null);
    try {
      await onApplyDailyGoal(target);
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : "Could not update daily goal.",
      );
    } finally {
      setSyncingGoal(false);
    }
  }

  if (!snapshot) {
    return (
      <section
        aria-label="30-day streak challenge"
        className="goals-panel"
        style={{
          marginTop: 12,
          borderRadius: "var(--radius-card)",
          border: "1px solid var(--line)",
          background: "rgba(255,255,255,0.025)",
          padding: "14px 14px",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div>
            <div
              style={{
                fontSize: 11,
                letterSpacing: "0.08em",
                color: "var(--muted)",
                fontWeight: 700,
              }}
            >
              30-DAY STREAK CHALLENGE
            </div>
            <div style={{ fontSize: 14, color: "var(--text)", marginTop: 4 }}>
              Progressive daily targets & shareable milestone cards
            </div>
          </div>
          <button
            type="button"
            onClick={() => setConfiguring((v) => !v)}
            style={{
              minHeight: 38,
              padding: "0 14px",
              borderRadius: "var(--radius-pill)",
              border: "1px solid rgba(200,245,66,0.35)",
              background: "rgba(200,245,66,0.1)",
              color: "var(--accent)",
              fontSize: 13,
              fontWeight: 750,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            {configuring ? "Cancel" : "Start 30d"}
          </button>
        </div>

        {configuring ? (
          <div style={{ marginTop: 14, display: "grid", gap: 12 }}>
            <div style={{ display: "grid", gap: 8 }}>
              {CHALLENGE_PRESETS.map((p) => {
                const selected = preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => selectPreset(p.id)}
                    style={{
                      textAlign: "left",
                      padding: "10px 12px",
                      borderRadius: 14,
                      border: selected
                        ? "1px solid rgba(200,245,66,0.45)"
                        : "1px solid var(--line)",
                      background: selected
                        ? "rgba(200,245,66,0.08)"
                        : "rgba(255,255,255,0.02)",
                      cursor: "pointer",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: 13,
                        fontWeight: 750,
                        color: selected ? "var(--accent)" : "var(--text)",
                      }}
                    >
                      <span>{p.name}</span>
                      <span style={{ fontVariantNumeric: "tabular-nums" }}>
                        {p.startTarget} → {p.endTarget}/day
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--muted)",
                        marginTop: 3,
                        lineHeight: 1.35,
                      }}
                    >
                      {p.description}
                    </div>
                  </button>
                );
              })}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 10,
              }}
            >
              <label style={{ display: "grid", gap: 4 }}>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>
                  Day 1 target
                </span>
                <input
                  value={startTarget}
                  inputMode="numeric"
                  onChange={(e) => setStartTarget(e.target.value)}
                  style={{
                    borderRadius: 12,
                    border: "1px solid var(--line)",
                    background: "rgba(255,255,255,0.04)",
                    padding: "9px 10px",
                    fontSize: 14,
                  }}
                />
              </label>
              <label style={{ display: "grid", gap: 4 }}>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>
                  Day 30 peak
                </span>
                <input
                  value={endTarget}
                  inputMode="numeric"
                  onChange={(e) => setEndTarget(e.target.value)}
                  style={{
                    borderRadius: 12,
                    border: "1px solid var(--line)",
                    background: "rgba(255,255,255,0.04)",
                    padding: "9px 10px",
                    fontSize: 14,
                  }}
                />
              </label>
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12,
                color: "var(--muted)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={recovery}
                onChange={(e) => setRecovery(e.target.checked)}
              />
              Include lighter active-recovery days on Days 7, 14, 21, 28
            </label>

            <button
              type="button"
              onClick={startChallenge}
              style={{
                minHeight: 44,
                borderRadius: "var(--radius-pill)",
                border: "1px solid transparent",
                background: "var(--accent)",
                color: "#080908",
                fontWeight: 850,
                cursor: "pointer",
              }}
            >
              Begin 30-day challenge
            </button>
          </div>
        ) : null}
      </section>
    );
  }

  const unlockedMilestones = snapshot.milestones.filter((m) => m.unlocked);

  return (
    <section
      aria-label="30-day streak challenge progress"
      className="goals-panel"
      style={{
        marginTop: 12,
        borderRadius: "var(--radius-card)",
        border: "1px solid var(--line)",
        background: "rgba(255,255,255,0.03)",
        padding: "14px 14px",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <div>
          <div
            style={{
              fontSize: 11,
              letterSpacing: "0.08em",
              color: "var(--muted)",
              fontWeight: 700,
            }}
          >
            {snapshot.isFinished
              ? "30-DAY STREAK · COMPLETED"
              : `30-DAY STREAK · DAY ${snapshot.currentDayNumber} OF 30`}
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 10,
              marginTop: 4,
              flexWrap: "wrap",
            }}
          >
            <span
              style={{
                fontSize: 18,
                fontWeight: 800,
                fontVariantNumeric: "tabular-nums",
                color: "var(--text)",
              }}
            >
              {snapshot.isFinished
                ? `${snapshot.daysHit} / 30 days hit`
                : `${snapshot.currentStreak}d streak`}
            </span>
            <span
              style={{
                fontSize: 13,
                color:
                  snapshot.isFinished || snapshot.todayHit
                    ? "var(--accent)"
                    : "var(--muted)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {snapshot.isFinished
                ? `${snapshot.totalReps.toLocaleString("en-US")} reps · Best ${snapshot.longestStreak}d`
                : `Today: ${snapshot.todayDone} / ${snapshot.todayTarget}${
                    snapshot.days[snapshot.currentDayNumber - 1]?.isRecovery
                      ? " (recovery)"
                      : ""
                  }`}
            </span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            onClick={() =>
              setShareMilestone(snapshot.latestUnlockedMilestone ?? null)
            }
            style={{
              minHeight: 34,
              padding: "0 11px",
              borderRadius: "var(--radius-pill)",
              border: "1px solid rgba(200,245,66,0.32)",
              background: "rgba(200,245,66,0.1)",
              color: "var(--accent)",
              fontSize: 12,
              fontWeight: 750,
              cursor: "pointer",
            }}
          >
            Share card
          </button>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            style={{
              minHeight: 34,
              padding: "0 10px",
              borderRadius: "var(--radius-pill)",
              border: "1px solid var(--line)",
              background: "transparent",
              color: "var(--muted)",
              fontSize: 12,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {expanded ? "Less" : "Details"}
          </button>
        </div>
      </div>

      {/* Calm 30-cell micro-grid */}
      <div
        role="img"
        aria-label={`30-day progress: ${snapshot.daysHit} of 30 days completed`}
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(15, minmax(0, 1fr))",
          gap: 5,
          marginTop: 12,
        }}
      >
        {snapshot.days.map((day) => {
          const bg =
            day.state === "hit"
              ? "var(--accent)"
              : day.state === "today"
                ? "rgba(200,245,66,0.28)"
                : day.state === "partial"
                  ? "rgba(242,243,239,0.22)"
                  : "rgba(255,255,255,0.06)";
          return (
            <div
              key={day.dayNumber}
              title={`Day ${day.dayNumber}: ${day.done}/${day.target}${day.isRecovery ? " (recovery)" : ""}`}
              style={{
                height: 8,
                borderRadius: 4,
                background: bg,
                outline:
                  day.state === "today"
                    ? "1px solid rgba(200,245,66,0.75)"
                    : "none",
              }}
            />
          );
        })}
      </div>

      {expanded ? (
        <div
          style={{
            marginTop: 14,
            paddingTop: 12,
            borderTop: "1px solid var(--line)",
            display: "grid",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              fontSize: 12,
              color: "var(--muted)",
            }}
          >
            <span>
              Curve: {snapshot.config.startTarget} → {snapshot.config.endTarget}/day ·{" "}
              {snapshot.totalReps.toLocaleString("en-US")} reps logged
            </span>
            {!snapshot.isFinished && snapshot.todayTarget !== dailyGoal ? (
              <button
                type="button"
                disabled={syncingGoal}
                onClick={() => void syncTodayTarget(snapshot.todayTarget)}
                style={{
                  borderRadius: "var(--radius-pill)",
                  border: "1px solid var(--line)",
                  background: "rgba(255,255,255,0.04)",
                  color: "var(--text)",
                  padding: "5px 10px",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: syncingGoal ? "wait" : "pointer",
                }}
              >
                {syncingGoal
                  ? "Updating…"
                  : `Sync daily goal to ${snapshot.todayTarget}`}
              </button>
            ) : null}
          </div>

          {syncError ? (
            <div role="alert" style={{ fontSize: 12, color: "var(--danger)" }}>
              {syncError}
            </div>
          ) : null}

          <div>
            <div
              style={{
                fontSize: 11,
                letterSpacing: "0.08em",
                color: "var(--muted)",
                fontWeight: 700,
                marginBottom: 8,
              }}
            >
              MILESTONE CARDS ({unlockedMilestones.length}/{snapshot.milestones.length})
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {snapshot.milestones.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={!m.unlocked}
                  onClick={() => setShareMilestone(m)}
                  style={{
                    minHeight: 32,
                    padding: "0 10px",
                    borderRadius: "var(--radius-pill)",
                    border: m.unlocked
                      ? "1px solid rgba(200,245,66,0.38)"
                      : "1px solid var(--line)",
                    background: m.unlocked
                      ? "rgba(200,245,66,0.1)"
                      : "rgba(255,255,255,0.02)",
                    color: m.unlocked ? "var(--accent)" : "var(--muted)",
                    opacity: m.unlocked ? 1 : 0.45,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: m.unlocked ? "pointer" : "default",
                  }}
                >
                  {m.unlocked ? "✓ " : ""}
                  {m.title}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, alignItems: "center" }}>
            {confirmingReset ? (
              <>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>
                  Keep logs, clear challenge?
                </span>
                <button
                  type="button"
                  onClick={endChallenge}
                  style={{
                    background: "rgba(255,92,92,0.14)",
                    border: "1px solid rgba(255,92,92,0.4)",
                    borderRadius: "var(--radius-pill)",
                    color: "var(--danger)",
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                    padding: "4px 10px",
                  }}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "var(--muted)",
                    fontSize: 12,
                    cursor: "pointer",
                    padding: "4px 6px",
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() =>
                  snapshot.isFinished ? endChallenge() : setConfirmingReset(true)
                }
                style={{
                  background: "transparent",
                  border: "none",
                  color: "var(--muted)",
                  fontSize: 12,
                  cursor: "pointer",
                  padding: "4px 6px",
                }}
              >
                {snapshot.isFinished ? "Start a new 30-day challenge" : "Reset 30-day challenge"}
              </button>
            )}
          </div>
        </div>
      ) : null}

      <MilestoneCardModal
        open={shareMilestone !== undefined}
        onClose={() => setShareMilestone(undefined)}
        snapshot={snapshot}
        milestone={shareMilestone ?? null}
      />
    </section>
  );
}
