import { describe, expect, it } from "vitest";
import { PUSH_LADDER, SQUAT_LADDER } from "../program/catalog";
import { supportsSessionCameraCounting } from "./cameraBridge";
import {
  PushupRepValidator,
  STRICT_REP_VALIDATOR_CONFIG,
  computeJointAngle,
  type PoseFrame,
  type PosePoint,
} from "./repValidator";

/**
 * Construct a realistic side-profile pushup frame with a given elbow angle (in degrees).
 * Shoulder sits above/behind elbow, wrist sits on the floor below elbow (y >= elbow.y).
 */
function frameWithElbowAngle(
  angleDeg: number,
  timestampMs: number,
  options: {
    confidence?: number;
    side?: "left" | "right" | "both";
    hipSag?: boolean;
    handsAboveHead?: boolean;
  } = {},
): PoseFrame {
  const confidence = options.confidence ?? 0.9;
  const side = options.side ?? "left";
  // Elbow at (0.5, 0.55). Wrist straight down-right at (0.5, 0.85) -> vector BC = (0, 0.30).
  const elbow: PosePoint = { x: 0.5, y: 0.55, confidence };
  const wrist: PosePoint = options.handsAboveHead
    ? { x: 0.5, y: 0.15, confidence }
    : { x: 0.5, y: 0.85, confidence };
  // Rotate vector BA from BC by `angleDeg` counter-clockwise (moving shoulder up-left).
  const rad = (angleDeg * Math.PI) / 180;
  const len = 0.25;
  // BC points along +y (0, 1). Rotating by angleDeg gives (-sin(rad), cos(rad)) in top-down coords:
  // at 180°, shoulder is at (0.5, 0.30) straight above elbow -> elbow angle = 180°.
  // at 90°, shoulder is at (0.25, 0.55) level with elbow -> elbow angle = 90°.
  const shoulder: PosePoint = {
    x: elbow.x - Math.sin(rad) * len,
    y: elbow.y + Math.cos(rad) * len,
    confidence,
  };
  const hip: PosePoint = options.hipSag
    ? { x: 0.25, y: 0.78, confidence }
    : { x: 0.25, y: shoulder.y + 0.02, confidence };
  const ankle: PosePoint = { x: 0.05, y: shoulder.y + 0.05, confidence };

  const arm = { shoulder, elbow, wrist, hip, ankle };
  const frame: PoseFrame = { timestampMs };
  if (side === "left" || side === "both") {
    frame.leftShoulder = arm.shoulder;
    frame.leftElbow = arm.elbow;
    frame.leftWrist = arm.wrist;
    frame.leftHip = arm.hip;
    frame.leftAnkle = arm.ankle;
  }
  if (side === "right" || side === "both") {
    frame.rightShoulder = arm.shoulder;
    frame.rightElbow = arm.elbow;
    frame.rightWrist = arm.wrist;
    frame.rightHip = arm.hip;
    frame.rightAnkle = arm.ankle;
  }
  return frame;
}

/** Feed a sequence of (angleDeg, dtMs) samples and collect all emitted events. */
function runSequence(
  validator: PushupRepValidator,
  angles: number[],
  stepMs = 40,
  startMs = 0,
) {
  let t = startMs;
  const updates = [];
  for (const a of angles) {
    updates.push(validator.update(frameWithElbowAngle(a, t)));
    t += stepMs;
  }
  return updates;
}

describe("computeJointAngle", () => {
  it("computes right, straight, and acute angles accurately", () => {
    const a: PosePoint = { x: 0, y: 0, confidence: 1 };
    const b: PosePoint = { x: 0, y: 1, confidence: 1 };
    const c90: PosePoint = { x: 1, y: 1, confidence: 1 };
    const c180: PosePoint = { x: 0, y: 2, confidence: 1 };
    expect(computeJointAngle(a, b, c90)).toBeCloseTo(90, 5);
    expect(computeJointAngle(a, b, c180)).toBeCloseTo(180, 5);
  });

  it("returns null on degenerate zero-length bones", () => {
    const p: PosePoint = { x: 0.5, y: 0.5, confidence: 1 };
    expect(computeJointAngle(p, p, { x: 0.6, y: 0.6, confidence: 1 })).toBeNull();
  });

  it("preserves true 90° pixel-space angles on rectangular camera frames", () => {
    for (const [w, h] of [
      [640, 480],
      [480, 640],
      [1280, 720],
    ] as const) {
      const a: PosePoint = { x: 200 / w, y: 200 / h, confidence: 1 };
      const b: PosePoint = { x: 200 / w, y: 300 / h, confidence: 1 };
      const c: PosePoint = { x: 300 / w, y: 300 / h, confidence: 1 };
      expect(computeJointAngle(a, b, c, w / h)).toBeCloseTo(90, 4);
    }
  });
});

