import * as Haptics from "expo-haptics";
import { useKeepAwake } from "expo-keep-awake";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  getCameraPermissionStatus,
  getNativePushupPoseView,
  isNativePoseAvailable,
  playNativeFeedbackCue,
  stopNativeFeedbackAudio,
  type CameraPosition,
  type CameraStatusEventPayload,
  type FormFeedbackEventPayload,
  type PoseUpdateEventPayload,
} from "../../modules/pushup-pose/src";
import { Button, Card, Eyebrow } from "../components/ui";
import { deliverSessionCameraReps } from "../pose/cameraBridge";
import {
  DEFAULT_REP_VALIDATOR_CONFIG,
  FORM_CUE_NB,
  PushupRepValidator,
  STRICT_REP_VALIDATOR_CONFIG,
  type FormCue,
  type RepPhase,
} from "../pose/repValidator";
import { PUSHUP_GOAL_ID } from "../program/types";
import { useAppData } from "../store/AppDataProvider";
import { colors, fonts, radius } from "../theme";

type Strictness = "standard" | "strict";

function buildSimulatedFrame(angleDeg: number, timestampMs: number) {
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

export default function CameraCounterScreen() {
  useKeepAwake();
  const params = useLocalSearchParams<{ mode?: string; target?: string }>();
  const isSessionMode = params.mode === "session";
  const parsedTarget = params.target ? Number.parseInt(params.target, 10) : NaN;
  const targetReps =
    Number.isFinite(parsedTarget) && parsedTarget > 0 ? parsedTarget : null;

  const { addEntry } = useAppData();
  const NativePoseView = useMemo(() => getNativePushupPoseView(), []);
  const nativeSupported = NativePoseView != null && isNativePoseAvailable();

  const [screenFocused, setScreenFocused] = useState(true);
  const [cameraPosition, setCameraPosition] = useState<CameraPosition>("front");
  const [strictness, setStrictness] = useState<Strictness>("standard");
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const [paused, setPaused] = useState(false);
  const [resetToken, setResetToken] = useState(0);

  // Real camera-counted workout state (isolated from calibration previews).
  const [repCount, setRepCount] = useState(0);
  const [incompleteReps, setIncompleteReps] = useState(0);
  const [phase, setPhase] = useState<RepPhase>("seeking");
  const [tracking, setTracking] = useState(false);
  const [elbowAngle, setElbowAngle] = useState<number | null>(null);
  const [depthProgress, setDepthProgress] = useState(0);
  const [cue, setCue] = useState<FormCue>("position_body");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [cameraStatus, setCameraStatus] = useState<CameraStatusEventPayload["status"]>(
    nativeSupported ? "running" : "unavailable",
  );
  const [bannerNote, setBannerNote] = useState<string | null>(null);

  // Isolated calibration preview state so synthetic test reps can never be saved.
  const [demoPreview, setDemoPreview] = useState<{
    phase: RepPhase;
    elbowAngle: number | null;
    depthProgress: number;
    cue: FormCue;
    status: string;
  } | null>(null);

  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const simTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const simValidatorRef = useRef(new PushupRepValidator());
  const simClockRef = useRef(0);

  const activeConfig =
    strictness === "strict" ? STRICT_REP_VALIDATOR_CONFIG : DEFAULT_REP_VALIDATOR_CONFIG;

  useFocusEffect(
    useCallback(() => {
      setScreenFocused(true);
      return () => {
        setScreenFocused(false);
        stopNativeFeedbackAudio();
      };
    }, []),
  );

  useEffect(() => {
    simValidatorRef.current.setConfig(activeConfig);
  }, [activeConfig]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active" && nativeSupported) {
        void getCameraPermissionStatus().then((perm) => {
          if (perm === "granted") {
            setCameraStatus("running");
            setStatusMessage(null);
          }
        });
      }
    });
    return () => sub.remove();
  }, [nativeSupported]);

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      if (simTimerRef.current) clearInterval(simTimerRef.current);
      stopNativeFeedbackAudio();
    };
  }, []);

  const flashBanner = useCallback((text: string) => {
    setBannerNote(text);
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => setBannerNote(null), 2200);
  }, []);

  const triggerJsFeedback = useCallback(
    (kind: "depth" | "rep" | "shallow" | "milestone") => {
      const handledNatively = playNativeFeedbackCue(kind, audioEnabled, hapticsEnabled);
      if (!handledNatively && hapticsEnabled) {
        if (kind === "milestone") {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        } else if (kind === "rep") {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
        } else {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        }
      }
    },
    [audioEnabled, hapticsEnabled],
  );

  const handlePoseUpdate = useCallback((event: { nativeEvent: PoseUpdateEventPayload }) => {
    const p = event.nativeEvent;
    setDemoPreview(null);
    setPhase(p.phase);
    setTracking(p.tracking);
    setElbowAngle(typeof p.elbowAngleDeg === "number" ? p.elbowAngleDeg : null);
    setDepthProgress(p.depthProgress);
    setRepCount(p.repCount);
    setIncompleteReps(p.incompleteReps);
    setCue(p.cue);
  }, []);

  const handleRepCounted = useCallback(
    (event: { nativeEvent: { repNumber: number; minAngleDeg: number } }) => {
      const n = event.nativeEvent.repNumber;
      setRepCount(n);
      if (targetReps != null && n === targetReps) {
        triggerJsFeedback("milestone");
        flashBanner(`Målet på ${targetReps} nådd`);
      } else {
        flashBanner(`Rep ${n} godkjent · ${event.nativeEvent.minAngleDeg}° dybde`);
      }
    },
    [flashBanner, targetReps, triggerJsFeedback],
  );

  const handleFormFeedback = useCallback(
    (event: { nativeEvent: FormFeedbackEventPayload }) => {
      if (event.nativeEvent.type === "shallow_rep") {
        flashBanner(`Litt dypere (${event.nativeEvent.minAngleDeg}° · mål ≤ ${event.nativeEvent.targetDepthDeg}°)`);
      }
    },
    [flashBanner],
  );

  const handleCameraStatus = useCallback((event: { nativeEvent: CameraStatusEventPayload }) => {
    setCameraStatus(event.nativeEvent.status);
    setStatusMessage(event.nativeEvent.message ?? null);
  }, []);

  function resetAll() {
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    simValidatorRef.current.reset();
    setDemoPreview(null);
    setRepCount(0);
    setIncompleteReps(0);
    setPhase("seeking");
    setDepthProgress(0);
    setElbowAngle(null);
    setCue("position_body");
    setBannerNote(null);
    setResetToken((t) => t + 1);
  }

  /**
   * Isolated calibration preview for Simulator / Expo Go so depth + lockout feedback
   * can be verified without ever polluting real workout history.
   */
  function runCalibrationPreview(shallow: boolean) {
    if (simTimerRef.current) clearInterval(simTimerRef.current);
    const v = new PushupRepValidator(activeConfig);
    simValidatorRef.current = v;
    const angles = shallow
      ? [170, 170, 170, 170, 145, 125, 114, 112, 118, 142, 165, 170, 170]
      : [170, 170, 170, 170, 145, 118, 92, 76, 74, 74, 78, 108, 138, 164, 172, 172];
    let idx = 0;
    simTimerRef.current = setInterval(() => {
      if (idx >= angles.length) {
        if (simTimerRef.current) clearInterval(simTimerRef.current);
        simTimerRef.current = null;
        return;
      }
      simClockRef.current += 55;
      const update = v.update(buildSimulatedFrame(angles[idx]!, simClockRef.current));
      idx += 1;
      let status = FORM_CUE_NB[update.cue];
      if (update.event?.type === "depth_reached") {
        triggerJsFeedback("depth");
      } else if (update.event?.type === "rep_counted") {
        triggerJsFeedback("rep");
        status = `Forhåndsvisning: ren rep godkjent (${update.event.minAngleDeg}° dybde)`;
        flashBanner(status);
      } else if (update.event?.type === "shallow_rep") {
        triggerJsFeedback("shallow");
        status = `Forhåndsvisning: for grunn (${update.event.minAngleDeg}° · mål ≤ ${update.event.targetDepthDeg}°)`;
        flashBanner(status);
      }
      setDemoPreview({
        phase: update.phase,
        elbowAngle: update.elbowAngleDeg,
        depthProgress: update.depthProgress,
        cue: update.cue,
        status,
      });
    }, 55);
  }

  function saveReps() {
    if (repCount <= 0) return;
    if (isSessionMode) {
      const delivered = deliverSessionCameraReps(repCount);
      if (!delivered) {
        Alert.alert(
          "Økten ble lukket",
          `Vil du lagre de ${repCount} pushupsene som daglige pushups i stedet?`,
          [
            { text: "Avbryt", style: "cancel" },
            {
              text: "Lagre i dag",
              onPress: () => {
                addEntry(PUSHUP_GOAL_ID, repCount);
                if (hapticsEnabled) {
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
                }
                router.back();
              },
            },
          ],
        );
        return;
      }
    } else {
      addEntry(PUSHUP_GOAL_ID, repCount);
    }
    if (hapticsEnabled) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    }
    router.back();
  }

  const mountNativeCamera = NativePoseView != null && nativeSupported;
  const showFallbackOverlay =
    !mountNativeCamera ||
    cameraStatus === "denied" ||
    cameraStatus === "unavailable";
  const showNativeCamera = mountNativeCamera && !showFallbackOverlay;

  const displayedPhase = demoPreview?.phase ?? phase;
  const displayedAngle = demoPreview?.elbowAngle ?? elbowAngle;
  const displayedDepth = demoPreview?.depthProgress ?? depthProgress;
  const displayedCue = demoPreview?.cue ?? cue;

  const depthColor =
    displayedPhase === "bottom"
      ? colors.good
      : displayedPhase === "descending"
        ? colors.accent
        : colors.heroEyebrow;

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} contentInsetAdjustmentBehavior="automatic">
      <Stack.Screen options={{ title: "Kameratelling" }} />

      <View style={s.stage}>
        {mountNativeCamera && NativePoseView ? (
          <NativePoseView
            style={StyleSheet.absoluteFill}
            isActive={!paused && screenFocused}
            cameraPosition={cameraPosition}
            audioEnabled={audioEnabled}
            hapticsEnabled={hapticsEnabled}
            depthAngleDeg={activeConfig.depthAngleDeg}
            lockoutAngleDeg={activeConfig.lockoutAngleDeg}
            descentStartAngleDeg={activeConfig.descentStartAngleDeg}
            resetToken={resetToken}
            onPoseUpdate={handlePoseUpdate}
            onRepCounted={handleRepCounted}
            onFormFeedback={handleFormFeedback}
            onCameraStatus={handleCameraStatus}
          />
        ) : null}
        {showFallbackOverlay ? (
          <View style={s.fallbackStage}>
            <Eyebrow style={{ color: colors.heroEyebrow }}>Apple Vision · På enheten</Eyebrow>
            <Text style={s.fallbackTitle}>
              {cameraStatus === "denied" ? "Kameratilgang mangler" : "Kamera klar for iPhone-bygg"}
            </Text>
            <Text style={s.fallbackBody}>
              {statusMessage ??
                "Automatisk pose-deteksjon bruker AVFoundation og Apple Vision lokalt på iPhone i et dev- eller TestFlight-bygg. Forhåndsvisning under lagres ikke i treningsloggen."}
            </Text>
            <View style={s.simRow}>
              {cameraStatus === "denied" ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void Linking.openSettings().catch(() => undefined)}
                  style={({ pressed }) => [s.simBtn, pressed && { opacity: 0.85 }]}
                >
                  <Text style={s.simBtnText}>Åpne Innstillinger</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => runCalibrationPreview(false)}
                style={({ pressed }) => [s.simBtn, pressed && { opacity: 0.85 }]}
              >
                <Text style={s.simBtnText}>Forhåndsvis ren rep</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => runCalibrationPreview(true)}
                style={({ pressed }) => [s.simBtnSecondary, pressed && { opacity: 0.85 }]}
              >
                <Text style={s.simBtnSecondaryText}>Forhåndsvis grunn</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Calm minimal HUD overlay */}
        <View pointerEvents="none" style={s.hudTop}>
          <View style={s.statusPill}>
            <View
              style={[
                s.statusDot,
                { backgroundColor: tracking ? colors.good : colors.heroMuted },
              ]}
            />
            <Text style={s.statusText}>
              {demoPreview
                ? "Forhåndsvisning"
                : paused
                  ? "Pauset"
                  : tracking
                    ? "Sporer kropp"
                    : "Søker posisjon"}
            </Text>
            {displayedAngle != null ? <Text style={s.angleText}>{displayedAngle}°</Text> : null}
          </View>
          {targetReps != null ? (
            <View style={s.statusPill}>
              <Text style={s.statusText}>Mål {targetReps}</Text>
            </View>
          ) : null}
        </View>

        {/* Vertical depth-to-lockout bar on right edge */}
        <View pointerEvents="none" style={s.depthRailWrap}>
          <Text style={s.depthLabel}>LÅS</Text>
          <View style={s.depthRail}>
            <View
              style={[
                s.depthFill,
                {
                  height: `${Math.round(displayedDepth * 100)}%`,
                  backgroundColor: depthColor,
                },
              ]}
            />
          </View>
          <Text style={s.depthLabel}>DYBDE</Text>
        </View>

        <View pointerEvents="none" style={s.hudBottom}>
          <Text style={s.repCount} accessibilityLabel={`${repCount} godkjente repetisjoner`}>
            {repCount}
          </Text>
          <Text style={s.cueText} accessibilityLiveRegion="polite">
            {bannerNote ?? demoPreview?.status ?? FORM_CUE_NB[displayedCue]}
          </Text>
          {incompleteReps > 0 ? (
            <Text style={s.incompleteText}>
              {incompleteReps} {incompleteReps === 1 ? "for grunn rep" : "for grunne reps"} ikke talt
            </Text>
          ) : null}
        </View>
      </View>

      {/* Calm control strip */}
      <View style={s.toggleGrid}>
        {showNativeCamera ? (
          <ToggleChip
            label={cameraPosition === "front" ? "Frontkamera" : "Bakkamera"}
            active
            hapticsEnabled={hapticsEnabled}
            onPress={() => setCameraPosition((p) => (p === "front" ? "back" : "front"))}
          />
        ) : null}
        <ToggleChip
          label={strictness === "strict" ? "Streng (≤85°)" : "Standard (≤92°)"}
          active={strictness === "strict"}
          hapticsEnabled={hapticsEnabled}
          onPress={() => setStrictness((m) => (m === "standard" ? "strict" : "standard"))}
        />
        <ToggleChip
          label={audioEnabled ? "Lyd på" : "Lyd av"}
          active={audioEnabled}
          hapticsEnabled={hapticsEnabled}
          onPress={() => setAudioEnabled((v) => !v)}
        />
        <ToggleChip
          label={hapticsEnabled ? "Haptikk på" : "Haptikk av"}
          active={hapticsEnabled}
          hapticsEnabled={hapticsEnabled}
          onPress={() => setHapticsEnabled((v) => !v)}
        />
        {showNativeCamera ? (
          <ToggleChip
            label={paused ? "Fortsett" : "Pause"}
            active={paused}
            hapticsEnabled={hapticsEnabled}
            onPress={() => setPaused((v) => !v)}
          />
        ) : null}
        <ToggleChip
          label="Nullstill"
          active={false}
          hapticsEnabled={hapticsEnabled}
          onPress={resetAll}
        />
      </View>

      <Card>
        <Eyebrow>Slik teller kameraet rent</Eyebrow>
        <Text style={s.guideBody}>
          Sett telefonen på gulvet i skrå eller sideprofil. Hver rep krever full dybde (albue ≤{" "}
          {activeConfig.depthAngleDeg}°) og helt utstrakte armer på toppen (≥ {activeConfig.lockoutAngleDeg}°).
          Et mykt klikk bekrefter bunnposisjon; et lyst signal bekrefter godkjent rep. Alt skjer lokalt – ingen video forlater telefonen.
        </Text>
        <Button
          label={
            repCount > 0
              ? isSessionMode
                ? `Bruk ${repCount} reps i settet`
                : `Lagre ${repCount} pushups`
              : "Ingen reps talt ennå"
          }
          onPress={saveReps}
          disabled={repCount <= 0}
        />
        <Button label="Lukk" variant="ghost" onPress={() => router.back()} />
      </Card>
    </ScrollView>
  );
}

