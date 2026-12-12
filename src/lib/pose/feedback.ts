export type WebFeedbackKind = "depth" | "rep" | "shallow" | "milestone";

type ToneStep = {
  freq: number;
  durationSec: number;
  gain: number;
};

const TONES: Record<WebFeedbackKind, ToneStep[]> = {
  depth: [{ freq: 440, durationSec: 0.045, gain: 0.14 }],
  rep: [
    { freq: 587.33, durationSec: 0.055, gain: 0.18 },
    { freq: 880, durationSec: 0.09, gain: 0.2 },
  ],
  shallow: [{ freq: 220, durationSec: 0.08, gain: 0.12 }],
  milestone: [
    { freq: 523.25, durationSec: 0.07, gain: 0.18 },
    { freq: 659.25, durationSec: 0.07, gain: 0.2 },
    { freq: 783.99, durationSec: 0.14, gain: 0.22 },
  ],
};

const VIBRATION_MS: Record<WebFeedbackKind, number | number[]> = {
  depth: 18,
  rep: 35,
  shallow: [15, 25, 15],
  milestone: [30, 40, 60],
};

/** Lightweight Web Audio + Vibration feedback controller for browser webcam mode. */
export class WebFeedbackController {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  trigger(
    kind: WebFeedbackKind,
    options: { audio: boolean; haptics: boolean },
  ): void {
    if (options.haptics && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(VIBRATION_MS[kind]);
      } catch {
        // Ignore browsers blocking vibration without gesture.
      }
    }

    if (!options.audio) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    let offset = ctx.currentTime + 0.005;
    for (const step of TONES[kind]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(step.freq, offset);

      gain.gain.setValueAtTime(0.0001, offset);
      gain.gain.linearRampToValueAtTime(step.gain, offset + 0.008);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        offset + step.durationSec,
      );

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(offset);
      osc.stop(offset + step.durationSec + 0.01);
      offset += step.durationSec;
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
