import { motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DailyRing } from "./components/DailyRing";
import { FeedbackToast } from "./components/FeedbackToast";
import { LinearGoal } from "./components/LinearGoal";
import { LoadingHint } from "./components/LoadingHint";
import { QuickAddBar } from "./components/QuickAddBar";
import { RecentEntries } from "./components/RecentEntries";
import { SettingsSheet } from "./components/SettingsSheet";
import { StreakChallengeCard } from "./components/StreakChallengeCard";
import { WebcamCounterSheet } from "./components/WebcamCounterSheet";
import {
  deleteEntry,
  fetchState,
  patchGoals,
  patchSettings,
  postEntry,
} from "./lib/api";
import { randomMilestoneLine, randomSuccessLine } from "./lib/delight";
import type { AppState } from "./types";

function calendarDayKeyInTimeZone(tz: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default function App() {
  const reduceMotion = useReducedMotion();
  const timeZone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    [],
  );

  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [backgroundError, setBackgroundError] = useState<string | null>(null);
  const displayedError = error ?? backgroundError;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [webcamOpen, setWebcamOpen] = useState(false);
  const [snapshotDayKey, setSnapshotDayKey] = useState(() =>
    calendarDayKeyInTimeZone(timeZone),
  );
  const historyFromRef = useRef<string | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const [toastVariant, setToastVariant] = useState<"success" | "milestone">(
    "success",
  );
  const [pulseKey, setPulseKey] = useState(0);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const toastHideRef = useRef<number | null>(null);
  const optimisticIdRef = useRef(-1);
  const lastCalendarDayRef = useRef<string | null>(null);
  /** Daily total including taps not yet rendered, so rapid taps see each other. */
  const dailyRef = useRef<number | null>(null);
  const pendingAddsRef = useRef(0);
  const stateRequestRef = useRef(0);

  const dashItem = useMemo(
    () => ({
      hidden: reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 },
      visible: {
        opacity: 1,
        y: 0,
        transition: {
          duration: reduceMotion ? 0 : 0.16,
          ease: [0.22, 1, 0.36, 1] as const,
        },
      },
    }),
    [reduceMotion],
  );

  const refresh = useCallback(async () => {
    // A server snapshot cannot include sets whose POSTs have not settled yet.
    if (pendingAddsRef.current > 0) return;
    const request = ++stateRequestRef.current;
    try {
      const s = await fetchState(timeZone, historyFromRef.current);
      if (request !== stateRequestRef.current || pendingAddsRef.current > 0) return;
      const snapshotDay = calendarDayKeyInTimeZone(timeZone);
      setState(s);
      setSnapshotDayKey(snapshotDay);
      lastCalendarDayRef.current = snapshotDay;
      setBackgroundError(null);
    } catch (error) {
      // Ignore failures from a reading invalidated by newer user activity.
      if (request === stateRequestRef.current && pendingAddsRef.current === 0) throw error;
    }
  }, [timeZone]);

  const refreshInBackground = useCallback(() => {
    void refresh().catch((e) => {
      setBackgroundError(
        e instanceof Error
          ? e.message
          : "Couldn’t refresh totals. Check your connection and try again.",
      );
    });
  }, [refresh]);

  const handleHistoryFromChange = useCallback(
    (next: string | undefined) => {
      if (historyFromRef.current === next) return;
      historyFromRef.current = next;
      // Expanding the challenge history range refreshes in the background so open sheets
      // never unmount or flash a full loading screen.
      if (next) refreshInBackground();
    },
    [refreshInBackground],
  );

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    setBackgroundError(null);
    try {
      await refresh();
    } catch (e) {
      setState(null);
      setError(
        e instanceof Error
          ? e.message
          : "Couldn’t reach the server. Check your connection and try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [refresh]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = calendarDayKeyInTimeZone(timeZone);
      if (lastCalendarDayRef.current !== next) {
        refreshInBackground();
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [timeZone, refreshInBackground]);

  useEffect(() => {
    function onVisibilityChange() {
      if (document.visibilityState === "visible") refreshInBackground();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [refreshInBackground]);

  useEffect(() => {
    dailyRef.current = state?.totals.daily ?? null;
  }, [state]);

  useEffect(() => {
    return () => {
      if (toastHideRef.current != null) window.clearTimeout(toastHideRef.current);
    };
  }, []);

  function showToast(message: string, variant: "success" | "milestone") {
    if (toastHideRef.current != null) window.clearTimeout(toastHideRef.current);
    setToastVariant(variant);
    setToast(message);
    const ms = variant === "milestone" ? 2400 : 1800;
    toastHideRef.current = window.setTimeout(() => {
      setToast(null);
      toastHideRef.current = null;
    }, ms);
  }

  async function onAdd(
    n: number,
    idempotencyKey?: string,
  ): Promise<{ saved: boolean; error?: string }> {
    if (!state || n < 1) return { saved: false, error: "Invalid rep count." };
    pendingAddsRef.current += 1;
    stateRequestRef.current += 1;
    setError(null);
    const optimisticId = optimisticIdRef.current--;
    const optimisticTime = new Date().toISOString();
    const prevDaily = dailyRef.current ?? state.totals.daily;
    dailyRef.current = prevDaily + n;
    const shouldCelebrateMilestone =
      prevDaily < state.goals.dailyGoal &&
      prevDaily + n >= state.goals.dailyGoal;

    setState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        totals: {
          daily: prev.totals.daily + n,
          weekly: prev.totals.weekly + n,
          monthly: prev.totals.monthly + n,
        },
        recentEntries: [
          { id: optimisticId, count: n, performedAt: optimisticTime },
          ...prev.recentEntries,
        ].slice(0, 25),
      };
    });
    setPulseKey((k) => k + 1);
    showToast(
      shouldCelebrateMilestone ? randomMilestoneLine() : randomSuccessLine(),
      shouldCelebrateMilestone ? "milestone" : "success",
    );

    let saved = false;
    let saveErrorMsg: string | undefined;
    try {
      const { entry } = await postEntry(n, idempotencyKey);
      saved = true;
      setState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          recentEntries: prev.recentEntries.map((e) =>
            e.id === optimisticId ? entry : e,
          ),
        };
      });
    } catch (e) {
      // Roll back optimistic set if the backend call fails.
      setState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          totals: {
            daily: Math.max(0, prev.totals.daily - n),
            weekly: Math.max(0, prev.totals.weekly - n),
            monthly: Math.max(0, prev.totals.monthly - n),
          },
          recentEntries: prev.recentEntries.filter((r) => r.id !== optimisticId),
        };
      });
      saveErrorMsg = e instanceof Error ? e.message : "Could not log set.";
      setError(saveErrorMsg);
    } finally {
      pendingAddsRef.current -= 1;
      stateRequestRef.current += 1;
      // Only the last settled write can request an authoritative total.
      if (pendingAddsRef.current === 0) {
        try {
          await refresh();
        } catch (refreshErr) {
          setError(
            refreshErr instanceof Error
              ? refreshErr.message
              : "Couldn’t refresh totals. Reopen the app or try again.",
          );
        }
      }
    }
    return saved ? { saved: true } : { saved: false, error: saveErrorMsg };
  }

  async function onDelete(id: number) {
    // Pending POSTs have no durable ID to delete. Undo becomes available after saving.
    if (id < 0) return;

    stateRequestRef.current += 1;
    setDeletingId(id);
    setError(null);
    try {
      await deleteEntry(id);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not undo.");
    } finally {
      setDeletingId(null);
    }
  }

  async function onSaveSettings(payload: {
    goals: Partial<AppState["goals"]>;
    quickAdd: number[];
  }) {
    stateRequestRef.current += 1;
    await patchGoals(payload.goals);
    await patchSettings(payload.quickAdd);
    await refresh();
  }

  async function onApplyDailyGoal(dailyGoal: number) {
    stateRequestRef.current += 1;
    await patchGoals({ dailyGoal });
    await refresh();
  }

  const todayKey = calendarDayKeyInTimeZone(timeZone);

  return (
    <main
      style={{
        minHeight: "100%",
        maxWidth: 520,
        marginInline: "auto",
        padding: "calc(18px + env(safe-area-inset-top)) 18px calc(22px + env(safe-area-inset-bottom))",
      }}
    >
      <motion.header
        initial={reduceMotion ? false : { opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 10,
        }}
      >
        <div>
          <div className="app-title" style={{ fontSize: 19 }}>
            Count My Push
          </div>
          <div
            className="app-tagline"
            style={{ color: "var(--muted)", fontSize: 13, marginTop: 6, lineHeight: 1.35 }}
          >
            One tap to log. Let the ring do the cheering.
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={() => setWebcamOpen(true)}
            disabled={!state}
            style={{
              minWidth: 44,
              minHeight: 44,
              borderRadius: 14,
              border: "1px solid var(--line)",
              background: "rgba(255,255,255,0.04)",
              color: "var(--text)",
              cursor: state ? "pointer" : "not-allowed",
              opacity: state ? 1 : 0.45,
              display: "grid",
              placeItems: "center",
            }}
            aria-label="Open camera rep counter"
            title="Auto-count reps with webcam"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 8a2 2 0 0 1 2-2h2l1.4-2h5.2L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Z" />
              <circle cx="12" cy="12.5" r="3.2" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            style={{
              minWidth: 44,
              minHeight: 44,
              borderRadius: 14,
              border: "1px solid var(--line)",
              background: "rgba(255,255,255,0.04)",
              color: "var(--text)",
              cursor: "pointer",
              fontWeight: 800,
              fontSize: 20,
              lineHeight: 1,
              display: "grid",
              placeItems: "center",
            }}
            aria-label="Open settings"
          >
            <span aria-hidden>⚙</span>
          </button>
        </div>
      </motion.header>

      {loading ? <LoadingHint /> : null}

      {displayedError ? (
        <div
          role="alert"
          className="error-banner"
          style={{
            marginTop: 14,
            border: "1px solid rgba(255,92,92,0.35)",
            background: "rgba(255,92,92,0.08)",
            color: "var(--text)",
            borderRadius: 16,
            padding: 12,
            lineHeight: 1.4,
          }}
        >
          <span className="error-banner__icon" aria-hidden>
            !
          </span>
          <div className="error-banner__body">
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Something slipped.</div>
            <div style={{ color: "rgba(242,243,239,0.88)" }}>{displayedError}</div>
            <div
              style={{
                marginTop: 12,
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
              }}
            >
              {!state ? (
                <button
                  type="button"
                  onClick={() => void loadState()}
                  disabled={loading}
                  style={{
                    minHeight: 44,
                    padding: "0 16px",
                    borderRadius: "var(--radius-pill)",
                    border: "1px solid rgba(255,92,92,0.45)",
                    background: "rgba(255,255,255,0.08)",
                    color: "var(--text)",
                    fontWeight: 700,
                    cursor: loading ? "wait" : "pointer",
                  }}
                >
                  Try again
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => { setError(null); setBackgroundError(null); }}
                style={{
                  minHeight: 44,
                  padding: "0 16px",
                  borderRadius: "var(--radius-pill)",
                  border: "1px solid var(--line)",
                  background: "transparent",
                  color: "var(--muted)",
                  fontWeight: 650,
                  cursor: "pointer",
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {state ? (
        <motion.div
          initial="hidden"
          animate="visible"
          variants={{
            hidden: {},
            visible: {
              transition: reduceMotion
                ? { duration: 0 }
                : { staggerChildren: 0.032, delayChildren: 0.012 },
            },
          }}
          style={{ display: "flex", flexDirection: "column", width: "100%" }}
        >
          <motion.div variants={dashItem} style={{ paddingTop: 10 }}>
            <DailyRing
              total={state.totals.daily}
              goal={state.goals.dailyGoal}
              pulseKey={pulseKey}
            />
          </motion.div>

          <motion.div
            variants={dashItem}
            className="goals-panel"
            style={{
              marginTop: 10,
              borderRadius: "var(--radius-card)",
              border: "1px solid var(--line)",
              background: "rgba(255,255,255,0.03)",
              padding: "14px 14px",
            }}
          >
            <LinearGoal
              label="THIS WEEK"
              total={state.totals.weekly}
              goal={state.goals.weeklyGoal}
            />
            <div style={{ height: 6 }} />
            <LinearGoal
              label="THIS MONTH"
              total={state.totals.monthly}
              goal={state.goals.monthlyGoal}
            />
          </motion.div>

          <motion.div variants={dashItem} style={{ marginTop: 14 }}>
            <QuickAddBar amounts={state.quickAdd} onAdd={onAdd} />
          </motion.div>

          <motion.div variants={dashItem}>
            <StreakChallengeCard
              todayKey={todayKey}
              snapshotDayKey={snapshotDayKey}
              todayTotal={state.totals.daily}
              dailyGoal={state.goals.dailyGoal}
              historyStartDay={state.historyStartDay}
              dailyHistory={state.dailyHistory}
              onApplyDailyGoal={onApplyDailyGoal}
              onHistoryFromChange={handleHistoryFromChange}
            />
          </motion.div>

          <motion.div variants={dashItem} style={{ width: "100%" }}>
            <RecentEntries
              entries={state.recentEntries}
              busyId={deletingId}
              onDelete={onDelete}
            />
          </motion.div>
        </motion.div>
      ) : null}

      {state ? (
        <SettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          goals={state.goals}
          quickAdd={state.quickAdd}
          onSave={onSaveSettings}
        />
      ) : null}

      {state ? (
        <WebcamCounterSheet
          open={webcamOpen}
          onClose={() => setWebcamOpen(false)}
          onLogReps={onAdd}
          remainingGoal={Math.max(0, state.goals.dailyGoal - state.totals.daily)}
        />
      ) : null}

      <FeedbackToast message={toast} variant={toastVariant} />
    </main>
  );
}
