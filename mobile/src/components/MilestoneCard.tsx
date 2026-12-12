import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { forwardRef, useImperativeHandle, useRef } from "react";
import { PixelRatio, Share, StyleSheet, View } from "react-native";
import Svg, {
  Defs,
  Line,
  LinearGradient,
  Rect,
  Stop,
  Text as SvgText,
} from "react-native-svg";
import {
  buildMobileMilestoneShareText,
  type StreakChallengeSnapshot,
  type StreakMilestone,
} from "../program/streakChallenge";
import { colors, fonts, radius } from "../theme";

export type MilestoneCardHandle = {
  shareImage: () => Promise<"image" | "text">;
};

type Props = {
  snapshot: StreakChallengeSnapshot;
  milestone: StreakMilestone | null;
  dateLabel: string;
};

/**
 * Editorial 4:5 Make More Health milestone card rendered via `react-native-svg`
 * so it stays crisp on screen AND exports cleanly to a 1080×1350 PNG for sharing.
 */
export const MilestoneCard = forwardRef<MilestoneCardHandle, Props>(
  function MilestoneCard({ snapshot, milestone, dateLabel }, ref) {
    const svgRef = useRef<Svg | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        async shareImage(): Promise<"image" | "text"> {
          const summary = buildMobileMilestoneShareText(snapshot, milestone);
          const svg = svgRef.current as
            | (Svg & {
                toDataURL?: (
                  cb: (base64: string) => void,
                  options?: { width?: number; height?: number },
                ) => void;
              })
            | null;

          if (svg?.toDataURL) {
            try {
              // react-native-svg scales points by UIScreen scale; divide by pixel ratio for an exact ~1080×1350 PNG.
              const scale = Math.max(1, PixelRatio.get());
              const exportWidth = Math.round(1080 / scale);
              const exportHeight = Math.round(1350 / scale);

              const base64 = await new Promise<string>((resolve, reject) => {
                let settled = false;
                const timer = setTimeout(() => {
                  if (!settled) {
                    settled = true;
                    reject(new Error("Timed out rendering milestone card."));
                  }
                }, 4000);
                svg.toDataURL!(
                  (data) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve(data);
                  },
                  { width: exportWidth, height: exportHeight },
                );
              });

              const slug = milestone
                ? milestone.id
                : `dag-${snapshot.currentDayNumber}`;
              const outFile = new File(
                Paths.cache,
                `make-more-health-${slug}.png`,
              );
              await outFile.write(base64, { encoding: "base64" });

              if (await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(outFile.uri, {
                  mimeType: "image/png",
                  UTI: "public.png",
                  dialogTitle: milestone?.title ?? "Del milepælskort",
                });
                return "image";
              }
            } catch {
              // Fall back cleanly to system text share if PNG capture/share is unavailable.
            }
          }

          await Share.share({ message: summary });
          return "text";
        },
      }),
      [snapshot, milestone],
    );

    const heroValue = milestone
      ? milestone.badgeValue
      : `DAG ${snapshot.currentDayNumber}`;
    const heroTitle = milestone
      ? milestone.title
      : `${snapshot.currentStreak} dager i strekk`;
    const heroSubtitle = milestone
      ? milestone.subtitle
      : `Dagens progressive mål: ${snapshot.todayTarget} pushups`;

    const gridCols = 10;
    const gridX = 28;
    const gridY = 266;
    const cellGap = 5;
    const gridW = 360 - gridX * 2;
    const cellW = (gridW - cellGap * (gridCols - 1)) / gridCols;
    const cellH = 30;

    return (
      <View style={s.frame}>
        <Svg
          ref={svgRef}
          width="100%"
          height="100%"
          viewBox="0 0 360 450"
          accessibilityLabel={`Milepælskort: ${heroTitle}, ${snapshot.daysHit} av 30 dager fullført`}
        >
          <Defs>
            <LinearGradient id="mmBg" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#003EC2" />
              <Stop offset="0.65" stopColor="#0051FF" />
              <Stop offset="1" stopColor="#002F96" />
            </LinearGradient>
          </Defs>

          <Rect x={0} y={0} width={360} height={450} rx={14} fill="url(#mmBg)" />

          {/* Subtle architectural 32px grid fading to the right */}
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => (
            <Line
              key={`v-${i}`}
              x1={i * 32}
              y1={0}
              x2={i * 32}
              y2={450}
              stroke="rgba(255,255,255,0.06)"
              strokeWidth={1}
            />
          ))}
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((i) => (
            <Line
              key={`h-${i}`}
              x1={0}
              y1={i * 32}
              x2={360}
              y2={i * 32}
              stroke="rgba(255,255,255,0.05)"
              strokeWidth={1}
            />
          ))}

          {/* Inner border */}
          <Rect
            x={14}
            y={14}
            width={332}
            height={422}
            rx={10}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={1}
          />

          {/* Top eyebrow + date */}
          <Rect x={28} y={32} width={6} height={6} fill={colors.heroEyebrow} />
          <SvgText
            x={42}
            y={38}
            fill={colors.heroEyebrow}
            fontFamily={fonts.mono}
            fontSize={9}
            letterSpacing={1.2}
          >
            MAKE MORE HEALTH · 30-DAGERS STREAK
          </SvgText>
          <SvgText
            x={332}
            y={38}
            textAnchor="end"
            fill={colors.heroMuted}
            fontFamily={fonts.mono}
            fontSize={9}
          >
            {dateLabel}
          </SvgText>

          {/* Hero milestone figure + title */}
          <SvgText
            x={28}
            y={104}
            fill={colors.heroText}
            fontFamily={fonts.bold}
            fontSize={44}
            letterSpacing={-1.2}
          >
            {heroValue}
          </SvgText>

          {/* Make More pixel stair under badge */}
          <Rect x={28} y={114} width={44} height={3} fill={colors.heroEyebrow} />
          <Rect x={76} y={114} width={3} height={3} fill={colors.heroEyebrow} opacity={1} />
          <Rect x={82} y={111} width={3} height={3} fill={colors.heroEyebrow} opacity={0.7} />
          <Rect x={88} y={108} width={3} height={3} fill={colors.heroEyebrow} opacity={0.4} />

          <SvgText
            x={28}
            y={144}
            fill={colors.heroText}
            fontFamily={fonts.bold}
            fontSize={20}
          >
            {heroTitle}
          </SvgText>
          <SvgText
            x={28}
            y={164}
            fill={colors.heroLead}
            fontFamily={fonts.regular}
            fontSize={11}
          >
            {heroSubtitle}
          </SvgText>

          {/* 3-stat instrument panel */}
          <Rect
            x={28}
            y={184}
            width={304}
            height={56}
            rx={8}
            fill="rgba(255,255,255,0.1)"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={1}
          />
          <Line x1={129} y1={194} x2={129} y2={230} stroke="rgba(255,255,255,0.2)" strokeWidth={1} />
          <Line x1={231} y1={194} x2={231} y2={230} stroke="rgba(255,255,255,0.2)" strokeWidth={1} />

          <SvgText x={40} y={213} fill={colors.heroText} fontFamily={fonts.mono} fontSize={18}>
            {`${snapshot.currentStreak}d`}
          </SvgText>
          <SvgText x={40} y={228} fill={colors.heroEyebrow} fontFamily={fonts.mono} fontSize={8}>
            STREAK
          </SvgText>

          <SvgText x={141} y={213} fill={colors.heroText} fontFamily={fonts.mono} fontSize={18}>
            {String(snapshot.totalReps)}
          </SvgText>
          <SvgText x={141} y={228} fill={colors.heroEyebrow} fontFamily={fonts.mono} fontSize={8}>
            PUSHUPS
          </SvgText>

          <SvgText x={243} y={213} fill={colors.heroText} fontFamily={fonts.mono} fontSize={18}>
            {`${snapshot.daysHit}/30`}
          </SvgText>
          <SvgText x={243} y={228} fill={colors.heroEyebrow} fontFamily={fonts.mono} fontSize={8}>
            DAGER NÅDD
          </SvgText>

          {/* 30-day progressive grid label */}
          <SvgText
            x={28}
            y={258}
            fill={colors.heroEyebrow}
            fontFamily={fonts.mono}
            fontSize={8.5}
            letterSpacing={0.9}
          >
            {`PROGRESJON ${snapshot.config.startTarget} → ${snapshot.config.endTarget} PER DAG`}
          </SvgText>

          {/* 30-day matrix */}
          {snapshot.days.map((day, idx) => {
            const row = Math.floor(idx / gridCols);
            const col = idx % gridCols;
            const x = gridX + col * (cellW + cellGap);
            const y = gridY + row * (cellH + cellGap);
            const fill =
              day.state === "hit"
                ? colors.heroText
                : day.state === "today"
                  ? "rgba(255,255,255,0.28)"
                  : day.state === "partial"
                    ? "rgba(255,255,255,0.18)"
                    : "rgba(255,255,255,0.08)";
            const textColor =
              day.state === "hit" ? colors.hero : colors.heroText;
            const subColor =
              day.state === "hit" ? colors.accent : colors.heroMuted;
            return (
              <ReactFragmentLike key={day.dayNumber}>
                <Rect
                  x={x}
                  y={y}
                  width={cellW}
                  height={cellH}
                  rx={5}
                  fill={fill}
                  stroke={
                    day.state === "today"
                      ? colors.heroText
                      : "rgba(255,255,255,0.15)"
                  }
                  strokeWidth={day.state === "today" ? 1.5 : 0.75}
                />
                <SvgText
                  x={x + cellW / 2}
                  y={y + 13}
                  textAnchor="middle"
                  fill={textColor}
                  fontFamily={fonts.bold}
                  fontSize={8.5}
                >
                  {String(day.dayNumber)}
                </SvgText>
                <SvgText
                  x={x + cellW / 2}
                  y={y + 24}
                  textAnchor="middle"
                  fill={subColor}
                  fontFamily={fonts.mono}
                  fontSize={7}
                >
                  {String(day.target)}
                </SvgText>
              </ReactFragmentLike>
            );
          })}

          {/* Calm footer */}
          <Line
            x1={28}
            y1={390}
            x2={332}
            y2={390}
            stroke="rgba(255,255,255,0.2)"
            strokeWidth={1}
          />
          <SvgText
            x={28}
            y={414}
            fill={colors.heroLead}
            fontFamily={fonts.regular}
            fontSize={10}
          >
            Én runde av gangen. Full dybde, full lås.
          </SvgText>
          <SvgText
            x={332}
            y={414}
            textAnchor="end"
            fill={colors.heroText}
            fontFamily={fonts.mono}
            fontSize={10}
          >
            Make More
          </SvgText>
        </Svg>
      </View>
    );
  },
);

function ReactFragmentLike({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

const s = StyleSheet.create({
  frame: {
    width: "100%",
    aspectRatio: 4 / 5,
    borderRadius: radius.container,
    overflow: "hidden",
    shadowColor: colors.hero,
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
});