function ToggleChip({
  label,
  active,
  hapticsEnabled,
  onPress,
}: {
  label: string;
  active: boolean;
  hapticsEnabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={() => {
        if (hapticsEnabled) {
          void Haptics.selectionAsync().catch(() => undefined);
        }
        onPress();
      }}
      style={({ pressed }) => [
        s.chip,
        active && s.chipActive,
        pressed && { opacity: 0.85 },
      ]}
    >
      <Text style={[s.chipText, active && s.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 16, paddingBottom: 48 },
  stage: {
    height: 430,
    borderRadius: radius.container,
    overflow: "hidden",
    backgroundColor: "#0B1224",
    justifyContent: "space-between",
    padding: 16,
  },
  fallbackStage: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.hero,
    padding: 20,
    paddingTop: 58,
    gap: 10,
  },
  fallbackTitle: {
    color: colors.heroText,
    fontFamily: fonts.bold,
    fontSize: 22,
    lineHeight: 26,
    letterSpacing: -0.4,
  },
  fallbackBody: {
    color: colors.heroLead,
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  simRow: { flexDirection: "row", gap: 8, marginTop: 6, flexWrap: "wrap" },
  simBtn: {
    backgroundColor: colors.heroText,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.control,
  },
  simBtnText: { color: colors.hero, fontFamily: fonts.bold, fontSize: 14 },
  simBtnSecondary: {
    borderWidth: 1,
    borderColor: colors.heroLine,
    backgroundColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.control,
  },
  simBtnSecondaryText: { color: colors.heroText, fontFamily: fonts.bold, fontSize: 14 },
  hudTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(11,18,36,0.72)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { color: colors.heroText, fontFamily: fonts.mono, fontSize: 12 },
  angleText: {
    color: colors.heroEyebrow,
    fontFamily: fonts.mono,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  depthRailWrap: {
    position: "absolute",
    right: 14,
    top: 72,
    bottom: 112,
    alignItems: "center",
    gap: 6,
  },
  depthRail: {
    flex: 1,
    width: 8,
    borderRadius: 4,
    backgroundColor: "rgba(255,255,255,0.2)",
    overflow: "hidden",
    justifyContent: "flex-start",
  },
  depthFill: { width: "100%", borderRadius: 4 },
  depthLabel: {
    color: "rgba(255,255,255,0.72)",
    fontFamily: fonts.mono,
    fontSize: 9,
    letterSpacing: 0.8,
  },
  hudBottom: {
    alignItems: "center",
    backgroundColor: "rgba(11,18,36,0.68)",
    borderRadius: radius.control,
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 2,
  },
  repCount: {
    color: colors.heroText,
    fontFamily: fonts.bold,
    fontSize: 56,
    lineHeight: 60,
    letterSpacing: -2,
    fontVariant: ["tabular-nums"],
  },
  cueText: {
    color: colors.heroEyebrow,
    fontFamily: fonts.regular,
    fontSize: 14,
    textAlign: "center",
  },
  incompleteText: {
    color: colors.heroMuted,
    fontFamily: fonts.mono,
    fontSize: 11,
    marginTop: 2,
  },
  toggleGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    justifyContent: "center",
  },
  chipActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  chipText: { color: colors.textSecondary, fontFamily: fonts.bold, fontSize: 13 },
  chipTextActive: { color: colors.accent },
  guideBody: {
    color: colors.muted,
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
  },
});
