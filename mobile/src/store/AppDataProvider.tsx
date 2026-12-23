import Storage from "expo-sqlite/kv-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { LADDERS } from "../program/catalog";
import { dayKey } from "../program/dates";
import type {
  AppData,
  DayKey,
  Effort,
  Goal,
  SessionLog,
  StreakChallengeConfig,
  WorkoutKind,
} from "../program/types";
import {
  completeSetup,
  logEntry,
  restartProgram,
  saveGoal,
  setSchedule,
  setStreakChallenge,
  type Setup,
} from "./changes";
import { trackFromToday } from "../social/secureSession";
import { emptyData, migrate, newId } from "./migrate";

/** Kept from the first release; `migrate` upgrades what is stored under it. */
const STORAGE_KEY = "count-my-push:v1";
/** What was stored before the last upgrade, or what could not be read. Never read by the app. */
const BACKUP_KEY = "count-my-push:backup";

type Actions = {
  /** Logs an amount for a goal, today unless a past `day` is given. */
  addEntry: (goalId: string, count: number, day?: DayKey) => void;
  removeEntry: (id: string) => void;
  setDailyEffort: (goalId: string, day: DayKey, effort: Effort | null) => void;
  saveSession: (log: Omit<SessionLog, "id">) => void;
  deleteSession: (id: string) => void;
  saveGoal: (goal: Goal) => void;
  removeGoal: (id: string) => void;
  setSchedule: (schedule: (WorkoutKind | null)[]) => void;
  setLevel: (kind: WorkoutKind, levelIndex: number) => void;
  completeSetup: (setup: Setup) => void;
  /** Sets or ends the challenge; it counts pushups, so the pushup goal comes along. */
  setStreakChallenge: (challenge: StreakChallengeConfig | null) => void;
  /** Keeps goals and the log, clears levels and sessions, and opens setup again. */
  restartProgram: () => void;
};

type ContextValue = {
  data: AppData | null;
  error: string | null;
  /** The log could not be read: `data` is an empty stand-in that is neither saved nor synced. */
  unreadable: boolean;
  /** The local day now. Follows midnight, time zone changes and returning to the app. */
  today: DayKey;
} & Actions;

const AppDataContext = createContext<ContextValue | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [today, setToday] = useState<DayKey>(() => dayKey(new Date()));
  const [unreadable, setUnreadable] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    const check = () => setToday(dayKey(new Date()));
    const timer = setInterval(check, 15_000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const raw = await Storage.getItemAsync(STORAGE_KEY);
      let next: AppData;
      let failed = false;
      let upgraded = false;
      try {
        const stored: unknown = raw ? JSON.parse(raw) : null;
        next = migrate(stored);
        upgraded = (stored as { version?: number } | null)?.version !== next.version;
      } catch {
        next = emptyData();
        failed = true;
      }
      // Keep the old log before the first save replaces it. If that fails, nothing is replaced.
      if (raw && (upgraded || failed)) await Storage.setItemAsync(BACKUP_KEY, raw);
      // «Sammen» must not take the empty log for a deleted one and clear the server's copy.
      if (failed) await trackFromToday();
      if (cancelled) return;
      if (failed) setError("Kunne ikke lese lagrede data. En kopi ligger igjen på telefonen.");
      loaded.current = true;
      setData(next);
    }
    load().catch(() => {
      if (cancelled) return;
      // Storage itself failed: leave `loaded` false so nothing is written over the log.
      setUnreadable(true);
      setError("Kunne ikke lese lagrede data. Lukk appen helt og åpne den igjen. Det du logger nå, blir ikke lagret.");
      setData(emptyData());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!loaded.current || !data) return;
    Storage.setItemAsync(STORAGE_KEY, JSON.stringify(data)).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : "Kunne ikke lagre.");
    });
  }, [data]);

  const update = useCallback((fn: (prev: AppData) => AppData) => {
    setData((prev) => (prev ? fn(prev) : prev));
  }, []);

  const actions = useMemo<Actions>(
    () => ({
      addEntry(goalId, count, day) {
        const now = new Date();
        update((d) => logEntry(d, goalId, count, now, day));
      },
      removeEntry(id) {
        update((d) => ({ ...d, entries: d.entries.filter((e) => e.id !== id) }));
      },
      setDailyEffort(goalId, day, effort) {
        update((d) => {
          const forGoal = { ...d.dailyEffort[goalId] };
          if (effort) forGoal[day] = effort;
          else delete forGoal[day];
          return { ...d, dailyEffort: { ...d.dailyEffort, [goalId]: forGoal } };
        });
      },
      saveSession(log) {
        update((d) => ({ ...d, sessions: [...d.sessions, { ...log, id: newId() }] }));
      },
      deleteSession(id) {
        update((d) => ({ ...d, sessions: d.sessions.filter((s) => s.id !== id) }));
      },
      saveGoal(goal) {
        update((d) => saveGoal(d, goal, dayKey(new Date())));
      },
      removeGoal(id) {
        update((d) => ({ ...d, goals: d.goals.filter((g) => g.id !== id) }));
      },
      setSchedule(schedule) {
        update((d) => setSchedule(d, schedule, dayKey(new Date())));
      },
      setLevel(kind, levelIndex) {
        const level = LADDERS[kind].levels[levelIndex];
        if (!level) return;
        update((d) => ({
          ...d,
          levelOverrides: {
            ...d.levelOverrides,
            [kind]: { levelIndex, reps: level.minReps, at: new Date().toISOString() },
          },
        }));
      },
      completeSetup(setup) {
        update((d) => completeSetup(d, setup, dayKey(new Date())));
      },
      setStreakChallenge(challenge) {
        update((d) => setStreakChallenge(d, challenge, dayKey(new Date())));
      },
      restartProgram() {
        update((d) => restartProgram(d, dayKey(new Date())));
      },
    }),
    [update],
  );

  const value = useMemo(() => ({ data, error, unreadable, today, ...actions }), [data, error, unreadable, today, actions]);
  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): ContextValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error("useAppData must be used inside AppDataProvider");
  return ctx;
}
