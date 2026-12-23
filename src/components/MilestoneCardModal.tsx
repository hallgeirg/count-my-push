import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  buildMilestoneSummaryText,
  drawMilestoneCardToCanvas,
} from "../lib/milestoneCard";
import type {
  StreakChallengeSnapshot,
  StreakMilestone,
} from "../lib/streakChallenge";

type Props = {
  open: boolean;
  onClose: () => void;
  snapshot: StreakChallengeSnapshot;
  milestone: StreakMilestone | null;
};

export function MilestoneCardModal({
  open,
  onClose,
  snapshot,
  milestone,
}: Props) {
  const reduceMotion = useReducedMotion();
  const titleId = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const preparedBlobRef = useRef<Blob | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const cardDateLabel = (() => {
    const raw = milestone?.unlockedDate;
    if (raw) {
      const [y, m, d] = raw.split("-").map(Number);
      if (y && m && d) {
        return new Date(y, m - 1, d).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        });
      }
    }
    return new Date().toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  })();

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    let cancelled = false;
    const render = () => {
      if (cancelled || !canvasRef.current) return;
      drawMilestoneCardToCanvas(canvasRef.current, {
        snapshot,
        milestone,
        todayLabel: cardDateLabel,
      });
      // Pre-build PNG blob so Safari's navigator.share keeps user activation synchronously.
      canvasRef.current.toBlob((blob) => {
        if (!cancelled) preparedBlobRef.current = blob;
      }, "image/png");
    };
    render();
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(render);
    }
    return () => {
      cancelled = true;
    };
  }, [open, snapshot, milestone, cardDateLabel]);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function canvasToBlob(): Promise<Blob | null> {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), "image/png"),
    );
  }

  async function handleDownload() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    const slug = milestone ? milestone.id : `day-${snapshot.currentDayNumber}`;
    a.href = url;
    a.download = `count-my-push-${slug}.png`;
    a.click();
    setFeedback("Saved PNG card.");
  }

  async function handleShare() {
    const summary = buildMilestoneSummaryText(snapshot, milestone);
    const blob = preparedBlobRef.current ?? (await canvasToBlob());
    if (blob && typeof navigator.share === "function") {
      const file = new File([blob], "count-my-push-milestone.png", {
        type: "image/png",
      });
      try {
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({
            title: milestone?.title ?? "30-Day Pushup Streak",
            text: summary,
            files: [file],
          });
          setFeedback("Shared card.");
          return;
        }
        await navigator.share({
          title: milestone?.title ?? "30-Day Pushup Streak",
          text: summary,
        });
        setFeedback("Shared summary.");
        return;
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return;
      }
    }
    await handleCopy();
  }

  async function handleCopy() {
    const summary = buildMilestoneSummaryText(snapshot, milestone);
    try {
      await navigator.clipboard.writeText(summary);
      setFeedback("Copied summary to clipboard.");
    } catch {
      setFeedback("Use Download PNG to save your card.");
    }
  }

  const modal = (
    <AnimatePresence>
      {open ? (
        <motion.div
          style={{ position: "fixed", inset: 0, zIndex: 80 }}
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduceMotion ? undefined : { opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <button
            type="button"
            aria-label="Close milestone card"
            onClick={onClose}
            style={{
              position: "absolute",
              inset: 0,
              border: 0,
              padding: 0,
              margin: 0,
              background: "rgba(0,0,0,0.78)",
              backdropFilter: "blur(6px)",
              cursor: "pointer",
            }}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={reduceMotion ? false : { y: 18, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduceMotion ? undefined : { y: 18, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              maxWidth: 500,
              marginInline: "auto",
              maxHeight: "min(92vh, 820px)",
              overflow: "auto",
              borderTopLeftRadius: 22,
              borderTopRightRadius: 22,
              border: "1px solid var(--line)",
              background: "#0d0e0c",
              padding: "18px 18px calc(18px + env(safe-area-inset-bottom))",
              boxShadow: "0 -18px 60px rgba(0,0,0,0.7)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                marginBottom: 14,
              }}
            >
              <div id={titleId} style={{ fontSize: 16, fontWeight: 800 }}>
                {milestone ? milestone.title : "Share milestone card"}
              </div>
              <button
                type="button"
                onClick={onClose}
                style={{
                  borderRadius: 12,
                  border: "1px solid var(--line)",
                  background: "transparent",
                  color: "var(--muted)",
                  padding: "8px 12px",
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>

            <div
              style={{
                borderRadius: 16,
                overflow: "hidden",
                border: "1px solid var(--line)",
                background: "#070807",
              }}
            >
              <canvas
                ref={canvasRef}
                aria-label="Shareable milestone card preview"
                style={{
                  display: "block",
                  width: "100%",
                  height: "auto",
                }}
              />
            </div>

            {feedback ? (
              <div
                role="status"
                style={{
                  marginTop: 10,
                  fontSize: 13,
                  color: "var(--accent)",
                  textAlign: "center",
                }}
              >
                {feedback}
              </div>
            ) : null}

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 10,
                marginTop: 14,
              }}
            >
              <button
                type="button"
                onClick={() => void handleShare()}
                style={{
                  minHeight: 46,
                  borderRadius: "var(--radius-pill)",
                  border: "1px solid transparent",
                  background: "var(--accent)",
                  color: "#080908",
                  fontWeight: 850,
                  cursor: "pointer",
                }}
              >
                Share card
              </button>
              <button
                type="button"
                onClick={() => void handleDownload()}
                style={{
                  minHeight: 46,
                  borderRadius: "var(--radius-pill)",
                  border: "1px solid var(--line)",
                  background: "rgba(255,255,255,0.05)",
                  color: "var(--text)",
                  fontWeight: 750,
                  cursor: "pointer",
                }}
              >
                Download PNG
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );

  if (typeof document === "undefined") return modal;
  return createPortal(modal, document.body);
}
