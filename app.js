'use strict';

// ── Canvas ─────────────────────────────────────────────────────────────────

const canvas = document.getElementById('canvas');
const ctx    = canvas.getContext('2d');
let W = canvas.width  = window.innerWidth;
let H = canvas.height = window.innerHeight;

window.addEventListener('resize', () => {
  W = canvas.width  = window.innerWidth;
  H = canvas.height = window.innerHeight;
  buildStars();
});

// ── Stars ──────────────────────────────────────────────────────────────────

let stars = [];

function buildStars() {
  stars = Array.from({ length: 160 }, () => ({
    x:     Math.random() * W,
    y:     Math.random() * H,
    r:     0.3 + Math.random() * 1.4,
    alpha: 0.1 + Math.random() * 0.55,
    phase: Math.random() * Math.PI * 2,
    speed: 0.004 + Math.random() * 0.018,
  }));
}
buildStars();

function drawStars(t) {
  for (const s of stars) {
    const a = s.alpha * (0.55 + 0.45 * Math.sin(s.phase + t * s.speed * 50));
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
    ctx.fill();
  }
}

// ── Wave definitions ───────────────────────────────────────────────────────
//   rgb      : color channel values
//   spFreq   : spatial frequency (cycles per pixel)
//   speed    : animation speed (multiplied by time in seconds)
//   amp      : base amplitude at volume=1
//   yFrac    : vertical center as fraction of canvas height
//   phase    : initial phase offset (keeps waves from overlapping at startup)

const WAVES = {
  rain:  { rgb: '66,133,244',  spFreq: 0.0022, speed: 0.024, amp: 58,  yFrac: 0.38, phase: 0.0 },
  ocean: { rgb: '15,157,88',   spFreq: 0.0016, speed: 0.007, amp: 95,  yFrac: 0.53, phase: 2.1 },
  fire:  { rgb: '244,81,30',   spFreq: 0.0055, speed: 0.052, amp: 68,  yFrac: 0.67, phase: 1.2 },
  wind:  { rgb: '156,39,176',  spFreq: 0.0082, speed: 0.068, amp: 44,  yFrac: 0.26, phase: 3.5 },
};

// Draw order (back to front so wind is behind, fire in front)
const WAVE_ORDER = ['wind', 'rain', 'ocean', 'fire'];

function drawWave(name, vol, audioAmp, t) {
  if (vol < 0.001) return;

  const w   = WAVES[name];
  const amp = w.amp * vol * (1 + audioAmp * 0.65);
  const cy  = H * w.yFrac;

  // ── Filled glow area below the wave ──
  const grad = ctx.createLinearGradient(0, cy - amp, 0, Math.min(H, cy + amp * 1.8));
  grad.addColorStop(0, `rgba(${w.rgb},0.22)`);
  grad.addColorStop(1, `rgba(${w.rgb},0)`);

  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 3) {
    ctx.lineTo(x, cy + Math.sin(x * w.spFreq + t * w.speed + w.phase) * amp);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // ── Glowing wave crest ──
  ctx.beginPath();
  for (let x = 0; x <= W; x += 3) {
    const y = cy + Math.sin(x * w.spFreq + t * w.speed + w.phase) * amp;
    x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.strokeStyle = `rgba(${w.rgb},0.9)`;
  ctx.lineWidth   = 2;
  ctx.shadowColor = `rgba(${w.rgb},0.75)`;
  ctx.shadowBlur  = 14;
  ctx.stroke();
  ctx.shadowBlur  = 0;
}

// ── Audio synthesis ────────────────────────────────────────────────────────

let audioCtx      = null;
let masterGain    = null;
let analyser      = null;
let freqData      = null;

// Per-sound live volume (separate from user's slider — fades on toggle)
const liveVol = { rain: 0, ocean: 0, fire: 0, wind: 0 };

const soundState = {
  rain:  { active: false, slider: 0.5, gainNode: null },
  ocean: { active: false, slider: 0.5, gainNode: null },
  fire:  { active: false, slider: 0.5, gainNode: null },
  wind:  { active: false, slider: 0.5, gainNode: null },
};

function makeWhiteNoise(ac) {
  const buf  = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src  = ac.createBufferSource();
  src.buffer = buf;
  src.loop   = true;
  src.start();
  return src;
}

function makePinkNoise(ac) {
  const n    = ac.sampleRate * 4;
  const buf  = ac.createBuffer(1, n, ac.sampleRate);
  const d    = buf.getChannelData(0);
  let b0=0, b1=0, b2=0, b3=0, b4=0, b5=0, b6=0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886*b0 + w*0.0555179;
    b1 = 0.99332*b1 + w*0.0750759;
    b2 = 0.96900*b2 + w*0.1538520;
    b3 = 0.86650*b3 + w*0.3104856;
    b4 = 0.55000*b4 + w*0.5329522;
    b5 = -0.7616*b5 - w*0.0168980;
    d[i] = (b0+b1+b2+b3+b4+b5+b6 + w*0.5362) / 7;
    b6 = w * 0.115926;
  }
  const src  = ac.createBufferSource();
  src.buffer = buf;
  src.loop   = true;
  src.start();
  return src;
}

function biquad(ac, type, freq, Q) {
  const f = ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  if (Q !== undefined) f.Q.value = Q;
  return f;
}

