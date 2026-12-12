import { describe, expect, it } from "vitest";
import {
  PushupRepValidator,
  STRICT_REP_VALIDATOR_CONFIG,
  computeJointAngle,
  type PoseFrame,
  type PosePoint,
} from "../../src/lib/pose/repValidator";
import { landmarksToPoseFrame } from "../../src/lib/pose/landmarks";

function frameAt(angleDeg: number, timestampMs: number, side: "left" | "right" | "both" = "left"): PoseFrame {
  const elbow: PosePoint = { x: 0.5, y: 0.55, confidence: 0.9 };
  const wrist: PosePoint = { x: 0.5, y: 0.85, confidence: 0.9 };
  const rad = (angleDeg * Math.PI) / 180;
  const shoulder: PosePoint = {
    x: elbow.x - Math.sin(rad) * 0.25,
    y: elbow.y + Math.cos(rad) * 0.25,
    confidence: 0.9,
  };
  const frame: PoseFrame = { timestampMs };
  if (side === "left" || side === "both") {
    frame.leftShoulder = shoulder;
    frame.leftElbow = elbow;
    frame.leftWrist = wrist;
  }
  if (side === "right" || side === "both") {
    frame.rightShoulder = shoulder;
    frame.rightElbow = elbow;
    frame.rightWrist = wrist;
  }
  return frame;
}

function feed(v: PushupRepValidator, angles: number[], dt = 50) {
  let t = 0;
  return angles.map((a) => {
    const out = v.update(frameAt(a, t));
    t += dt;
    return out;
  });
}

describe("web PushupRepValidator", () => {
  it("computes true anatomical angles on rectangular camera aspect ratios", () => {
    // 90° right angle in pixel space across landscape 4:3, portrait 3:4, and 16:9.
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

  it("does not credit an interrupted rep when tracking resumes after a long gap", () => {
    const v = new PushupRepValidator();
    // Lockout -> reach full depth at t = 550ms
    let t = 0;
    for (const a of [170, 170, 170, 170, 170, 135, 110, 88, 78, 78, 80]) {
      v.update(frameAt(a, t));
      t += 50;
    }
    // Pause for 5 seconds with no frames, then resume directly with valid lockout frames.
    t += 5000;
    for (const a of [170, 170, 170, 170, 170]) {
      v.update(frameAt(a, t));
      t += 50;
    }
    expect(v.getCount()).toBe(0);
  });

  it("resets in-progress rep phase on setConfig while keeping banked reps intact", () => {
    const v = new PushupRepValidator();
    let t = 0;
    // Complete 1 standard rep
    for (const a of [
      170, 170, 170, 170, 170,
      140, 115, 90, 80, 78, 82,
      110, 145, 165, 172, 172, 172,
    ]) {
      v.update(frameAt(a, t));
      t += 50;
    }
    expect(v.getCount()).toBe(1);
    // Descend to standard depth (90°), then switch to strict mid-rep
    for (const a of [140, 115, 90, 89, 89]) {
      v.update(frameAt(a, t));
      t += 50;
    }
    v.setConfig(STRICT_REP_VALIDATOR_CONFIG);
    // Returning to lockout after mode change must NOT credit the standard-depth rep.
    for (const a of [130, 165, 170, 170, 170]) {
      v.update(frameAt(a, t));
      t += 50;
    }
    expect(v.getCount()).toBe(1);
  });

  it("counts clean reps only after initial lockout, full depth, and top lockout", () => {
    const v = new PushupRepValidator();
    const updates = feed(v, [
      170, 170, 170, 170, 170,
      140, 115, 90, 80, 78, 82,
      110, 145, 165, 172, 172, 172,
    ]);
    const events = updates.map((u) => u.event).filter((e) => e != null);
    expect(v.getCount()).toBe(1);
    expect(events.map((e) => e.type)).toEqual(["depth_reached", "rep_counted"]);
  });

  it("rejects shallow reps and increments incompleteReps", () => {
    const v = new PushupRepValidator();
    const updates = feed(v, [
      170, 170, 170, 170, 170,
      145, 120, 112, 110, 115,
      145, 165, 172, 172, 172,
    ]);
    expect(v.getCount()).toBe(0);
    expect(v.getIncompleteCount()).toBe(1);
    expect(updates.some((u) => u.event?.type === "shallow_rep")).toBe(true);
  });

  it("enforces stricter depth & lockout in strict mode", () => {
    const v = new PushupRepValidator(STRICT_REP_VALIDATOR_CONFIG);
    feed(v, [
      170, 170, 170, 170, 170,
      140, 115, 90, 89, 89,
      125, 155, 168, 170, 170,
    ]);
    expect(v.getCount()).toBe(0);
    expect(v.getIncompleteCount()).toBe(1);
  });

  it("rejects standing upright arm bends when hips are vertically below shoulders", () => {
    const v = new PushupRepValidator();
    const standing = (angleDeg: number, timestampMs: number): PoseFrame => {
      const f = frameAt(angleDeg, timestampMs);
      // Standing upright: hip far below shoulder with nearly identical x.
      f.leftHip = { x: f.leftShoulder!.x + 0.02, y: f.leftShoulder!.y + 0.32, confidence: 0.9 };
      return f;
    };
    let t = 0;
    for (const a of [170, 170, 170, 170, 130, 80, 75, 80, 140, 170, 170, 170]) {
      const u = v.update(standing(a, t));
      expect(u.tracking).toBe(false);
      t += 50;
    }
    expect(v.getCount()).toBe(0);
  });

  it("maps MediaPipe 33-landmark arrays to PoseFrame cleanly", () => {
    const landmarks = Array.from({ length: 33 }, (_, i) => ({
      x: i / 100,
      y: (i + 1) / 100,
      visibility: 0.92,
    }));
    const frame = landmarksToPoseFrame(landmarks, 1234);
    expect(frame).not.toBeNull();
    expect(frame!.timestampMs).toBe(1234);
    expect(frame!.leftShoulder).toEqual({ x: 0.11, y: 0.12, confidence: 0.92 });
    expect(frame!.rightElbow).toEqual({ x: 0.14, y: 0.15, confidence: 0.92 });
    expect(frame!.rightAnkle).toEqual({ x: 0.28, y: 0.29, confidence: 0.92 });
    expect(landmarksToPoseFrame([], 100)).toBeNull();
  });
});
