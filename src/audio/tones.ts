import { OptionLetter } from '../types/exam';

/**
 * Web Audio API tone generator for VoiceExam NG.
 *
 * Works 100% offline with zero external audio assets.
 * Each answer option (A, B, C, D) has a distinct, unmistakable musical pitch
 * played before the spoken option text so blind candidates can distinguish
 * options by ear instantaneously.
 */

const OPTION_FREQUENCIES: Record<OptionLetter, number> = {
  A: 523.25, // C5
  B: 659.25, // E5
  C: 783.99, // G5
  D: 987.77, // B5
  E: 1174.66, // D6 (for 5-option MCQs)
};

class ToneEngine {
  private ctx: AudioContext | null = null;

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private playNote(
    frequency: number,
    durationMs: number,
    options?: {
      type?: OscillatorType;
      volume?: number;
      delayMs?: number;
    }
  ): Promise<void> {
    return new Promise((resolve) => {
      const ctx = this.getContext();
      if (!ctx) {
        resolve();
        return;
      }

      const type = options?.type ?? 'sine';
      const volume = options?.volume ?? 0.22;
      const delaySec = (options?.delayMs ?? 0) / 1000;
      const durSec = durationMs / 1000;
      const now = ctx.currentTime + delaySec;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(frequency, now);

      // Smooth attack/release envelope avoids harsh headphone clicks
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + durSec + 0.02);

      window.setTimeout(resolve, (options?.delayMs ?? 0) + durationMs);
    });
  }

  /**
   * Unlocks/resumes the browser AudioContext on the first user gesture (e.g. Enter/Space).
   * Returns true if Web Audio is available and active or resuming.
   */
  async unlock(): Promise<boolean> {
    const ctx = this.getContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    return true;
  }

  /** Subtle neutral click when entering characters in password or matriculation fields. */
  async playKeyClickTone(): Promise<void> {
    await this.playNote(620, 32, { type: 'sine', volume: 0.12 });
  }

  /** Distinct low-pitched tick when deleting a character with Backspace (no character spoken). */
  async playDeleteTone(): Promise<void> {
    await this.playNote(310, 55, { type: 'triangle', volume: 0.16 });
  }

  /** Distinct tone played right before previewing Option A, B, C, D, or E. */
  async playOptionTone(letter: OptionLetter): Promise<void> {
    const freq = OPTION_FREQUENCIES[letter];
    await this.playNote(freq, 150, { type: 'triangle', volume: 0.24 });
  }

  /** Warm rising two-note chime when an answer is confirmed or changed. */
  async playConfirmTone(): Promise<void> {
    await Promise.all([
      this.playNote(587.33, 110, { type: 'sine', volume: 0.2, delayMs: 0 }), // D5
      this.playNote(880.0, 170, { type: 'sine', volume: 0.22, delayMs: 100 }), // A5
    ]);
  }

  /** Subtle single pulse when moving between questions or entering review. */
  async playNavigationTone(): Promise<void> {
    await this.playNote(440, 90, { type: 'sine', volume: 0.16 });
  }

  /** Gentle low double-buzz for unused keys or invalid options (e.g. C/D on True/False). */
  async playErrorTone(): Promise<void> {
    await Promise.all([
      this.playNote(220, 110, { type: 'sine', volume: 0.22, delayMs: 0 }),
      this.playNote(185, 140, { type: 'sine', volume: 0.22, delayMs: 120 }),
    ]);
  }

  /** Distinct bell-like double chime for automatic exam time warnings. */
  async playTimeWarningTone(): Promise<void> {
    await Promise.all([
      this.playNote(740, 180, { type: 'triangle', volume: 0.22, delayMs: 0 }),
      this.playNote(740, 220, { type: 'triangle', volume: 0.22, delayMs: 220 }),
    ]);
  }

  /** Three-note completion cadence when exam is submitted. */
  async playSubmitTone(): Promise<void> {
    await Promise.all([
      this.playNote(523.25, 130, { type: 'sine', volume: 0.2, delayMs: 0 }),
      this.playNote(659.25, 130, { type: 'sine', volume: 0.2, delayMs: 130 }),
      this.playNote(1046.5, 260, { type: 'sine', volume: 0.22, delayMs: 260 }),
    ]);
  }
}

export const toneEngine = new ToneEngine();
