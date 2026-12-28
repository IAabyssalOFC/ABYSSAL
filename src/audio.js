import { mulberry32 } from './core.js';

// Procedural underwater soundscape synthesized with Web Audio (no audio assets)
export function createUnderwaterAudio() {
  const rng = mulberry32(73019);
  let ctx = null;
  let muted = false;
  let master = null, lowpass = null, wetGain = null, delayNode = null;
  let noiseFilter = null, noiseGain = null;
  let nextBubble = 0, nextCall = 6, clockS = 0;

  function makeNoiseBuffer(seconds = 3) {
    const sr = ctx.sampleRate;
    const buf = ctx.createBuffer(1, sr * seconds, sr);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = rng() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    return buf;
  }

  function init() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.75;
      master.connect(ctx.destination);

      lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 420;
      lowpass.Q.value = 0.7;
      lowpass.connect(master);

      // Echo bus (stronger inside caves)
      delayNode = ctx.createDelay(1.0);
      delayNode.delayTime.value = 0.36;
      const fb = ctx.createGain();
      fb.gain.value = 0.38;
      delayNode.connect(fb);
      fb.connect(delayNode);
      wetGain = ctx.createGain();
      wetGain.gain.value = 0.06;
      delayNode.connect(wetGain);
      wetGain.connect(lowpass);

      // Ocean rumble
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(4);
      noise.loop = true;
      noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'lowpass';
      noiseFilter.frequency.value = 220;
      noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.28;
      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(lowpass);
      noise.start();

      // Sub-bass pressure hum
      const hum = ctx.createOscillator();
      hum.type = 'sine';
      hum.frequency.value = 46;
      const humGain = ctx.createGain();
      humGain.gain.value = 0.06;
      hum.connect(humGain);
      humGain.connect(lowpass);
      hum.start();
    } catch (e) {
      ctx = null;
    }
  }

  function playBubble(volume = 0.06, baseFreq = 340) {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 2.8, t + 0.11);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volume, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    osc.connect(g);
    g.connect(lowpass);
    osc.start(t);
    osc.stop(t + 0.15);
  }

  function playWhaleCall() {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 320;
    bp.Q.value = 3.5;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(295, t + 1.8);
    osc.frequency.exponentialRampToValueAtTime(120, t + 4.6);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.07, t + 1.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 4.8);
    osc.connect(bp); bp.connect(g);
    g.connect(lowpass);
    g.connect(delayNode);
    osc.start(t);
    osc.stop(t + 5.0);
  }

  function ping() {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1240, t);
    osc.frequency.exponentialRampToValueAtTime(1150, t + 1.3);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    osc.connect(g);
    g.connect(lowpass);
    g.connect(delayNode);
    osc.start(t);
    osc.stop(t + 1.6);
  }

  function burstBubbles(n = 8) {
    for (let i = 0; i < n; i++) {
      setTimeout(() => playBubble(0.04 + rng() * 0.04, 260 + rng() * 300), i * 55 + rng() * 40);
    }
  }

  function setMuted(m) {
    muted = m;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.75, ctx.currentTime, 0.15);
    }
    return muted;
  }

  function update(dt, depth, caveFactor, speed) {
    if (!ctx || muted) return;
    clockS += dt;
    const targetCutoff = 520 - Math.min(260, Math.max(0, depth - 15) * 2.2) - caveFactor * 130;
    lowpass.frequency.setTargetAtTime(Math.max(140, targetCutoff), ctx.currentTime, 0.4);
    noiseGain.gain.setTargetAtTime(0.22 + Math.min(0.2, speed * 0.008), ctx.currentTime, 0.3);
    wetGain.gain.setTargetAtTime(0.05 + caveFactor * 0.34, ctx.currentTime, 0.4);

    nextBubble -= dt;
    if (nextBubble <= 0) {
      nextBubble = 1.4 + rng() * 3.2;
      playBubble(0.025 + rng() * 0.03, 300 + rng() * 260);
    }
    nextCall -= dt;
    if (nextCall <= 0) {
      nextCall = 16 + rng() * 14;
      playWhaleCall();
    }
  }

  return {
    init, ping, burstBubbles, setMuted, update,
    get muted() { return muted; },
    get running() { return !!ctx && ctx.state === 'running'; },
  };
}
