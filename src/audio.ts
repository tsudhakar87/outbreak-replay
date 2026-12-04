/**
 * audio.ts — Lightweight procedural Web Audio synthesizer for tactile indie-game SFX.
 * Zero external audio assets; safely no-ops when AudioContext is unavailable or muted.
 */

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  private ensureCtx(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  private tone(
    freq: number,
    durSec: number,
    type: OscillatorType = "sine",
    gainPeak = 0.08,
    delaySec = 0,
    endFreq?: number,
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durSec + 0.02);
  }

  /** Soft tactile click when arming a card or toggling UI */
  playCard(): void {
    this.tone(520, 0.06, "triangle", 0.06, 0, 660);
  }

  /** Gentle two-note alert chime when a new positive case triggers */
  playAlert(): void {
    this.tone(440, 0.14, "triangle", 0.08, 0);
    this.tone(330, 0.22, "triangle", 0.08, 0.12);
  }

  /** Crisp scanner beep for Rapid Swab */
  playSwab(isPositive: boolean): void {
    this.tone(680, 0.07, "sine", 0.06, 0);
    if (isPositive) {
      this.tone(392, 0.18, "sawtooth", 0.045, 0.08, 310);
    } else {
      this.tone(880, 0.14, "sine", 0.06, 0.08);
    }
  }

  /** Resonant ascending radar sweep for Relate Graph Trace */
  playTrace(): void {
    this.tone(330, 0.14, "sine", 0.06, 0, 495);
    this.tone(495, 0.16, "sine", 0.06, 0.09, 660);
    this.tone(660, 0.24, "triangle", 0.05, 0.18);
  }

  /** Solid tactile lock sound for Quarantine */
  playQuarantine(): void {
    this.tone(240, 0.1, "triangle", 0.09, 0, 180);
    this.tone(420, 0.14, "sine", 0.06, 0.07);
  }

  /** Warm mint harmonic chime when an AVERTED shield pops */
  playAverted(): void {
    this.tone(587.33, 0.12, "sine", 0.06, 0);
    this.tone(880, 0.2, "sine", 0.065, 0.07);
  }

  /** Celebratory chord on mission completion */
  playVictory(isGold: boolean): void {
    const notes = isGold ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((n, i) => this.tone(n, 0.26, "triangle", 0.06, i * 0.085));
  }
}

export const sfx = new SoundEngine();
