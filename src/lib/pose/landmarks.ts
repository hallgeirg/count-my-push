import type { PoseFrame, PosePoint } from "./repValidator";

export type MediaPipeLandmark = {
  x: number;
  y: number;
  visibility?: number;
};

function toPoint(lm: MediaPipeLandmark | undefined): PosePoint | undefined {
  if (!lm) return undefined;
  return {
    x: lm.x,
    y: lm.y,
    confidence: typeof lm.visibility === "number" ? lm.visibility : 0.85,
  };
}

/**
 * Maps MediaPipe's 33-point pose landmark array into our normalized PoseFrame.
 * Indices: 11/12 shoulders, 13/14 elbows, 15/16 wrists, 23/24 hips, 27/28 ankles.
 */
export function landmarksToPoseFrame(
  landmarks: MediaPipeLandmark[] | undefined,
  timestampMs: number,
  aspectRatio = 1,
): PoseFrame | null {
  if (!landmarks || landmarks.length < 29) return null;
  return {
    timestampMs,
    aspectRatio:
      Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1,
    leftShoulder: toPoint(landmarks[11]),
    rightShoulder: toPoint(landmarks[12]),
    leftElbow: toPoint(landmarks[13]),
    rightElbow: toPoint(landmarks[14]),
    leftWrist: toPoint(landmarks[15]),
    rightWrist: toPoint(landmarks[16]),
    leftHip: toPoint(landmarks[23]),
    rightHip: toPoint(landmarks[24]),
    leftAnkle: toPoint(landmarks[27]),
    rightAnkle: toPoint(landmarks[28]),
  };
}
