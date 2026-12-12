import * as Haptics from "expo-haptics";
import { router, Stack } from "expo-router";
import { useMemo, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import {
  MilestoneCard,
  type MilestoneCardHandle,
} from "../components/MilestoneCard";
import { Button, Card, Eyebrow, Stepper, styles as ui } from "../components/ui";
import { dayKey, fromDayKey } from "../program/dates";
import {
  STREAK_PRESETS,
  buildMobileMilestoneShareText,
  createStreakChallengeConfig,
  dailyPushupTotalsWithSessions,
  evaluateStreakChallenge,
  type StreakMilestone,
} from "../program/streakChallenge";
import type { StreakChallengePresetId } from "../program/types";
import { useAppData } from "../store/AppDataProvider";
import { colors, fonts, radius } from "../theme";

export default function StreakChallengeScreen() {
  const { data, setStreakChallenge } = useAppData();
  const [preset, setPreset] = useState<StreakChallengePresetId>("steady_builder");
  const [startTarget, setStartTarget] = useState(10);
  const [endTarget, setEndTarget] = useState(40);
  const [includeRecovery, setIncludeRecovery] = useState(true);
  const [syncTarget, setSyncTarget] = useState(true);
  const [selectedDayIndex, setSelectedDayIndex] = useState<number | null>(null);
  const [selectedMilestone, setSelectedMilestone] =
    useState<StreakMilestone | null>(null);
  const [sharing, setSharing] = useState(false);

  const cardRef = useRef<MilestoneCardHandle | null>(null);

  const today = dayKey(new Date());
  const dateLabel = useMemo(
    () =>
      fromDayKey(today).toLocaleDateString("nb-NO", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    [today],
  );

  const snapshot = useMemo(() => {
    if (!data?.streakChallenge) return null;
    const totals = dailyPushupTotalsWithSessions(data);
    return evaluateStreakChallenge(data.streakChallenge, totals, today);
  }, [data, today]);

  if (!data) return null;

  function pickPreset(id: StreakChallengePresetId) {
    void Haptics.selectionAsync().catch(() => undefined);
    setPreset(id);
    const p = STREAK_PRESETS.find((x) => x.id === id);
    if (p) {
      setStartTarget(p.startTarget);
      setEndTarget(p.endTarget);
      setIncludeRecovery(p.includeRecoveryDays);
    }
  }

  function startNewChallenge() {
    const cfg = createStreakChallengeConfig(preset, today, {
      startTarget,
      endTarget: Math.max(startTarget, endTarget),
      includeRecoveryDays: includeRecovery,
      syncDailyTarget: syncTarget,
    });
    setSelectedMilestone(null);
    setSelectedDayIndex(null);
    setStreakChallenge(cfg);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
      () => undefined,
    );
  }

  function confirmEnd() {
    Alert.alert(
      "Avslutt 30-dagers utfordring?",
      "Utfordringen fjernes, men alle loggede pushups og økter beholdes.",
      [
        { text: "Avbryt", style: "cancel" },
        {
          text: "Avslutt",
          style: "destructive",
          onPress: () => {
            setSelectedMilestone(null);
            setSelectedDayIndex(null);
            setStreakChallenge(null);
          },
        },
      ],
    );
  }

  async function onShareImage() {
    if (!cardRef.current || sharing) return;
    setSharing(true);
    try {
      await cardRef.current.shareImage();
    } finally {
      setSharing(false);
    }
  }

  async function onShareText() {
    if (!snapshot) return;
    const activeMilestone =
      selectedMilestone ?? snapshot.latestUnlockedMilestone;
    await Share.share({
      message: buildMobileMilestoneShareText(snapshot, activeMilestone),
    }).catch(() => undefined);
  }

  if (!snapshot) {
    return (
      <ScrollView
        style={s.screen}
        contentContainerStyle={s.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        <Stack.Screen options={{ title: "30-dagers streak" }} />

        <View style={{ gap: 6 }}>
          <Eyebrow>30-dagers utfordring</Eyebrow>
          <Text style={s.heading}>Bygg en rolig, stigende vane</Text>
          <Text style={ui.body}>
            Velg en 30-dagers kurve med gradvis økende dagsmål. Du låser opp delbare milepælskort underveis.
          </Text>
        </View>

        <Card>
          <Eyebrow>Velg kurve</Eyebrow>
          {STREAK_PRESETS.map((p) => {
            const active = preset === p.id;
            return (
              <Pressable
                key={p.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                onPress={() => pickPreset(p.id)}
                style={[s.presetRow, active && s.presetRowActive]}
              >
                <View style={s.presetHead}>
                  <Text style={[s.presetTitle, active && { color: colors.accent }]}>
                    {p.title}
                  </Text>
                  <Text style={s.presetRange}>
                    {p.startTarget} → {p.endTarget}/dag
                  </Text>
                </View>
                <Text style={s.presetDesc}>{p.description}</Text>
              </Pressable>
            );
          })}
        </Card>

        <Card>
          <Eyebrow>Tilpass dagsmål</Eyebrow>
          <View style={s.row}>
            <Text style={ui.strong}>Dag 1</Text>
            <Stepper
              value={startTarget}
              min={5}
              max={150}
              label="startmål dag 1"
              onChange={(v) => {
                setStartTarget(v);
                if (endTarget < v) setEndTarget(v);
              }}
            />
          </View>
          <View style={s.row}>
            <Text style={ui.strong}>Dag 30</Text>
            <Stepper
              value={endTarget}
              min={startTarget}
              max={200}
              label="toppmål dag 30"
              onChange={setEndTarget}
            />
          </View>
          <View style={s.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={ui.strong}>Lettere restitusjonsdager</Text>
              <Text style={s.small}>Halvert mål på dag 7, 14, 21 og 28</Text>
            </View>
            <Switch
              value={includeRecovery}
              onValueChange={setIncludeRecovery}
              trackColor={{ false: colors.line, true: colors.accent }}
            />
          </View>
          <View style={s.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={ui.strong}>Bruk som dagens pushup-mål</Text>
              <Text style={s.small}>Oppdaterer målet på I dag automatisk hver dag</Text>
            </View>
            <Switch
              value={syncTarget}
              onValueChange={setSyncTarget}
              trackColor={{ false: colors.line, true: colors.accent }}
            />
          </View>
          <Button label="Start 30-dagers utfordring" onPress={startNewChallenge} />
        </Card>
      </ScrollView>
    );
  }

  const activeMilestone =
    selectedMilestone ?? snapshot.latestUnlockedMilestone;
  const cardDateLabel = activeMilestone?.unlockedDate
    ? fromDayKey(activeMilestone.unlockedDate).toLocaleDateString("nb-NO", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : dateLabel;
  const inspectedDay =
    selectedDayIndex != null
      ? snapshot.days[selectedDayIndex]
      : snapshot.days[snapshot.currentDayNumber - 1];
  const maxDayTarget = Math.max(
    1,
    ...snapshot.days.map((d) => d.target),
  );

  return (
    <ScrollView
      style={s.screen}
      contentContainerStyle={s.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen options={{ title: "30-dagers streak" }} />

      <Card>
        <View style={s.row}>
          <Eyebrow>
            {snapshot.isFinished
              ? "30-dagers utfordring fullført"
              : `Dag ${snapshot.currentDayNumber} av ${snapshot.config.durationDays}`}
          </Eyebrow>
          <Text style={s.curveBadge}>
            {snapshot.config.startTarget} → {snapshot.config.endTarget}/dag
          </Text>
        </View>
        <View style={s.kpiRow}>
          <Kpi
            label={snapshot.isFinished ? "Lengste" : "Streak"}
            value={`${snapshot.isFinished ? snapshot.longestStreak : snapshot.currentStreak}d`}
          />
          <Kpi label="Dager nådd" value={`${snapshot.daysHit}/30`} />
          <Kpi label="Totalt" value={String(snapshot.totalReps)} />
        </View>
        {!snapshot.isFinished ? (
          <View style={s.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={ui.strong}>Styr dagsmålet på I dag</Text>
              <Text style={s.small}>
                Dagens mål er {snapshot.todayTarget} pushups
                {snapshot.days[snapshot.currentDayNumber - 1]?.isRecovery
                  ? " (restitusjonsdag)"
                  : ""}
              </Text>
            </View>
            <Switch
              value={snapshot.config.syncDailyTarget}
              onValueChange={(next) =>
                setStreakChallenge({
                  ...snapshot.config,
                  syncDailyTarget: next,
                })
              }
              trackColor={{ false: colors.line, true: colors.accent }}
            />
          </View>
        ) : (
          <Text style={s.small}>
            30-dagersrunden er ferdig ({fromDayKey(snapshot.config.startDay).toLocaleDateString("nb-NO", { day: "numeric", month: "short" })} –{" "}
            {fromDayKey(snapshot.endDay).toLocaleDateString("nb-NO", { day: "numeric", month: "short" })}). Del milepælskortet under eller start en ny runde.
          </Text>
        )}
      </Card>

      {/* 30-day calendar & progressive bar sparkline */}
      <Card>
        <Eyebrow>30-dagers kurve</Eyebrow>
        <View style={s.sparkRow} accessible accessibilityLabel="30-dagers progresjonskurve">
          {snapshot.days.map((day) => {
            const hPct = Math.max(18, Math.round((day.target / maxDayTarget) * 100));
            const barColor =
              day.state === "hit"
                ? colors.accent
                : day.state === "today"
                  ? colors.hero
                  : colors.line;
            return (
              <View key={day.dayNumber} style={s.sparkCol}>
                <View
                  style={[
                    s.sparkBar,
                    { height: `${hPct}%`, backgroundColor: barColor },
                  ]}
                />
              </View>
            );
          })}
        </View>

        <View style={s.grid}>
          {snapshot.days.map((day, idx) => {
            const selected = inspectedDay?.dayNumber === day.dayNumber;
            return (
              <Pressable
                key={day.dayNumber}
                accessibilityRole="button"
                accessibilityLabel={`Dag ${day.dayNumber}, mål ${day.target}, gjort ${day.done}`}
                onPress={() => setSelectedDayIndex(idx)}
                style={[
                  s.cell,
                  day.state === "hit" && s.cellHit,
                  day.state === "today" && s.cellToday,
                  day.state === "partial" && s.cellPartial,
                  selected && s.cellSelected,
                ]}
              >
                <Text
                  style={[
                    s.cellNum,
                    day.state === "hit" && { color: colors.onAccent },
                  ]}
                >
                  {day.dayNumber}
                </Text>
                <Text
                  style={[
                    s.cellTarget,
                    day.state === "hit" && { color: colors.heroEyebrow },
                  ]}
                >
                  {day.target}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {inspectedDay ? (
          <View style={s.dayDetail}>
            <Text style={ui.strong}>
              Dag {inspectedDay.dayNumber} ·{" "}
              {fromDayKey(inspectedDay.date).toLocaleDateString("nb-NO", {
                day: "numeric",
                month: "short",
              })}
              {inspectedDay.isRecovery ? " · Restitusjon" : ""}
            </Text>
            <Text style={s.small}>
              {inspectedDay.done} / {inspectedDay.target} pushups
              {inspectedDay.state === "hit" ? " · Mål nådd" : ""}
            </Text>
          </View>
        ) : null}
      </Card>

      {/* Milestones & shareable card */}
      <Card>
        <Eyebrow>Delbart milepælskort</Eyebrow>
        <View style={s.milestoneRow}>
          {snapshot.milestones.map((m) => {
            const isSelected = activeMilestone?.id === m.id;
            return (
              <Pressable
                key={m.id}
                disabled={!m.unlocked}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setSelectedMilestone(m);
                }}
                style={[
                  s.milestoneChip,
                  m.unlocked && s.milestoneUnlocked,
                  isSelected && s.milestoneSelected,
                  !m.unlocked && { opacity: 0.42 },
                ]}
              >
                <Text
                  style={[
                    s.milestoneChipText,
                    isSelected && { color: colors.onAccent },
                  ]}
                >
                  {m.unlocked ? "✓ " : ""}
                  {m.title}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <MilestoneCard
          ref={cardRef}
          snapshot={snapshot}
          milestone={activeMilestone}
          dateLabel={cardDateLabel}
        />

        <View style={{ gap: 8 }}>
          <Button
            label={sharing ? "Klargjør bilde …" : "Del milepælskort (PNG)"}
            onPress={() => void onShareImage()}
            disabled={sharing}
          />
          <Button
            label="Del som tekst"
            variant="secondary"
            onPress={() => void onShareText()}
          />
        </View>
      </Card>

      <Button label="Avslutt 30-dagers utfordring" variant="danger" onPress={confirmEnd} />
      <Button label="Lukk" variant="ghost" onPress={() => router.back()} />
    </ScrollView>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={s.kpiValue}>{value}</Text>
      <Text style={s.kpiLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 16, paddingBottom: 48 },
  heading: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: 28,
    lineHeight: 32,
    letterSpacing: -0.6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingTop: 4,
  },
  small: { color: colors.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  curveBadge: {
    color: colors.accent,
    fontFamily: fonts.mono,
    fontSize: 12,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.control,
    overflow: "hidden",
  },
  presetRow: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.control,
    padding: 12,
    gap: 4,
    backgroundColor: colors.surfaceSubtle,
  },
  presetRowActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  presetHead: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  presetTitle: { color: colors.text, fontFamily: fonts.bold, fontSize: 15 },
  presetRange: { color: colors.muted, fontFamily: fonts.mono, fontSize: 12 },
  presetDesc: { color: colors.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  kpiRow: { flexDirection: "row", gap: 12, paddingVertical: 4 },
  kpiValue: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: 26,
    fontVariant: ["tabular-nums"],
  },
  kpiLabel: { color: colors.muted, fontFamily: fonts.mono, fontSize: 11, textTransform: "uppercase" },
  sparkRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 3,
    height: 44,
    paddingVertical: 4,
  },
  sparkCol: { flex: 1, height: "100%", justifyContent: "flex-end" },
  sparkBar: { width: "100%", borderRadius: 2 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  cell: {
    width: "14.5%",
    minWidth: 42,
    aspectRatio: 1,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
  },
  cellHit: { backgroundColor: colors.accent, borderColor: colors.accent },
  cellToday: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  cellPartial: { backgroundColor: "#E5EAF4" },
  cellSelected: { borderWidth: 2, borderColor: colors.text },
  cellNum: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  cellTarget: {
    color: colors.muted,
    fontFamily: fonts.mono,
    fontSize: 10,
    fontVariant: ["tabular-nums"],
  },
  dayDetail: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 10,
    gap: 2,
  },
  milestoneRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  milestoneChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceSubtle,
  },
  milestoneUnlocked: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  milestoneSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  milestoneChipText: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: 12,
  },
});