describe("PushupRepValidator", () => {
  it("requires initial top lockout before starting rep detection", () => {
    const v = new PushupRepValidator();
    // Starting in a bent position never counts a rep even if user straightens out.
    const updates = runSequence(v, [80, 80, 80, 80, 120, 165, 170, 170, 170, 170], 50);
    expect(v.getCount()).toBe(0);
    expect(updates.at(-1)?.phase).toBe("top");
  });

  it("counts a clean full-depth + full-lockout rep and emits depth_reached then rep_counted", () => {
    const v = new PushupRepValidator();
    const seq = [
      // Establish lockout (6 frames * 50ms = 250ms >= 150ms)
      170, 170, 170, 170, 170, 170,
      // Smooth controlled descent to full depth (80°)
      155, 138, 120, 104, 88, 80, 78, 80, 82,
      // Controlled ascent back to full lockout (170°)
      100, 122, 145, 162, 170, 172, 172, 172,
    ];
    const updates = runSequence(v, seq, 50);
    const events = updates.map((u) => u.event).filter((e) => e != null);
    expect(v.getCount()).toBe(1);
    expect(v.getIncompleteCount()).toBe(0);
    expect(events.map((e) => e.type)).toEqual(["depth_reached", "rep_counted"]);
    const repEvent = events[1]!;
    if (repEvent.type === "rep_counted") {
      expect(repEvent.repNumber).toBe(1);
      expect(repEvent.minAngleDeg).toBeLessThanOrEqual(92);
      expect(repEvent.lockoutAngleDeg).toBeGreaterThanOrEqual(155);
    }
  });

  it("rejects shallow half-reps and emits a shallow_rep coaching event", () => {
    const v = new PushupRepValidator();
    const seq = [
      170, 170, 170, 170, 170, 170,
      // Only bends to ~110° — never hits <= 92° depth!
      150, 135, 120, 112, 110, 110, 112,
      // Returns to full lockout
      130, 150, 165, 170, 172, 172, 172,
    ];
    const updates = runSequence(v, seq, 50);
    const events = updates.map((u) => u.event).filter((e) => e != null);
    expect(v.getCount()).toBe(0);
    expect(v.getIncompleteCount()).toBe(1);
    expect(events.map((e) => e.type)).toEqual(["shallow_rep"]);
  });

  it("does not award a rep until full top lockout is achieved", () => {
    const v = new PushupRepValidator();
    const seq = [
      170, 170, 170, 170, 170, 170,
      // Full depth
      135, 110, 88, 80, 78, 80,
      // Stops halfway up at 145° (below 155° lockout)
      110, 135, 145, 145, 145, 145,
    ];
    const updates = runSequence(v, seq, 50);
    expect(v.getCount()).toBe(0);
    expect(updates.at(-1)?.phase).toBe("bottom");
    expect(updates.at(-1)?.cue).toBe("lockout_top");
  });

  it("ignores single-frame noise spikes at depth", () => {
    const v = new PushupRepValidator();
    const seq = [
      170, 170, 170, 170, 170, 170,
      135, 130, 130,
      // Single glitch frame at 60° then immediately back to 135° -> EMA + dwell prevent depth confirmation
      60, 135, 140, 165, 170, 170, 170,
    ];
    runSequence(v, seq, 33);
    expect(v.getCount()).toBe(0);
  });

  it("rejects overhead hand waving where wrists are above shoulders", () => {
    const v = new PushupRepValidator();
    const update = v.update(frameWithElbowAngle(90, 100, { handsAboveHead: true }));
    expect(update.tracking).toBe(false);
    expect(update.cue).toBe("position_body");
  });

  it("resets cleanly to seeking if tracking is lost for more than trackingLostResetMs", () => {
    const v = new PushupRepValidator();
    runSequence(v, [170, 170, 170, 170, 170, 130, 90, 80, 78, 80], 50, 0);
    // Drop tracking for 1.5s
    const lost = v.update({ timestampMs: 2500 });
    expect(lost.tracking).toBe(false);
    expect(lost.phase).toBe("seeking");
    // Reappearing at lockout does NOT credit an interrupted rep.
    runSequence(v, [170, 170, 170, 170, 170], 50, 2600);
    expect(v.getCount()).toBe(0);
  });

  it("resets an interrupted rep even when the first frame after a 5s pause is valid", () => {
    const v = new PushupRepValidator();
    runSequence(v, [170, 170, 170, 170, 170, 130, 90, 80, 78, 80], 50, 0);
    // 5 seconds later, user reappears locked out without any invalid frames in between
    runSequence(v, [170, 170, 170, 170, 170], 50, 5600);
    expect(v.getCount()).toBe(0);
  });

  it("supports strict mode with deeper angle and higher lockout thresholds", () => {
    const v = new PushupRepValidator(STRICT_REP_VALIDATOR_CONFIG);
    // 90° passes standard (<=92°) but does NOT pass strict (<=85°)
    const seq = [
      170, 170, 170, 170, 170, 170,
      140, 115, 92, 90, 90, 90,
      120, 150, 168, 170, 170, 170,
    ];
    runSequence(v, seq, 50);
    expect(v.getCount()).toBe(0);
    expect(v.getIncompleteCount()).toBe(1);
  });

  it("counts multiple consecutive valid reps accurately", () => {
    const v = new PushupRepValidator();
    const oneRep = [140, 115, 90, 78, 76, 78, 105, 138, 165, 172, 172, 172];
    const seq = [170, 170, 170, 170, 170, ...oneRep, ...oneRep, ...oneRep];
    runSequence(v, seq, 50);
    expect(v.getCount()).toBe(3);
  });

  it("rejects standing upright arm bends when hips are far below shoulders vertically", () => {
    const v = new PushupRepValidator();
    let t = 0;
    for (const a of [170, 170, 170, 170, 130, 80, 75, 80, 140, 170, 170, 170]) {
      const f = frameWithElbowAngle(a, t);
      f.leftHip = { x: f.leftShoulder!.x + 0.02, y: f.leftShoulder!.y + 0.32, confidence: 0.9 };
      const u = v.update(f);
      expect(u.tracking).toBe(false);
      t += 50;
    }
    expect(v.getCount()).toBe(0);
  });

  it("prefers the higher-confidence arm in side-profile shots and blends when both are clear", () => {
    const v = new PushupRepValidator();
    const bothClear = v.update(frameWithElbowAngle(170, 0, { side: "both", confidence: 0.9 }));
    expect(bothClear.activeSide).toBe("both");

    const f = frameWithElbowAngle(170, 50, { side: "both", confidence: 0.9 });
    f.rightElbow = { ...f.rightElbow!, confidence: 0.5 };
    const leftDominant = v.update(f);
    expect(leftDominant.activeSide).toBe("left");
  });

  it("enables session camera counting only for symmetric push variants", () => {
    const regular = PUSH_LADDER.levels.find((l) => l.name === "Vanlige pushups")!;
    const archer = PUSH_LADDER.levels.find((l) => l.name === "Archer-pushups")!;
    const oneArm = PUSH_LADDER.levels.find((l) => l.name === "Ettarms-pushups")!;
    expect(supportsSessionCameraCounting("push", regular)).toBe(true);
    expect(supportsSessionCameraCounting("push", archer)).toBe(false);
    expect(supportsSessionCameraCounting("push", oneArm)).toBe(false);
    expect(supportsSessionCameraCounting("squat", SQUAT_LADDER.levels[0]!)).toBe(false);
  });
});
