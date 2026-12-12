import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { WebFeedbackController } from "../lib/pose/feedback";
import {
  DEFAULT_REP_VALIDATOR_CONFIG,
  PushupRepValidator,
  STRICT_REP_VALIDATOR_CONFIG,
  type FormCue,
  type PoseFrame,
  type RepPhase,
} from "../lib/pose/repValidator";
import {
  createWebPoseDetector,
  drawPoseSkeleton,
  type WebPoseDetector,
} from "../lib/pose/webPoseDetector";

export type LogRepsResult = {
  saved: boolean;
  error?: string;
};

type PendingCommit = {
  key: string;
  count: number;
};

type Props = {
  open: boolean;
  onClose: () => void;
  onLogReps: (count: number, idempotencyKey?: string) => Promise<LogRepsResult>;
  remainingGoal?: number;
};

const CUE_LABEL: Record<FormCue, string> = {
  position_body: "Place your side or 3/4 profile in view",
  lockout_start: "Start in a locked-out plank",
  ready: "Ready — lower with control",
  lower_controlled: "Lower to full depth",
  depth_confirmed: "Full depth — press to lockout",
  lockout_top: "Lock out arms at the top",
  shallow_rep: "Go a bit lower for a full rep",
  plank_alignment: "Keep hips aligned in a straight plank",
  rep_complete: "Clean rep counted",
};

function simulatedFrame(angleDeg: number, timestampMs: number): PoseFrame {
  const elbow = { x: 0.5, y: 0.55, confidence: 0.95 };
  const wrist = { x: 0.5, y: 0.85, confidence: 0.95 };
  const rad = (angleDeg * Math.PI) / 180;
  const shoulder = {
    x: elbow.x - Math.sin(rad) * 0.25,
    y: elbow.y + Math.cos(rad) * 0.25,
    confidence: 0.95,
  };
  return {
    timestampMs,
    aspectRatio: 1,
    leftShoulder: shoulder,
    leftElbow: elbow,
    leftWrist: wrist,
  };
}

function makeCommitKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cam-${crypto.randomUUID()}`;
  }
  return `cam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-ended tracks.
    }
  }
}

