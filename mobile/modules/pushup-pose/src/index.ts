import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType } from "react";
import type { StyleProp, ViewStyle } from "react-native";

export type CameraPosition = "front" | "back";
export type CameraPermissionState = "granted" | "undetermined" | "denied" | "unavailable";

export type PoseUpdateEventPayload = {
  phase: "seeking" | "top" | "descending" | "bottom";
  tracking: boolean;
  activeSide?: "left" | "right" | "both";
  elbowAngleDeg?: number;
  bodyLineAngleDeg?: number;
  depthProgress: number;
  repCount: number;
  incompleteReps: number;
  cue:
    | "position_body"
    | "lockout_start"
    | "ready"
    | "lower_controlled"
    | "depth_confirmed"
    | "lockout_top"
    | "shallow_rep"
    | "plank_alignment"
    | "rep_complete";
};

export type RepCountedEventPayload = {
  repNumber: number;
  minAngleDeg: number;
  lockoutAngleDeg: number;
  durationMs: number;
};

export type DepthReachedEventPayload = {
  angleDeg: number;
};

export type FormFeedbackEventPayload = {
  type: "shallow_rep";
  minAngleDeg: number;
  targetDepthDeg: number;
};

export type CameraStatusEventPayload = {
  status: "running" | "paused" | "denied" | "unavailable";
  message?: string;
};

export type PushupPoseViewProps = {
  isActive: boolean;
  cameraPosition?: CameraPosition;
  audioEnabled?: boolean;
  hapticsEnabled?: boolean;
  depthAngleDeg?: number;
  lockoutAngleDeg?: number;
  descentStartAngleDeg?: number;
  resetToken?: number;
  style?: StyleProp<ViewStyle>;
  onPoseUpdate?: (event: { nativeEvent: PoseUpdateEventPayload }) => void;
  onRepCounted?: (event: { nativeEvent: RepCountedEventPayload }) => void;
  onDepthReached?: (event: { nativeEvent: DepthReachedEventPayload }) => void;
  onFormFeedback?: (event: { nativeEvent: FormFeedbackEventPayload }) => void;
  onCameraStatus?: (event: { nativeEvent: CameraStatusEventPayload }) => void;
};

type NativePushupPoseModule = {
  isNativePoseAvailable(): boolean;
  getCameraPermissionStatus(): Promise<CameraPermissionState>;
  requestCameraPermission(): Promise<CameraPermissionState>;
  playFeedbackCue(
    kind: "depth" | "rep" | "shallow" | "milestone",
    audioEnabled: boolean,
    hapticsEnabled: boolean,
  ): void;
  stopFeedbackAudio?(): void;
};

const NativeModule = requireOptionalNativeModule<NativePushupPoseModule>("PushupPose");

let CachedNativeView: ComponentType<PushupPoseViewProps> | null | undefined;

export function getNativePushupPoseView(): ComponentType<PushupPoseViewProps> | null {
  if (!NativeModule) return null;
  if (CachedNativeView === undefined) {
    try {
      CachedNativeView = requireNativeView<PushupPoseViewProps>("PushupPose");
    } catch {
      CachedNativeView = null;
    }
  }
  return CachedNativeView;
}

export function isNativePoseModuleLinked(): boolean {
  return NativeModule != null;
}

export function isNativePoseAvailable(): boolean {
  if (!NativeModule) return false;
  try {
    return NativeModule.isNativePoseAvailable();
  } catch {
    return false;
  }
}

export async function getCameraPermissionStatus(): Promise<CameraPermissionState> {
  if (!NativeModule) return "unavailable";
  try {
    return await NativeModule.getCameraPermissionStatus();
  } catch {
    return "unavailable";
  }
}

export async function requestCameraPermission(): Promise<CameraPermissionState> {
  if (!NativeModule) return "unavailable";
  try {
    return await NativeModule.requestCameraPermission();
  } catch {
    return "unavailable";
  }
}

export function playNativeFeedbackCue(
  kind: "depth" | "rep" | "shallow" | "milestone",
  audioEnabled: boolean,
  hapticsEnabled: boolean,
): boolean {
  if (!NativeModule) return false;
  try {
    NativeModule.playFeedbackCue(kind, audioEnabled, hapticsEnabled);
    return true;
  } catch {
    return false;
  }
}

export function stopNativeFeedbackAudio(): void {
  try {
    NativeModule?.stopFeedbackAudio?.();
  } catch {
    // Ignore teardown errors on unlinked environments.
  }
}
