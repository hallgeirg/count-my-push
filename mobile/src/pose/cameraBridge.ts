import type { Level } from "../program/catalog";
import type { WorkoutKind } from "../program/types";

type SessionRepListener = (reps: number) => void;

let activeSessionListener: SessionRepListener | null = null;

/**
 * Only symmetric two-arm pushup variants are compatible with the pose rep validator's
 * dual-arm angle blending and single per-set rep handoff. Asymmetric `perSide` variants
 * (archer, one-arm pushups) keep manual per-side logging.
 */
export function supportsSessionCameraCounting(
  kind: WorkoutKind,
  level: Pick<Level, "perSide">,
): boolean {
  return kind === "push" && !level.perSide;
}

/**
 * Minimal in-memory handoff so `/camera?mode=session` can pass auto-counted reps
 * straight into the open push-session modal without serializing callbacks in URL params.
 */
export function registerSessionCameraListener(listener: SessionRepListener): () => void {
  activeSessionListener = listener;
  return () => {
    if (activeSessionListener === listener) {
      activeSessionListener = null;
    }
  };
}

export function deliverSessionCameraReps(reps: number): boolean {
  if (!activeSessionListener) return false;
  activeSessionListener(reps);
  return true;
}