export function WebcamCounterSheet({
  open,
  onClose,
  onLogReps,
  remainingGoal,
}: Props) {
  const reduceMotion = useReducedMotion();
  const titleId = useId();

  const [cameraState, setCameraState] = useState<
    "idle" | "starting" | "running" | "error"
  >("idle");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [strictMode, setStrictMode] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const [showCalibration, setShowCalibration] = useState(false);

  // Real camera-detected workout state (isolated from calibration preview).
  const [repCount, setRepCount] = useState(0);
  const [incompleteReps, setIncompleteReps] = useState(0);
  const [phase, setPhase] = useState<RepPhase>("seeking");
  const [tracking, setTracking] = useState(false);
  const [elbowAngle, setElbowAngle] = useState<number | null>(null);
  const [depthProgress, setDepthProgress] = useState(0);
  const [cue, setCue] = useState<FormCue>("position_body");
  const [flashNote, setFlashNote] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  const [pendingCommit, setPendingCommit] = useState<PendingCommit | null>(null);

  // Isolated calibration preview state so test animations can never enter workout history.
  const [demoPreview, setDemoPreview] = useState<{
    phase: RepPhase;
    elbowAngle: number | null;
    depthProgress: number;
    cue: FormCue;
    status: string;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<WebPoseDetector | null>(null);
  const rafRef = useRef<number | null>(null);
  const simTimerRef = useRef<number | null>(null);
  const simClockRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);
  const lastVideoTimeRef = useRef(-1);
  const sessionIdRef = useRef(0);
  const pendingCommitRef = useRef<PendingCommit | null>(null);
  pendingCommitRef.current = pendingCommit;
  const openRef = useRef(open);
  openRef.current = open;

  const audioRef = useRef(audioEnabled);
  const hapticsRef = useRef(hapticsEnabled);
  const remainingRef = useRef(remainingGoal);
  const loggingRef = useRef(logging);
  audioRef.current = audioEnabled;
  hapticsRef.current = hapticsEnabled;
  remainingRef.current = remainingGoal;
  loggingRef.current = logging;

  const feedbackRef = useRef<WebFeedbackController | null>(null);
  const validatorRef = useRef<PushupRepValidator>(
    new PushupRepValidator(DEFAULT_REP_VALIDATOR_CONFIG),
  );

  const activeConfig = strictMode
    ? STRICT_REP_VALIDATOR_CONFIG
    : DEFAULT_REP_VALIDATOR_CONFIG;

  const ensureFeedback = useCallback(() => {
    if (!feedbackRef.current) {
      feedbackRef.current = new WebFeedbackController();
    }
    return feedbackRef.current;
  }, []);

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, []);

  const stopCalibration = useCallback(() => {
    if (simTimerRef.current != null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setDemoPreview(null);
  }, []);

  const stopCamera = useCallback(() => {
    // Bump generation so any in-flight getUserMedia / PoseLandmarker startup aborts & releases resources.
    sessionIdRef.current += 1;
    if (rafRef.current != null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    stopCalibration();
    stopStreamTracks(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (detectorRef.current) {
      detectorRef.current.dispose();
      detectorRef.current = null;
    }
    lastVideoTimeRef.current = -1;
    clearCanvas();
    setCameraState("idle");
    setTracking(false);
  }, [clearCanvas, stopCalibration]);

  useEffect(() => {
    return () => {
      stopCamera();
      feedbackRef.current?.dispose();
      feedbackRef.current = null;
      if (flashTimerRef.current != null) window.clearTimeout(flashTimerRef.current);
    };
  }, [stopCamera]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      feedbackRef.current?.dispose();
      feedbackRef.current = null;
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stopCamera();
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [open, onClose, stopCamera]);

  useEffect(() => {
    validatorRef.current.setConfig(activeConfig);
    setPhase("seeking");
    setDepthProgress(0);
  }, [activeConfig]);

  const showFlash = useCallback((text: string) => {
    setFlashNote(text);
    if (flashTimerRef.current != null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashNote(null);
      flashTimerRef.current = null;
    }, 2200);
  }, []);

  const syncCanvasToStage = useCallback(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const rect = stage.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }, []);

  const applyLiveFrame = useCallback(
    (frame: PoseFrame | null, timestampMs: number) => {
      if (loggingRef.current || pendingCommitRef.current != null) return;
      const update = validatorRef.current.update(frame ?? { timestampMs });
      setPhase(update.phase);
      setTracking(update.tracking);
      setElbowAngle(update.elbowAngleDeg);
      setDepthProgress(update.depthProgress);
      setRepCount(update.repCount);
      setIncompleteReps(update.incompleteReps);
      setCue(update.cue);

      if (update.event) {
        const opts = { audio: audioRef.current, haptics: hapticsRef.current };
        if (update.event.type === "depth_reached") {
          ensureFeedback().trigger("depth", opts);
        } else if (update.event.type === "rep_counted") {
          const hitGoal =
            remainingRef.current != null &&
            remainingRef.current > 0 &&
            update.event.repNumber === remainingRef.current;
          ensureFeedback().trigger(hitGoal ? "milestone" : "rep", opts);
          showFlash(
            hitGoal
              ? "Daily target reached"
              : `Rep ${update.event.repNumber} · ${update.event.minAngleDeg}° depth`,
          );
        } else if (update.event.type === "shallow_rep") {
          ensureFeedback().trigger("shallow", opts);
          showFlash(
            `Shallow (${update.event.minAngleDeg}° · target ≤ ${update.event.targetDepthDeg}°)`,
          );
        }
      }

      syncCanvasToStage();
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        drawPoseSkeleton(ctx, frame, canvas.width, canvas.height, update.phase, true);
      }
    },
    [ensureFeedback, showFlash, syncCanvasToStage],
  );

  const clearCounterState = useCallback(() => {
    stopCalibration();
    validatorRef.current.reset();
    pendingCommitRef.current = null;
    setPendingCommit(null);
    setRepCount(0);
    setIncompleteReps(0);
    setPhase("seeking");
    setDepthProgress(0);
    setElbowAngle(null);
    setCue("position_body");
    setFlashNote(null);
    setSaveError(null);
    clearCanvas();
  }, [clearCanvas, stopCalibration]);

  const resetCounter = useCallback(() => {
    if (loggingRef.current) return;
    clearCounterState();
  }, [clearCounterState]);

  async function startWebcam() {
    if (loggingRef.current || pendingCommitRef.current != null) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState("error");
      setCameraError("Webcam capture is not available in this browser.");
      return;
    }

    stopCamera();
    const mySessionId = ++sessionIdRef.current;
    ensureFeedback();
    setCameraState("starting");
    setCameraError(null);
    setSaveError(null);

    let localStream: MediaStream | null = null;
    let localDetector: WebPoseDetector | null = null;

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      if (sessionIdRef.current !== mySessionId || !openRef.current) {
        stopStreamTracks(localStream);
        return;
      }

      const video = videoRef.current;
      if (!video) {
        stopStreamTracks(localStream);
        setCameraState("idle");
        return;
      }

      streamRef.current = localStream;
      video.srcObject = localStream;
      await video.play();

      if (sessionIdRef.current !== mySessionId || !openRef.current) {
        stopStreamTracks(localStream);
        if (streamRef.current === localStream) streamRef.current = null;
        return;
      }

      localDetector = await createWebPoseDetector();
      if (sessionIdRef.current !== mySessionId || !openRef.current) {
        localDetector.dispose();
        stopStreamTracks(localStream);
        if (streamRef.current === localStream) streamRef.current = null;
        return;
      }

      detectorRef.current = localDetector;
      setCameraState("running");

      const tick = (now: number) => {
        if (sessionIdRef.current !== mySessionId || !openRef.current) return;
        const v = videoRef.current;
        const d = detectorRef.current;
        if (!v || !d) {
          stopCamera();
          return;
        }
        try {
          if (v.readyState >= 2 && v.currentTime !== lastVideoTimeRef.current) {
            lastVideoTimeRef.current = v.currentTime;
            const frame = d.detect(v, now);
            applyLiveFrame(frame, now);
          }
          rafRef.current = window.requestAnimationFrame(tick);
        } catch (err) {
          stopCamera();
          setCameraState("error");
          setCameraError(
            err instanceof Error
              ? `Pose tracking stopped: ${err.message}`
              : "Pose tracking stopped unexpectedly.",
          );
        }
      };
      rafRef.current = window.requestAnimationFrame(tick);
    } catch (e) {
      if (localDetector) localDetector.dispose();
      stopStreamTracks(localStream);
      if (sessionIdRef.current === mySessionId) {
        stopCamera();
        setCameraState("error");
        setCameraError(
          e instanceof Error
            ? e.message
            : "Could not start camera pose detection.",
        );
      }
    }
  }

  /**
   * Isolated calibration preview: demonstrates depth gauge, lockout rule, and audio/haptics
   * without touching the real rep counter or enabling production logging.
   */
  function runCalibrationPreview(shallow: boolean) {
    if (loggingRef.current || pendingCommitRef.current != null) return;
    stopCalibration();
    ensureFeedback();
    const previewValidator = new PushupRepValidator(activeConfig);
    const angles = shallow
      ? [170, 170, 170, 170, 145, 125, 114, 112, 118, 142, 165, 170, 170]
      : [170, 170, 170, 170, 145, 118, 92, 76, 74, 74, 78, 108, 138, 164, 172, 172];
    let i = 0;
    simTimerRef.current = window.setInterval(() => {
      if (i >= angles.length) {
        if (simTimerRef.current != null) window.clearInterval(simTimerRef.current);
        simTimerRef.current = null;
        return;
      }
      simClockRef.current += 55;
      const frame = simulatedFrame(angles[i]!, simClockRef.current);
      i += 1;
      const update = previewValidator.update(frame);
      let status = CUE_LABEL[update.cue];
      const opts = { audio: audioRef.current, haptics: hapticsRef.current };
      if (update.event?.type === "depth_reached") {
        ensureFeedback().trigger("depth", opts);
      } else if (update.event?.type === "rep_counted") {
        ensureFeedback().trigger("rep", opts);
        status = `Preview: clean rep accepted (${update.event.minAngleDeg}° depth)`;
        showFlash(status);
      } else if (update.event?.type === "shallow_rep") {
        ensureFeedback().trigger("shallow", opts);
        status = `Preview: shallow rejected (${update.event.minAngleDeg}° · target ≤ ${update.event.targetDepthDeg}°)`;
        showFlash(status);
      }
      setDemoPreview({
        phase: update.phase,
        elbowAngle: update.elbowAngleDeg,
        depthProgress: update.depthProgress,
        cue: update.cue,
        status,
      });
      syncCanvasToStage();
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        drawPoseSkeleton(ctx, frame, canvas.width, canvas.height, update.phase, true);
      }
    }, 55);
  }

  async function commitReps() {
    const countToSave = pendingCommitRef.current?.count ?? repCount;
    if (countToSave <= 0 || loggingRef.current) return;
    const attempt = pendingCommitRef.current ?? {
      key: makeCommitKey(),
      count: countToSave,
    };
    pendingCommitRef.current = attempt;
    setPendingCommit(attempt);
    setLogging(true);
    loggingRef.current = true;
    setSaveError(null);
    stopCamera();
    try {
      const result = await onLogReps(attempt.count, attempt.key);
      if (result.saved) {
        clearCounterState();
        onClose();
      } else {
        setSaveError(
          result.error ?? "Could not save this set. Check your connection and retry.",
        );
      }
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Could not save this set. Try again.",
      );
    } finally {
      setLogging(false);
      loggingRef.current = false;
    }
  }

  const hasPendingCommit = pendingCommit != null;
  const activeCount = pendingCommit?.count ?? repCount;
  const displayedPhase = demoPreview?.phase ?? phase;
  const displayedAngle = demoPreview?.elbowAngle ?? elbowAngle;
  const displayedDepth = demoPreview?.depthProgress ?? depthProgress;
  const displayedCue = demoPreview?.cue ?? cue;

  const modal = (
    <AnimatePresence>
      {open ? (
        <motion.div
          style={{ position: "fixed", inset: 0, zIndex: 75 }}
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduceMotion ? undefined : { opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.25, 1, 0.5, 1] }}
        >
          <button
            type="button"
            aria-label="Close webcam counter"
            onClick={onClose}
            style={{
              position: "absolute",
              inset: 0,
              border: 0,
              padding: 0,
              margin: 0,
              background: "rgba(0,0,0,0.72)",
              backdropFilter: "blur(6px)",
              cursor: "pointer",
            }}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={reduceMotion ? false : { y: 18, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduceMotion ? undefined : { y: 18, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              maxWidth: 540,
              marginInline: "auto",
              maxHeight: "min(92vh, 780px)",
              overflow: "auto",
              borderTopLeftRadius: 22,
              borderTopRightRadius: 22,
              border: "1px solid var(--line)",
              background: "#0d0e0c",
              padding: "18px 18px calc(18px + env(safe-area-inset-bottom))",
              boxShadow: "0 -18px 60px rgba(0,0,0,0.7)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                marginBottom: 12,
              }}
            >
              <div>
                <div id={titleId} style={{ fontSize: 16, fontWeight: 800 }}>
                  Auto-count with camera
                </div>
                <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 2 }}>
                  On-device pose detection · full depth (≤{activeConfig.depthAngleDeg}°) + lockout (≥{activeConfig.lockoutAngleDeg}°)
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                style={{
                  borderRadius: 12,
                  border: "1px solid var(--line)",
                  background: "transparent",
                  color: "var(--muted)",
                  padding: "8px 12px",
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>

            {/* Camera / Preview stage */}
            <div
              ref={stageRef}
              style={{
                position: "relative",
                aspectRatio: "4 / 3",
                borderRadius: 16,
                overflow: "hidden",
                border: "1px solid var(--line)",
                background:
                  "radial-gradient(80% 70% at 50% 25%, rgba(200,245,66,0.08), rgba(8,9,8,0.96))",
              }}
            >
              <video
                ref={videoRef}
                playsInline
                muted
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  transform: "scaleX(-1)",
                  opacity: cameraState === "running" ? 1 : 0,
                }}
              />
              <canvas
                ref={canvasRef}
                width={640}
                height={480}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  pointerEvents: "none",
                  opacity: cameraState === "running" ? 1 : 0.45,
                }}
              />

              {cameraState !== "running" ? (
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 2,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "46px 26px 76px",
                    textAlign: "center",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 14, color: "var(--text)", fontWeight: 700 }}>
                    {cameraState === "starting"
                      ? "Loading pose model…"
                      : hasPendingCommit
                        ? `Pending set (${activeCount} ${activeCount === 1 ? "pushup" : "pushups"}) waiting to save`
                        : "Webcam stays local — nothing is uploaded"}
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--muted)", maxWidth: 310, lineHeight: 1.4 }}>
                    {hasPendingCommit
                      ? "Retry logging below to keep your set safe, or tap Reset to discard it before starting a new set."
                      : cameraError ??
                        "Prop your laptop or phone at a side or 3/4 angle so shoulders, elbows, and wrists stay visible."}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center", marginTop: 4 }}>
                    <button
                      type="button"
                      disabled={cameraState === "starting" || hasPendingCommit || logging}
                      onClick={() => void startWebcam()}
                      style={{
                        minHeight: 40,
                        padding: "0 18px",
                        borderRadius: "var(--radius-pill)",
                        border: "1px solid transparent",
                        background:
                          hasPendingCommit || logging ? "rgba(255,255,255,0.1)" : "var(--accent)",
                        color: hasPendingCommit || logging ? "var(--muted)" : "#080908",
                        fontSize: 13,
                        fontWeight: 800,
                        cursor:
                          cameraState === "starting"
                            ? "wait"
                            : hasPendingCommit || logging
                              ? "not-allowed"
                              : "pointer",
                      }}
                    >
                      {cameraState === "starting" ? "Starting…" : "Enable webcam"}
                    </button>
                  </div>
                  {!hasPendingCommit ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowCalibration((v) => !v)}
                        style={{
                          marginTop: 2,
                          background: "transparent",
                          border: "none",
                          color: "var(--muted)",
                          fontSize: 12,
                          cursor: "pointer",
                          textDecoration: "underline",
                          textUnderlineOffset: 3,
                        }}
                      >
                        {showCalibration ? "Hide validation preview" : "Preview depth & lockout check"}
                      </button>
                      {showCalibration ? (
                        <div style={{ display: "flex", gap: 8, marginTop: 2 }}>
                          <button
                            type="button"
                            onClick={() => runCalibrationPreview(false)}
                            style={{
                              minHeight: 32,
                              padding: "0 12px",
                              borderRadius: "var(--radius-pill)",
                              border: "1px solid var(--line)",
                              background: "rgba(8,9,8,0.82)",
                              color: "var(--text)",
                              fontSize: 12,
                              fontWeight: 650,
                              cursor: "pointer",
                            }}
                          >
                            Preview full rep
                          </button>
                          <button
                            type="button"
                            onClick={() => runCalibrationPreview(true)}
                            style={{
                              minHeight: 32,
                              padding: "0 12px",
                              borderRadius: "var(--radius-pill)",
                              border: "1px solid var(--line)",
                              background: "rgba(8,9,8,0.82)",
                              color: "var(--muted)",
                              fontSize: 12,
                              fontWeight: 650,
                              cursor: "pointer",
                            }}
                          >
                            Preview shallow
                          </button>
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </div>
              ) : null}

              {/* Top status pill */}
              <div
                style={{
                  position: "absolute",
                  top: 10,
                  left: 10,
                  zIndex: 3,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "5px 10px",
                  borderRadius: 999,
                  background: "rgba(8,9,8,0.72)",
                  border: "1px solid rgba(242,243,239,0.12)",
                  fontSize: 12,
                }}
              >
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    background: tracking ? "var(--accent)" : "var(--muted)",
                  }}
                />
                <span>
                  {demoPreview
                    ? "Preview"
                    : tracking
                      ? "Tracking"
                      : cameraState === "running"
                        ? "Seeking pose"
                        : "Standby"}
                </span>
                {displayedAngle != null ? (
                  <span style={{ color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>
                    {displayedAngle}°
                  </span>
                ) : null}
              </div>

              {/* Vertical depth bar */}
              <div
                style={{
                  position: "absolute",
                  right: 12,
                  top: 44,
                  bottom: 62,
                  zIndex: 3,
                  width: 8,
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.14)",
                  overflow: "hidden",
                }}
                aria-hidden
              >
                <div
                  style={{
                    width: "100%",
                    height: `${Math.round(displayedDepth * 100)}%`,
                    background:
                      displayedPhase === "bottom"
                        ? "var(--accent)"
                        : "rgba(200,245,66,0.65)",
                    transition: "height 80ms linear",
                  }}
                />
              </div>

              {/* Bottom counter overlay */}
              <div
                style={{
                  position: "absolute",
                  left: 10,
                  right: 10,
                  bottom: 10,
                  zIndex: 3,
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "8px 14px",
                  borderRadius: 14,
                  background: "rgba(8,9,8,0.78)",
                  border: "1px solid rgba(242,243,239,0.12)",
                }}
              >
                <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                  <span
                    style={{
                      fontSize: 34,
                      fontWeight: 850,
                      letterSpacing: "-0.04em",
                      fontVariantNumeric: "tabular-nums",
                      color: activeCount > 0 ? "var(--accent)" : "var(--text)",
                    }}
                  >
                    {activeCount}
                  </span>
                  <span style={{ color: "var(--muted)", fontSize: 12 }}>
                    {activeCount === 1 ? "rep" : "reps"}
                    {incompleteReps > 0 ? ` · ${incompleteReps} shallow` : ""}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: "rgba(242,243,239,0.88)",
                    textAlign: "right",
                  }}
                >
                  {flashNote ? (
                    <span role="status" aria-live="polite">
                      {flashNote}
                    </span>
                  ) : (
                    <span>{demoPreview?.status ?? CUE_LABEL[displayedCue]}</span>
                  )}
                </div>
              </div>
            </div>

            {saveError ? (
              <div
                role="alert"
                style={{
                  marginTop: 10,
                  padding: "10px 12px",
                  borderRadius: 12,
                  border: "1px solid rgba(255,92,92,0.4)",
                  background: "rgba(255,92,92,0.08)",
                  color: "var(--text)",
                  fontSize: 13,
                }}
              >
                {saveError}
              </div>
            ) : null}

            {/* Quiet toggle bar */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                marginTop: 12,
              }}
            >
              <TogglePill
                active={strictMode}
                label={strictMode ? "Strict ≤85°" : "Standard ≤92°"}
                onClick={() => setStrictMode((v) => !v)}
              />
              <TogglePill
                active={audioEnabled}
                label={audioEnabled ? "Audio on" : "Audio off"}
                onClick={() => setAudioEnabled((v) => !v)}
              />
              <TogglePill
                active={hapticsEnabled}
                label={hapticsEnabled ? "Haptics on" : "Haptics off"}
                onClick={() => setHapticsEnabled((v) => !v)}
              />
              {cameraState === "running" ? (
                <TogglePill active={false} label="Stop camera" onClick={stopCamera} />
              ) : null}
              <TogglePill
                active={false}
                label="Reset"
                disabled={logging}
                onClick={resetCounter}
              />
            </div>

            {/* Commit action */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr auto",
                gap: 10,
                marginTop: 14,
              }}
            >
              <button
                type="button"
                disabled={activeCount <= 0 || logging}
                onClick={() => void commitReps()}
                style={{
                  minHeight: 48,
                  borderRadius: "var(--radius-pill)",
                  border: "1px solid transparent",
                  background: activeCount > 0 ? "var(--accent)" : "rgba(255,255,255,0.08)",
                  color: activeCount > 0 ? "#080908" : "var(--muted)",
                  fontWeight: 850,
                  cursor: activeCount > 0 && !logging ? "pointer" : "not-allowed",
                }}
              >
                {activeCount > 0
                  ? logging
                    ? "Logging…"
                    : hasPendingCommit
                      ? `Retry logging ${activeCount} ${activeCount === 1 ? "pushup" : "pushups"}`
                      : `Log ${activeCount} ${activeCount === 1 ? "pushup" : "pushups"}`
                  : "Complete a clean rep to log"}
              </button>
              <button
                type="button"
                onClick={onClose}
                style={{
                  minHeight: 48,
                  padding: "0 18px",
                  borderRadius: "var(--radius-pill)",
                  border: "1px solid var(--line)",
                  background: "transparent",
                  color: "var(--muted)",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Done
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );

  if (typeof document === "undefined") return modal;
  return createPortal(modal, document.body);
}

function TogglePill({
  label,
  active,
  disabled,
  onClick,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      style={{
        minHeight: 34,
        padding: "0 12px",
        borderRadius: "var(--radius-pill)",
        border: active
          ? "1px solid rgba(200,245,66,0.45)"
          : "1px solid var(--line)",
        background: active
          ? "rgba(200,245,66,0.12)"
          : "rgba(255,255,255,0.03)",
        color: active ? "var(--accent)" : "var(--muted)",
        fontSize: 12,
        fontWeight: 700,
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      {label}
    </button>
  );
}
