export type PosePoint = {
  /** Normalized horizontal coordinate in [0, 1]. */
  x: number;
  /** Normalized vertical coordinate in [0, 1], where 0 is top and 1 is bottom. */
  y: number;
  /** Keypoint confidence in [0, 1]. */
  confidence: number;
};

export type PoseFrame = {
  timestampMs: number;
  /** Source frame width / height ratio (e.g. 640/480 = 1.333) so angles are computed in isotropic pixel geometry. */
  aspectRatio?: number;
  leftShoulder?: PosePoint;
  leftElbow?: PosePoint;
  leftWrist?: PosePoint;
  leftHip?: PosePoint;
  leftAnkle?: PosePoint;
  rightShoulder?: PosePoint;
  rightElbow?: PosePoint;
  rightWrist?: PosePoint;
  rightHip?: PosePoint;
  rightAnkle?: PosePoint;
};

export type RepPhase = "seeking" | "top" | "descending" | "bottom";

export type FormCue =
  | "position_body"
  | "lockout_start"
  | "ready"
  | "lower_controlled"
  | "depth_confirmed"
  | "lockout_top"
  | "shallow_rep"
  | "plank_alignment"
  | "rep_complete";

export type RepEvent =
  | { type: "depth_reached"; angleDeg: number }
  | {
      type: "rep_counted";
      repNumber: number;
      minAngleDeg: number;
      lockoutAngleDeg: number;
      durationMs: number;
    }
  | { type: "shallow_rep"; minAngleDeg: number; targetDepthDeg: number };

export type RepValidatorConfig = {
  /** Elbow angle at or below which full depth is confirmed. Default 92°. */
  depthAngleDeg: number;
  /** Elbow angle at or above which full lockout is confirmed. Default 155°. */
  lockoutAngleDeg: number;
  /** Elbow angle below which a descent begins (hysteresis below lockout). Default 142°. */
  descentStartAngleDeg: number;
  /** If a rep dips below this without reaching depthAngleDeg and locks out, emit shallow_rep. Default 128°. */
  shallowWarningAngleDeg: number;
  /** Minimum dwell time (ms) in depth or lockout zone to reject single-frame jitter. Default 45ms. */
  minPhaseHoldMs: number;
  /** Minimum dwell time (ms) at top lockout before entering ready state from seeking. Default 120ms. */
  initialLockoutHoldMs: number;
  /** Minimum total rep duration (ms) from descent start to lockout. Default 450ms. */
  minRepDurationMs: number;
  /** Minimum keypoint confidence required to trust an arm measurement. Default 0.45. */
  minConfidence: number;
  /** Time constant (ms) for frame-rate-independent EMA smoothing. Default 45ms. */
  smoothingTauMs: number;
  /** Reset to seeking if pose tracking is lost longer than this (ms). Default 1200ms. */
  trackingLostResetMs: number;
};

export const DEFAULT_REP_VALIDATOR_CONFIG: RepValidatorConfig = {
  depthAngleDeg: 92,
  lockoutAngleDeg: 155,
  descentStartAngleDeg: 142,
  shallowWarningAngleDeg: 128,
  minPhaseHoldMs: 45,
  initialLockoutHoldMs: 120,
  minRepDurationMs: 450,
  minConfidence: 0.45,
  smoothingTauMs: 45,
  trackingLostResetMs: 1200,
};

export const STRICT_REP_VALIDATOR_CONFIG: RepValidatorConfig = {
  ...DEFAULT_REP_VALIDATOR_CONFIG,
  depthAngleDeg: 85,
  lockoutAngleDeg: 160,
  descentStartAngleDeg: 145,
};

export type RepUpdate = {
  phase: RepPhase;
  tracking: boolean;
  activeSide: "left" | "right" | "both" | null;
  elbowAngleDeg: number | null;
  bodyLineAngleDeg: number | null;
  /** 0 at full lockout, 1 at full depth. */
  depthProgress: number;
  repCount: number;
  incompleteReps: number;
  cue: FormCue;
  event: RepEvent | null;
};

