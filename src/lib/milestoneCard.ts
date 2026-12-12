import {
  buildMilestoneSummaryText,
  type StreakChallengeSnapshot,
  type StreakMilestone,
} from "./streakChallenge";

export { buildMilestoneSummaryText };

export type MilestoneCardInput = {
  snapshot: StreakChallengeSnapshot;
  milestone: StreakMilestone | null;
  todayLabel: string;
};

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Renders a crisp 1080x1350 (4:5) editorial milestone card matching the Count My Push
 * calm obsidian + lime visual system.
 */
export function drawMilestoneCardToCanvas(
  canvas: HTMLCanvasElement,
  input: MilestoneCardInput,
): void {
  const width = 1080;
  const height = 1350;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const { snapshot, milestone, todayLabel } = input;

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, width * 0.4, height);
  bg.addColorStop(0, "#121411");
  bg.addColorStop(1, "#070807");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle lime top aura
  const aura = ctx.createRadialGradient(
    width * 0.5,
    height * 0.16,
    20,
    width * 0.5,
    height * 0.16,
    560,
  );
  aura.addColorStop(0, "rgba(200, 245, 66, 0.16)");
  aura.addColorStop(1, "rgba(200, 245, 66, 0)");
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural border
  roundRect(ctx, 44, 44, width - 88, height - 88, 36);
  ctx.strokeStyle = "rgba(242, 243, 239, 0.12)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top eyebrow
  ctx.fillStyle = "#c8f542";
  ctx.fillRect(96, 108, 12, 12);
  ctx.fillStyle = "rgba(242, 243, 239, 0.72)";
  ctx.font = '700 26px "Outfit", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText("COUNT MY PUSH · 30-DAY STREAK", 124, 123);

  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(242, 243, 239, 0.45)";
  ctx.font = '600 24px "Outfit", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(todayLabel, width - 96, 123);
  ctx.textAlign = "left";

  // Hero badge + headline
  const heroValue = milestone
    ? milestone.badgeValue
    : `DAY ${snapshot.currentDayNumber}`;
  const heroTitle = milestone
    ? milestone.title
    : `${snapshot.currentStreak}-Day Streak`;
  const heroSubtitle = milestone
    ? milestone.subtitle
    : `Progressive target: ${snapshot.todayTarget} pushups today.`;

  ctx.fillStyle = "#c8f542";
  ctx.font = '800 132px "Outfit", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(heroValue, 96, 330);

  ctx.fillStyle = "#f2f3ef";
  ctx.font = '800 54px "Outfit", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(heroTitle, 96, 412);

  ctx.fillStyle = "rgba(242, 243, 239, 0.65)";
  ctx.font = '500 32px "Outfit", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(heroSubtitle, 96, 466);

  // 3-stat calm instrument strip
  const statsY = 548;
  roundRect(ctx, 96, statsY, width - 192, 178, 24);
  ctx.fillStyle = "rgba(255, 255, 255, 0.035)";
  ctx.fill();
  ctx.strokeStyle = "rgba(242, 243, 239, 0.1)";
  ctx.lineWidth = 2;
  ctx.stroke();

  const stats = [
    { label: "STREAK", value: `${snapshot.currentStreak}d` },
    { label: "TOTAL REPS", value: snapshot.totalReps.toLocaleString("en-US") },
    { label: "DAYS HIT", value: `${snapshot.daysHit} / 30` },
  ];
  const colW = (width - 192) / 3;
  stats.forEach((st, idx) => {
    const cx = 96 + idx * colW + 34;
    if (idx > 0) {
      ctx.beginPath();
      ctx.moveTo(96 + idx * colW, statsY + 30);
      ctx.lineTo(96 + idx * colW, statsY + 148);
      ctx.strokeStyle = "rgba(242, 243, 239, 0.1)";
      ctx.stroke();
    }
    ctx.fillStyle = "#f2f3ef";
    ctx.font = '800 56px "Outfit", ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(st.value, cx, statsY + 96);
    ctx.fillStyle = "rgba(242, 243, 239, 0.52)";
    ctx.font = '700 22px "Outfit", ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(st.label, cx, statsY + 140);
  });

  // 30-day matrix (10 columns x 3 rows)
  const gridTop = 790;
  ctx.fillStyle = "rgba(242, 243, 239, 0.55)";
  ctx.font = '700 22px "Outfit", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(
    `30-DAY PROGRESSIVE CURVE (${snapshot.config.startTarget} TO ${snapshot.config.endTarget} / DAY)`,
    96,
    gridTop - 22,
  );

  const cols = 10;
  const cellGap = 16;
  const gridWidth = width - 192;
  const cellW = (gridWidth - cellGap * (cols - 1)) / cols;
  const cellH = 88;

  snapshot.days.forEach((day, idx) => {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const x = 96 + col * (cellW + cellGap);
    const y = gridTop + row * (cellH + cellGap);

    roundRect(ctx, x, y, cellW, cellH, 16);
    if (day.state === "hit") {
      ctx.fillStyle = "#c8f542";
      ctx.fill();
    } else if (day.state === "today") {
      ctx.fillStyle = "rgba(200, 245, 66, 0.22)";
      ctx.fill();
      ctx.strokeStyle = "#c8f542";
      ctx.lineWidth = 2.5;
      ctx.stroke();
    } else if (day.state === "partial") {
      ctx.fillStyle = "rgba(242, 243, 239, 0.14)";
      ctx.fill();
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.035)";
      ctx.fill();
      ctx.strokeStyle = "rgba(242, 243, 239, 0.08)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.textAlign = "center";
    ctx.fillStyle =
      day.state === "hit" ? "#080908" : "rgba(242, 243, 239, 0.72)";
    ctx.font = '800 24px "Outfit", ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(String(day.dayNumber), x + cellW / 2, y + 40);

    ctx.fillStyle =
      day.state === "hit"
        ? "rgba(8, 9, 8, 0.65)"
        : "rgba(242, 243, 239, 0.42)";
    ctx.font = '600 18px "Outfit", ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(String(day.target), x + cellW / 2, y + 68);
    ctx.textAlign = "left";
  });

  // Calm footer
  const footerY = height - 110;
  ctx.fillStyle = "rgba(242, 243, 239, 0.45)";
  ctx.font = '500 24px "Outfit", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText("One set at a time. Full depth, full lockout.", 96, footerY);

  ctx.textAlign = "right";
  ctx.fillStyle = "#c8f542";
  ctx.font = '800 24px "Outfit", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText("count-my-push", width - 96, footerY);
  ctx.textAlign = "left";
}
