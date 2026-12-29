// Premium warm Marimba / Kalimba & Crystal Bell sound engine (Web Audio API)

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(m) {
    this.muted = m;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _ready() {
    return !this.muted && this.ctx && this.ctx.state === 'running';
  }

  // Soft warm bell/marimba note helper
  _tone(freq, start, duration, volume = 0.14, type = 'sine', endFreq = null) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, start + duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  // Soft wood/bubble pop on grab
  playGrab() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    this._tone(270, now, 0.09, 0.11, 'sine', 430);
    this._tone(540, now + 0.01, 0.06, 0.04, 'triangle', 660);
  }

  // Warm wooden marimba clack + soft bell on valid placement
  playPlace() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    this._tone(210, now, 0.08, 0.16, 'triangle', 140);
    this._tone(523.25, now + 0.005, 0.16, 0.09, 'sine', 528);
    this._tone(783.99, now + 0.02, 0.19, 0.05, 'sine', 790);
  }

  // Lush pentatonic crystal harp chord on row clear (no harsh static noise!)
  playShatter(combo = 1, lineCount = 1) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
    const boost = Math.pow(1.06, Math.min(Math.max(0, combo - 1), 6));

    // Warm grounding bass chime
    this._tone(130.81 * boost, now, 0.34, 0.14, 'sine', 120 * boost);

    // Sparkling cascading harp notes
    const count = Math.min(pentatonic.length, 4 + lineCount);
    for (let i = 0; i < count; i++) {
      const f = pentatonic[i] * boost;
      const t = now + i * 0.048;
      this._tone(f, t, 0.36, 0.085, 'sine');
      this._tone(f * 2, t, 0.18, 0.028, 'triangle');
    }
  }

  // Gentle soft kalimba pluck (never a harsh buzzer!)
  playMiss() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    this._tone(246.94, now, 0.16, 0.08, 'sine', 196);
  }

  // Cozy two-note glass bell welcome
  playStart() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    this._tone(392.0, now, 0.24, 0.09, 'sine');
    this._tone(523.25, now + 0.09, 0.3, 0.1, 'sine');
    this._tone(659.25, now + 0.18, 0.34, 0.08, 'triangle');
  }

  // Bright warm celebration arpeggio on Level Up
  playLevelUp() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      const t = now + idx * 0.07;
      this._tone(f, t, 0.38, 0.1, 'sine');
      this._tone(f * 1.5, t, 0.2, 0.03, 'triangle');
    });
  }

  // Soft electric pop (kept for compatibility)
  playBomb() {
    this.playShatter(3, 2);
  }
}

export const sound = new SoundEngine();