function initAudio() {
  audioCtx   = new AudioContext();
  masterGain = audioCtx.createGain();
  masterGain.gain.value = 0.7;

  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  freqData = new Uint8Array(analyser.frequencyBinCount);

  masterGain.connect(analyser);
  analyser.connect(audioCtx.destination);

  // Rain — white noise, band-passed to a hissy mid-frequency sizzle
  {
    const noise = makeWhiteNoise(audioCtx);
    const f1    = biquad(audioCtx, 'bandpass', 1100, 0.75);
    const f2    = biquad(audioCtx, 'highpass', 700);
    const g     = audioCtx.createGain(); g.gain.value = 0;
    noise.connect(f1); f1.connect(f2); f2.connect(g); g.connect(masterGain);
    soundState.rain.gainNode = g;
  }

  // Ocean — pink noise, heavy low-pass for a deep watery rumble
  {
    const noise = makePinkNoise(audioCtx);
    const f     = biquad(audioCtx, 'lowpass', 320);
    const g     = audioCtx.createGain(); g.gain.value = 0;
    noise.connect(f); f.connect(g); g.connect(masterGain);
    soundState.ocean.gainNode = g;
  }

  // Fire — pink noise, low-pass slightly higher than ocean for a crackly warmth
  {
    const noise = makePinkNoise(audioCtx);
    const f     = biquad(audioCtx, 'lowpass', 520);
    const g     = audioCtx.createGain(); g.gain.value = 0;
    noise.connect(f); f.connect(g); g.connect(masterGain);
    soundState.fire.gainNode = g;
  }

  // Wind — white noise, narrow band-pass that creates an airy howl
  {
    const noise = makeWhiteNoise(audioCtx);
    const f     = biquad(audioCtx, 'bandpass', 580, 0.35);
    const g     = audioCtx.createGain(); g.gain.value = 0;
    noise.connect(f); f.connect(g); g.connect(masterGain);
    soundState.wind.gainNode = g;
  }
}

function toggleSound(name) {
  const s = soundState[name];
  s.active = !s.active;
  const target = s.active ? s.slider : 0;
  s.gainNode.gain.setTargetAtTime(target, audioCtx.currentTime, 0.45);
  return s.active;
}

function setSoundVolume(name, vol) {
  soundState[name].slider = vol;
  if (soundState[name].active) {
    soundState[name].gainNode.gain.setTargetAtTime(vol, audioCtx.currentTime, 0.08);
  }
}

function getAudioAmplitude() {
  if (!analyser) return 0;
  analyser.getByteFrequencyData(freqData);
  let sum = 0;
  for (let i = 0; i < freqData.length; i++) sum += freqData[i];
  return sum / freqData.length / 255;
}

// ── Animation loop ─────────────────────────────────────────────────────────

let startTs = null;

function frame(ts) {
  if (!startTs) startTs = ts;
  const t = (ts - startTs) / 1000;

  // Smooth liveVol towards the target (handles fade-in/out for vis)
  for (const name of WAVE_ORDER) {
    const s = soundState[name];
    const target = s.active ? s.slider : 0;
    liveVol[name] += (target - liveVol[name]) * 0.04;
  }

  const audioAmp = getAudioAmplitude();

  // Background — solid dark base each frame
  ctx.fillStyle = '#0a0a1a';
  ctx.fillRect(0, 0, W, H);

  drawStars(t);

  for (const name of WAVE_ORDER) {
    drawWave(name, liveVol[name], audioAmp, t);
  }

  requestAnimationFrame(frame);
}

// ── Timer ──────────────────────────────────────────────────────────────────

let listenStart = null;
const timerEl   = document.getElementById('timer');

setInterval(() => {
  if (!listenStart) return;
  const s = Math.floor((Date.now() - listenStart) / 1000);
  timerEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}, 1000);

// ── UI wiring ──────────────────────────────────────────────────────────────

document.getElementById('start-btn').addEventListener('click', () => {
  initAudio();
  listenStart = Date.now();

  document.getElementById('overlay').classList.add('hidden');
  document.getElementById('controls').classList.remove('hidden');

  requestAnimationFrame(frame);
});

document.querySelectorAll('.sound-card').forEach(card => {
  const name   = card.dataset.sound;
  const toggle = card.querySelector('.sound-toggle');
  const slider = card.querySelector('.vol-slider');

  toggle.addEventListener('change', () => {
    const active = toggleSound(name);
    card.classList.toggle('active', active);
  });

  slider.addEventListener('input', () => {
    setSoundVolume(name, parseFloat(slider.value));
  });
});

document.getElementById('master-vol').addEventListener('input', e => {
  if (masterGain) masterGain.gain.setTargetAtTime(parseFloat(e.target.value), audioCtx.currentTime, 0.08);
});

// Keyboard shortcuts: R / F / O / W
document.addEventListener('keydown', e => {
  if (!audioCtx || e.ctrlKey || e.metaKey || e.altKey) return;
  const map = { r: 'rain', f: 'fire', o: 'ocean', w: 'wind' };
  const name = map[e.key.toLowerCase()];
  if (!name) return;
  const card   = document.querySelector(`.sound-card[data-sound="${name}"]`);
  const toggle = card.querySelector('.sound-toggle');
  toggle.checked = !toggle.checked;
  toggle.dispatchEvent(new Event('change'));
});
