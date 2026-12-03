// audio.js — every sound in Ember Circuit is synthesized with WebAudio:
// an engine hum that follows the player's speed, tyre skid, countdown beeps,
// lap chimes, a boost whoosh and a small bassline loop. No audio files.

export class RaceAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineOsc2 = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.skidSrc = null;
    this.skidGain = null;
    this.musicTimer = null;
    this.musicStep = 0;
  }

  // Must be called from a user gesture (key press / click).
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.buildEngine();
    this.buildSkid();
    this.startMusic();
  }

  buildEngine() {
    const c = this.ctx;
    this.engineFilter = c.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 900;
    this.engineGain = c.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc = c.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 70;
    this.engineOsc2 = c.createOscillator();
    this.engineOsc2.type = 'square';
    this.engineOsc2.frequency.value = 35;
    const g2 = c.createGain();
    g2.gain.value = 0.4;
    this.engineOsc.connect(this.engineFilter);
    this.engineOsc2.connect(g2);
    g2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(c.destination);
    this.engineOsc.start();
    this.engineOsc2.start();
  }

  buildSkid() {
    const c = this.ctx;
    const len = c.sampleRate * 1;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.skidSrc = c.createBufferSource();
    this.skidSrc.buffer = buf;
    this.skidSrc.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 950;
    bp.Q.value = 0.8;
    this.skidGain = c.createGain();
    this.skidGain.gain.value = 0;
    this.skidSrc.connect(bp);
    bp.connect(this.skidGain);
    this.skidGain.connect(c.destination);
    this.skidSrc.start();
  }

  // Called every frame with the player's speed ratio (0..1) and throttle.
  setEngine(ratio, throttle, drifting, offroad) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const freq = 62 + ratio * 195 + (throttle > 0 ? 12 : 0);
    this.engineOsc.frequency.setTargetAtTime(freq, t, 0.06);
    this.engineOsc2.frequency.setTargetAtTime(freq / 2, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(500 + ratio * 2400, t, 0.08);
    const vol = 0.05 + ratio * 0.075 + (throttle > 0 ? 0.02 : 0);
    this.engineGain.gain.setTargetAtTime(vol, t, 0.09);
    const skid = drifting ? 0.14 : offroad ? 0.05 : 0;
    this.skidGain.gain.setTargetAtTime(skid, t, 0.08);
  }

  setMuted(m) {
    this.muted = m;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, t, 0.05);
    this.skidGain.gain.setTargetAtTime(0, t, 0.05);
  }

  beep(freq, dur, vol, type = 'sine', when = 0) {
    if (!this.ctx || this.muted) return;
    const c = this.ctx;
    const t = c.currentTime + when;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  countBeep(final) {
    this.beep(final ? 880 : 440, final ? 0.5 : 0.22, 0.22, 'square');
  }

  lapChime() {
    [523, 659, 784].forEach((f, i) => this.beep(f, 0.22, 0.18, 'triangle', i * 0.09));
  }

  finishFanfare() {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.beep(f, 0.3, 0.2, 'triangle', i * 0.12));
  }

  boostWhoosh() {
    if (!this.ctx || this.muted) return;
    const c = this.ctx;
    const t = c.currentTime;
    const len = c.sampleRate * 0.5;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource();
    src.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(3200, t + 0.45);
    const g = c.createGain();
    g.gain.value = 0.22;
    src.connect(bp);
    bp.connect(g);
    g.connect(c.destination);
    src.start(t);
  }

  // A quiet bassline loop: A minor groove, one note per eighth at 112 BPM.
  startMusic() {
    if (!this.ctx || this.musicTimer) return;
    const notes = [55, 0, 55, 65.4, 0, 55, 49, 0, 55, 0, 55, 65.4, 82.4, 0, 73.4, 0];
    const stepMs = (60 / 112 / 2) * 1000;
    this.musicTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const n = notes[this.musicStep % notes.length];
      this.musicStep++;
      if (!n) return;
      const c = this.ctx;
      const t = c.currentTime;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.value = n;
      const g = c.createGain();
      g.gain.setValueAtTime(0.055, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + stepMs / 1000 * 0.95);
      o.connect(g);
      g.connect(c.destination);
      o.start(t);
      o.stop(t + stepMs / 1000);
    }, stepMs);
  }
}
