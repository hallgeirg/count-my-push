import { landmarksToPoseFrame, type MediaPipeLandmark } from "./landmarks";
import type { PoseFrame, PosePoint, RepPhase } from "./repValidator";

const MEDIAPIPE_WASM_ROOT =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm";
const MEDIAPIPE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

type MediaPipePoseResult = {
  landmarks?: MediaPipeLandmark[][];
};

type PoseLandmarkerInstance = {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): MediaPipePoseResult;
  close(): void;
};

export type WebPoseDetector = {
  detect(video: HTMLVideoElement, timestampMs: number): PoseFrame | null;
  dispose(): void;
};

export { landmarksToPoseFrame };

/**
 * Lazy-loads `@mediapipe/tasks-vision` so the main web bundle remains minimal
 * until the user explicitly activates webcam mode.
 */
export async function createWebPoseDetector(): Promise<WebPoseDetector> {
  const vision = await import("@mediapipe/tasks-vision");
  const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT);
  const landmarker = (await vision.PoseLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: MEDIAPIPE_MODEL_URL,
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  }).catch(() =>
    vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: MEDIAPIPE_MODEL_URL,
        delegate: "CPU",
      },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    }),
  )) as unknown as PoseLandmarkerInstance;

  return {
    detect(video: HTMLVideoElement, timestampMs: number): PoseFrame | null {
      const aspectRatio =
        video.videoWidth > 0 && video.videoHeight > 0
          ? video.videoWidth / video.videoHeight
          : 1;
      const result = landmarker.detectForVideo(video, timestampMs);
      return landmarksToPoseFrame(result.landmarks?.[0], timestampMs, aspectRatio);
    },
    dispose() {
      try {
        landmarker.close();
      } catch {
        // Ignore teardown errors on already-closed WASM instances.
      }
    },
  };
}

const BONE_PAIRS: ReadonlyArray<[keyof PoseFrame, keyof PoseFrame]> = [
  ["leftShoulder", "leftElbow"],
  ["leftElbow", "leftWrist"],
  ["rightShoulder", "rightElbow"],
  ["rightElbow", "rightWrist"],
  ["leftShoulder", "rightShoulder"],
  ["leftShoulder", "leftHip"],
  ["rightShoulder", "rightHip"],
  ["leftHip", "leftAnkle"],
  ["rightHip", "rightAnkle"],
];

/**
 * Projects normalized pose coordinates onto a canvas matching CSS `object-fit: cover`
 * scaling/cropping for arbitrary webcam aspect ratios (e.g. 16:9 inside a 4:3 stage).
 */
export function drawPoseSkeleton(
  ctx: CanvasRenderingContext2D,
  frame: PoseFrame | null,
  width: number,
  height: number,
  phase: RepPhase,
  mirrored = true,
): void {
  ctx.clearRect(0, 0, width, height);
  if (!frame || width <= 0 || height <= 0) return;

  const sourceAspect =
    frame.aspectRatio != null && frame.aspectRatio > 0 ? frame.aspectRatio : width / height;
  const stageAspect = width / height;
  let drawW = width;
  let drawH = height;
  let offsetX = 0;
  let offsetY = 0;
  if (sourceAspect > stageAspect) {
    drawH = height;
    drawW = height * sourceAspect;
    offsetX = (width - drawW) / 2;
  } else {
    drawW = width;
    drawH = width / sourceAspect;
    offsetY = (height - drawH) / 2;
  }

  const color =
    phase === "bottom"
      ? "#c8f542"
      : phase === "descending"
        ? "rgba(200, 245, 66, 0.78)"
        : "rgba(242, 243, 239, 0.72)";

  const project = (pt: PosePoint) => ({
    x: offsetX + (mirrored ? 1 - pt.x : pt.x) * drawW,
    y: offsetY + pt.y * drawH,
  });

  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";

  for (const [aKey, bKey] of BONE_PAIRS) {
    const a = frame[aKey] as PosePoint | undefined;
    const b = frame[bKey] as PosePoint | undefined;
    if (!a || !b || a.confidence < 0.45 || b.confidence < 0.45) continue;
    const pa = project(a);
    const pb = project(b);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }

  const keys: Array<keyof PoseFrame> = [
    "leftShoulder",
    "leftElbow",
    "leftWrist",
    "leftHip",
    "leftAnkle",
    "rightShoulder",
    "rightElbow",
    "rightWrist",
    "rightHip",
    "rightAnkle",
  ];
  ctx.fillStyle = "#080908";
  ctx.lineWidth = 2;
  for (const key of keys) {
    const pt = frame[key] as PosePoint | undefined;
    if (!pt || pt.confidence < 0.45) continue;
    const p = project(pt);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}
