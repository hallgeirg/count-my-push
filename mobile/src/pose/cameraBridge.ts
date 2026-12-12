type SessionRepListener = (reps: number) => void;

let activeSessionListener: SessionRepListener | null = null;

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