/**
 * Interior angle ABC in degrees, in [0, 180], or null if degenerate.
 * Applies `aspectRatio = width / height` to horizontal deltas so normalized
 * coordinates from rectangular frames (e.g. 4:3 or 16:9) yield true anatomical angles.
 */
export function computeJointAngle(
  a: PosePoint,
  b: PosePoint,
  c: PosePoint,
  aspectRatio = 1,
): number | null {
  const ratio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const bax = (a.x - b.x) * ratio;
  const bay = a.y - b.y;
  const bcx = (c.x - b.x) * ratio;
  const bcy = c.y - b.y;
  const magBA = Math.hypot(bax, bay);
  const magBC = Math.hypot(bcx, bcy);
  if (magBA < 1e-4 || magBC < 1e-4) return null;
  const cosTheta = Math.max(
    -1,
    Math.min(1, (bax * bcx + bay * bcy) / (magBA * magBC)),
  );
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

type ArmReading = {
  angleDeg: number;
  confidence: number;
  bodyLineAngleDeg: number | null;
};

function readArm(
  shoulder: PosePoint | undefined,
  elbow: PosePoint | undefined,
  wrist: PosePoint | undefined,
  hip: PosePoint | undefined,
  ankle: PosePoint | undefined,
  minConfidence: number,
  aspectRatio: number,
): ArmReading | null {
  if (!shoulder || !elbow || !wrist) return null;
  const confidence = Math.min(
    shoulder.confidence,
    elbow.confidence,
    wrist.confidence,
  );
  if (confidence < minConfidence) return null;
  // Reject overhead waving/curls where wrists are significantly above shoulders or elbows.
  if (wrist.y < shoulder.y - 0.08 || wrist.y < elbow.y - 0.14) return null;

  // Reject clearly upright standing posture when hip is tracked (hips far below shoulders with near-vertical torso).
  if (hip && hip.confidence >= minConfidence) {
    const torsoDx = Math.abs(hip.x - shoulder.x) * aspectRatio;
    const torsoDy = hip.y - shoulder.y;
    if (torsoDy > 0.2 && torsoDx < torsoDy * 0.38) return null;
  }

  const angleDeg = computeJointAngle(shoulder, elbow, wrist, aspectRatio);
  if (angleDeg == null) return null;

  let bodyLineAngleDeg: number | null = null;
  if (
    hip &&
    ankle &&
    hip.confidence >= minConfidence &&
    ankle.confidence >= minConfidence
  ) {
    bodyLineAngleDeg = computeJointAngle(shoulder, hip, ankle, aspectRatio);
  }

  return { angleDeg, confidence, bodyLineAngleDeg };
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export class PushupRepValidator {
  private config: RepValidatorConfig;
  private phase: RepPhase = "seeking";
  private smoothedAngle: number | null = null;
  private repCount = 0;
  private incompleteReps = 0;
  private lastTrackedAtMs: number | null = null;
  private repStartMs: number | null = null;
  private minAngleInRep = 180;
  private depthHoldStartMs: number | null = null;
  private lockoutHoldStartMs: number | null = null;
  private seekingLockoutStartMs: number | null = null;

  constructor(config: Partial<RepValidatorConfig> = {}) {
    this.config = { ...DEFAULT_REP_VALIDATOR_CONFIG, ...config };
  }

  /**
   * Update thresholds without discarding already-counted reps; resets any in-progress
   * rep phase to `seeking` so mid-rep mode changes cannot credit mismatched thresholds.
   */
  setConfig(next: Partial<RepValidatorConfig>): void {
    this.config = { ...this.config, ...next };
    this.resetInProgressRep();
  }

  reset(): void {
    this.repCount = 0;
    this.incompleteReps = 0;
    this.lastTrackedAtMs = null;
    this.resetInProgressRep();
  }

  private resetInProgressRep(): void {
    this.phase = "seeking";
    this.smoothedAngle = null;
    this.repStartMs = null;
    this.minAngleInRep = 180;
    this.depthHoldStartMs = null;
    this.lockoutHoldStartMs = null;
    this.seekingLockoutStartMs = null;
  }

  getCount(): number {
    return this.repCount;
  }

  getIncompleteCount(): number {
    return this.incompleteReps;
  }

  update(frame: PoseFrame): RepUpdate {
    const ts = frame.timestampMs;
    const aspectRatio =
      frame.aspectRatio != null && Number.isFinite(frame.aspectRatio) && frame.aspectRatio > 0
        ? frame.aspectRatio
        : 1;

    // Reset interrupted reps even when the first frame after a long gap is valid.
    if (
      this.lastTrackedAtMs != null &&
      ts - this.lastTrackedAtMs > this.config.trackingLostResetMs
    ) {
      this.resetInProgressRep();
    }

    const left = readArm(
      frame.leftShoulder,
      frame.leftElbow,
      frame.leftWrist,
      frame.leftHip,
      frame.leftAnkle,
      this.config.minConfidence,
      aspectRatio,
    );
    const right = readArm(
      frame.rightShoulder,
      frame.rightElbow,
      frame.rightWrist,
      frame.rightHip,
      frame.rightAnkle,
      this.config.minConfidence,
      aspectRatio,
    );

    if (!left && !right) {
      return {
        phase: this.phase,
        tracking: false,
        activeSide: null,
        elbowAngleDeg: this.smoothedAngle != null ? Math.round(this.smoothedAngle) : null,
        bodyLineAngleDeg: null,
        depthProgress: this.computeDepthProgress(this.smoothedAngle),
        repCount: this.repCount,
        incompleteReps: this.incompleteReps,
        cue: "position_body",
        event: null,
      };
    }

    const dtMs =
      this.lastTrackedAtMs != null ? Math.max(1, ts - this.lastTrackedAtMs) : 33;
    this.lastTrackedAtMs = ts;

    let rawAngle: number;
    let activeSide: "left" | "right" | "both";
    let bodyLineAngleDeg: number | null = null;

    if (left && right) {
      if (Math.abs(left.confidence - right.confidence) > 0.2) {
        if (left.confidence > right.confidence) {
          rawAngle = left.angleDeg;
          activeSide = "left";
          bodyLineAngleDeg = left.bodyLineAngleDeg ?? right.bodyLineAngleDeg;
        } else {
          rawAngle = right.angleDeg;
          activeSide = "right";
          bodyLineAngleDeg = right.bodyLineAngleDeg ?? left.bodyLineAngleDeg;
        }
      } else {
        const totalWeight = left.confidence + right.confidence;
        rawAngle =
          (left.angleDeg * left.confidence + right.angleDeg * right.confidence) /
          totalWeight;
        activeSide = "both";
        if (left.bodyLineAngleDeg != null && right.bodyLineAngleDeg != null) {
          bodyLineAngleDeg =
            (left.bodyLineAngleDeg + right.bodyLineAngleDeg) / 2;
        } else {
          bodyLineAngleDeg = left.bodyLineAngleDeg ?? right.bodyLineAngleDeg;
        }
      }
    } else if (left) {
      rawAngle = left.angleDeg;
      activeSide = "left";
      bodyLineAngleDeg = left.bodyLineAngleDeg;
    } else {
      rawAngle = right!.angleDeg;
      activeSide = "right";
      bodyLineAngleDeg = right!.bodyLineAngleDeg;
    }

    const tau = Math.max(1, this.config.smoothingTauMs);
    const alpha = Math.max(0.25, Math.min(0.85, 1 - Math.exp(-dtMs / tau)));
    const angle =
      this.smoothedAngle == null
        ? rawAngle
        : this.smoothedAngle + alpha * (rawAngle - this.smoothedAngle);
    this.smoothedAngle = angle;

    let event: RepEvent | null = null;
    let cue: FormCue = "ready";

    switch (this.phase) {
      case "seeking": {
        if (angle >= this.config.lockoutAngleDeg) {
          if (this.seekingLockoutStartMs == null) {
            this.seekingLockoutStartMs = ts;
          }
          if (ts - this.seekingLockoutStartMs >= this.config.initialLockoutHoldMs) {
            this.phase = "top";
            this.seekingLockoutStartMs = null;
            cue = "ready";
          } else {
            cue = "lockout_start";
          }
        } else {
          this.seekingLockoutStartMs = null;
          cue = "lockout_start";
        }
        break;
      }

      case "top": {
        if (angle <= this.config.descentStartAngleDeg) {
          this.phase = "descending";
          this.repStartMs = ts;
          this.minAngleInRep = angle;
          this.depthHoldStartMs =
            angle <= this.config.depthAngleDeg ? ts : null;
          this.lockoutHoldStartMs = null;
          cue = "lower_controlled";
        } else {
          cue =
            bodyLineAngleDeg != null && bodyLineAngleDeg < 135
              ? "plank_alignment"
              : "ready";
        }
        break;
      }

      case "descending": {
        if (angle < this.minAngleInRep) this.minAngleInRep = angle;

        if (angle <= this.config.depthAngleDeg) {
          if (this.depthHoldStartMs == null) this.depthHoldStartMs = ts;
          this.lockoutHoldStartMs = null;
          if (ts - this.depthHoldStartMs >= this.config.minPhaseHoldMs) {
            this.phase = "bottom";
            this.depthHoldStartMs = null;
            event = { type: "depth_reached", angleDeg: Math.round(angle) };
            cue = "depth_confirmed";
          } else {
            cue = "lower_controlled";
          }
        } else {
          this.depthHoldStartMs = null;
          if (angle >= this.config.lockoutAngleDeg) {
            if (this.lockoutHoldStartMs == null) this.lockoutHoldStartMs = ts;
            if (ts - this.lockoutHoldStartMs >= this.config.minPhaseHoldMs) {
              const reached = this.minAngleInRep;
              this.phase = "top";
              this.repStartMs = null;
              this.lockoutHoldStartMs = null;
              if (reached <= this.config.shallowWarningAngleDeg) {
                this.incompleteReps += 1;
                event = {
                  type: "shallow_rep",
                  minAngleDeg: Math.round(reached),
                  targetDepthDeg: this.config.depthAngleDeg,
                };
                cue = "shallow_rep";
              } else {
                cue = "ready";
              }
              this.minAngleInRep = 180;
            } else {
              cue = "lower_controlled";
            }
          } else {
            this.lockoutHoldStartMs = null;
            cue = "lower_controlled";
          }
        }
        break;
      }

      case "bottom": {
        if (angle < this.minAngleInRep) this.minAngleInRep = angle;

        if (angle >= this.config.lockoutAngleDeg) {
          if (this.lockoutHoldStartMs == null) this.lockoutHoldStartMs = ts;
          if (ts - this.lockoutHoldStartMs >= this.config.minPhaseHoldMs) {
            const durationMs =
              this.repStartMs != null ? Math.max(0, ts - this.repStartMs) : 0;
            const minAngleDeg = Math.round(this.minAngleInRep);
            const lockoutAngleDeg = Math.round(angle);

            this.phase = "top";
            this.repStartMs = null;
            this.lockoutHoldStartMs = null;
            this.minAngleInRep = 180;

            if (durationMs >= this.config.minRepDurationMs) {
              this.repCount += 1;
              event = {
                type: "rep_counted",
                repNumber: this.repCount,
                minAngleDeg,
                lockoutAngleDeg,
                durationMs,
              };
              cue = "rep_complete";
            } else {
              cue = "ready";
            }
          } else {
            cue = "lockout_top";
          }
        } else {
          this.lockoutHoldStartMs = null;
          cue =
            angle >= this.config.descentStartAngleDeg
              ? "lockout_top"
              : "depth_confirmed";
        }
        break;
      }
    }

    return {
      phase: this.phase,
      tracking: true,
      activeSide,
      elbowAngleDeg: Math.round(angle),
      bodyLineAngleDeg:
        bodyLineAngleDeg != null ? Math.round(bodyLineAngleDeg) : null,
      depthProgress: this.computeDepthProgress(angle),
      repCount: this.repCount,
      incompleteReps: this.incompleteReps,
      cue,
      event,
    };
  }

  private computeDepthProgress(angle: number | null): number {
    if (angle == null) return 0;
    const span = this.config.lockoutAngleDeg - this.config.depthAngleDeg;
    if (span <= 0) return 0;
    return clamp01((this.config.lockoutAngleDeg - angle) / span);
  }
}
