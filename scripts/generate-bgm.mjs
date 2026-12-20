// WARNING: running this script OVERWRITES public/audio/legacy-draft-theme.mp3.
// Back up any custom / licensed track stored there before regenerating.
// Generates the original background music for 遗产征召:
//   public/audio/legacy-draft-theme.mp3
// It is an algorithmic dark-fantasy loop composed for this project (D minor, 88 BPM,
// 24 bars ≈ 65.45 s). It is NOT a copy, rip, or arrangement of any Warcraft / DotA / commercial track.
// Run: npm run audio:bgm   (requires devDependency @breezystack/lamejs)
//
// To use a different track you are legally allowed to distribute, simply overwrite
// public/audio/legacy-draft-theme.mp3 with your own MP3 (same filename) and redeploy.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Mp3Encoder } from "@breezystack/lamejs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outFile = path.join(root, "public", "audio", "legacy-draft-theme.mp3");

const SR = 44_100;
const BPM = 88;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const SECTIONS = 3;
const BARS_PER_SECTION = 8;
const BARS = SECTIONS * BARS_PER_SECTION;
const DURATION = BARS * BAR;
const N = Math.round(DURATION * SR);
const TAU = Math.PI * 2;

const L = new Float32Array(N);
const R = new Float32Array(N);

const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (x) => { const v = clamp(x); return v * v * (3 - 2 * v); };
const panGains = (pan) => {
  const p = (clamp(pan, -1, 1) + 1) / 2;
  return [Math.cos((p * Math.PI) / 2), Math.sin((p * Math.PI) / 2)];
};

// Deterministic noise source (so regenerated MP3s are reproducible).
let rngState = 0xd07a683;
function rng() {
  rngState |= 0;
  rngState = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// D minor, eight-bar heroic/nostalgic progression with close-voiced pads.
const D_MINOR = [
  { name: "Dm", bass: 38, pad: [50, 57, 62, 65, 69], arp: [62, 69, 74, 77, 74, 69, 65, 69] },
  { name: "Dm", bass: 38, pad: [50, 57, 62, 65, 69], arp: [62, 69, 74, 77, 74, 69, 65, 69] },
  { name: "Bb", bass: 34, pad: [46, 53, 58, 62, 65], arp: [58, 65, 70, 74, 70, 65, 62, 65] },
  { name: "C",  bass: 36, pad: [48, 55, 60, 64, 67], arp: [60, 67, 72, 76, 72, 67, 64, 67] },
  { name: "Dm", bass: 38, pad: [50, 57, 62, 65, 69], arp: [62, 69, 74, 77, 74, 69, 65, 69] },
  { name: "F",  bass: 41, pad: [53, 57, 60, 65, 69], arp: [60, 65, 69, 72, 69, 65, 60, 65] },
  { name: "Gm", bass: 43, pad: [43, 50, 55, 58, 62], arp: [55, 62, 67, 70, 67, 62, 58, 62] },
  { name: "A",  bass: 45, pad: [45, 52, 57, 61, 64], arp: [57, 64, 69, 73, 69, 64, 61, 64] },
];

// Original 8-bar theme (MIDI note, beats). It enters in section B and is doubled quietly in C.
const THEME = [
  [[69, 2], [67, 1], [65, 1]],
  [[62, 1], [65, 1], [69, 2]],
  [[74, 2], [72, 1], [70, 1]],
  [[69, 1.5], [67, 0.5], [64, 2]],
  [[65, 1], [69, 1], [74, 1], [72, 1]],
  [[69, 2], [67, 0.5], [65, 0.5], [72, 1]],
  [[67, 1], [70, 1], [74, 1.5], [72, 0.5]],
  [[69, 2], [67, 1], [64, 1]],
];

function addSample(i, value, gain, gL, gR) {
  if (i < 0 || i >= N) return;
  L[i] += value * gain * gL;
  R[i] += value * gain * gR;
}

/** Soft, slow ensemble pad with a choral harmonic stack; two detuned, panned copies per note. */
function addPad(midi, startSec, durSec, gain, centerPan, phaseSeed) {
  const f0 = midiHz(midi);
  const start = Math.max(0, Math.round(startSec * SR));
  const len = Math.min(N - start, Math.round(durSec * SR));
  if (len <= 0) return;
  const registerGain = midi < 50 ? 0.62 : midi < 56 ? 0.84 : 1;
  const copies = [
    { cents: -5.2, pan: centerPan - 0.38, offset: phaseSeed * 0.71 + 0.3 },
    { cents: 5.2, pan: centerPan + 0.38, offset: phaseSeed * 1.37 + 1.65 },
  ];
  const attack = 0.65;
  const release = 0.9;
  for (const copy of copies) {
    const f = f0 * 2 ** (copy.cents / 1200);
    const [gL, gR] = panGains(copy.pan);
    let phase = copy.offset;
    for (let j = 0; j < len; j += 1) {
      const t = j / SR;
      const env = smooth(t / attack) * smooth((durSec - t) / release);
      if (env <= 0) { phase += (TAU * f) / SR; continue; }
      const vibrato = 1 + 0.0023 * Math.sin(TAU * 4.2 * t + phaseSeed);
      const wave =
        Math.sin(phase) +
        0.3 * Math.sin(2 * phase + 0.35) +
        0.14 * Math.sin(3 * phase + 1.1) +
        0.065 * Math.sin(4 * phase + 0.2) +
        0.03 * Math.sin(5 * phase + 0.7);
      addSample(start + j, wave * env, gain * registerGain, gL, gR);
      phase += (TAU * f * vibrato) / SR;
    }
  }
}

/** Warm low bass: sine with a touch of 2nd/3rd harmonic, lightly widened. */
function addBass(midi, startSec, durSec, gain) {
  const f = midiHz(midi);
  const start = Math.max(0, Math.round(startSec * SR));
  const len = Math.min(N - start, Math.round(durSec * SR));
  const [gL, gR] = panGains(0);
  let phase = 0.4;
  for (let j = 0; j < len; j += 1) {
    const t = j / SR;
    const env = smooth(t / 0.09) * smooth((durSec - t) / 0.22);
    const wave = Math.sin(phase) + 0.24 * Math.sin(2 * phase + 0.2) + 0.07 * Math.sin(3 * phase);
    addSample(start + j, wave * env, gain, gL, gR);
    phase += (TAU * f) / SR;
  }
}

/** Plucked harp/lute-like arpeggio voice. */
function addPluck(midi, startSec, durSec, gain, pan) {
  const f = midiHz(midi);
  const start = Math.max(0, Math.round(startSec * SR));
  const len = Math.min(N - start, Math.round(durSec * SR));
  const [gL, gR] = panGains(pan);
  let phase = (midi * 0.71) % TAU;
  for (let j = 0; j < len; j += 1) {
    const t = j / SR;
    const env = (1 - Math.exp(-t / 0.004)) * Math.exp(-t * 5.4);
    const wave =
      Math.sin(phase) +
      0.42 * Math.sin(2.006 * phase + 0.4) +
      0.19 * Math.sin(3.012 * phase + 0.9) +
      0.09 * Math.sin(4.02 * phase + 0.1) +
      0.04 * Math.sin(5.03 * phase);
    addSample(start + j, wave * env, gain, gL, gR);
    phase += (TAU * f) / SR;
  }
}

/** Horn-like lead: additive saw/brass blend with a gentle vibrato and legato envelope. */
function addHorn(midi, startSec, durSec, gain, pan = 0) {
  const f = midiHz(midi);
  const start = Math.max(0, Math.round(startSec * SR));
  const len = Math.min(N - start, Math.round(durSec * SR));
  const [gL, gR] = panGains(pan);
  let phase = 0.25;
  for (let j = 0; j < len; j += 1) {
    const t = j / SR;
    const attack = smooth(t / 0.08);
    const release = smooth((durSec - t) / 0.12);
    const env = attack * release * (0.86 + 0.14 * Math.sin(Math.PI * clamp(t / durSec)));
    const vibrato = 1 + 0.0032 * Math.sin(TAU * 4.7 * t + 0.6);
    const wave =
      Math.sin(phase) +
      0.42 * Math.sin(2 * phase + 0.2) +
      0.24 * Math.sin(3 * phase + 0.6) +
      0.13 * Math.sin(4 * phase + 0.1) +
      0.07 * Math.sin(5 * phase + 0.8) +
      0.035 * Math.sin(6 * phase + 0.3);
    addSample(start + j, wave * env, gain, gL, gR);
    phase += (TAU * f * vibrato) / SR;
  }
}

/** Synthesised drums (low taiko-style thump + toms + soft shakers). */
function addDrum(startSec, { kind = "low", gain = 0.16, pan = 0 } = {}) {
  const start = Math.max(0, Math.round(startSec * SR));
  const [gL, gR] = panGains(pan);
  let tail = 0;
  if (kind === "shaker") {
    const len = Math.min(N - start, Math.round(0.1 * SR));
    for (let j = 0; j < len; j += 1) {
      const t = j / SR;
      const n = rng() * 2 - 1;
      const hp = n - tail * 0.93;
      tail = n;
      const env = Math.exp(-t * 58) * (1 - Math.exp(-t / 0.001));
      addSample(start + j, hp * env, gain, gL, gR);
    }
    return;
  }
  const low = kind === "low";
  const f0 = low ? 78 : kind === "tom" ? 128 : 96;
  const f1 = low ? 43 : kind === "tom" ? 78 : 62;
  const decay = low ? 8.2 : kind === "tom" ? 11.5 : 12.5;
  const len = Math.min(N - start, Math.round((low ? 0.55 : 0.34) * SR));
  let phase = 0;
  let lp = 0;
  for (let j = 0; j < len; j += 1) {
    const t = j / SR;
    const f = f1 + (f0 - f1) * Math.exp(-t * 21);
    phase += (TAU * f) / SR;
    const body = Math.sin(phase) * Math.exp(-t * decay);
    const raw = rng() * 2 - 1;
    lp = lp * 0.82 + raw * 0.18;
    const skin = lp * Math.exp(-t * 38) * (low ? 0.22 : 0.36);
    addSample(start + j, body + skin, gain, gL, gR);
  }
}

// ── Arrange 24 bars: A (ambient) → B (theme, drums) → C (fuller, choir-like + low octave) ──
for (let bar = 0; bar < BARS; bar += 1) {
  const section = Math.floor(bar / BARS_PER_SECTION);
  const chord = D_MINOR[bar % BARS_PER_SECTION];
  const barStart = bar * BAR;

  // Pad + bass: start slightly early so bars crossfade rather than click.
  chord.pad.forEach((note, i) => {
    addPad(note, barStart - 0.06, BAR + 0.28, section === 0 ? 0.03 : 0.033, i % 2 === 0 ? -0.12 : 0.12, bar * 0.37 + i * 1.3);
  });
  addBass(chord.bass, barStart - 0.02, BAR + 0.06, 0.11);

  // Harp-like arpeggio on 8th notes.
  const arpGain = section === 0 ? 0.047 : section === 1 ? 0.057 : 0.064;
  chord.arp.forEach((note, i) => {
    addPluck(note, barStart + i * (BEAT / 2), 0.8, arpGain * (i === 0 ? 1.08 : 0.88), i % 2 === 0 ? -0.27 : 0.27);
  });

  // Drums.
  if (section === 0) {
    addDrum(barStart, { kind: "soft", gain: 0.095 });
    addDrum(barStart + 2.5 * BEAT, { kind: "soft", gain: 0.05 });
  } else {
    const heavy = section === 2 ? 1.12 : 1;
    addDrum(barStart, { kind: "low", gain: 0.19 * heavy });
    addDrum(barStart + 2 * BEAT, { kind: "low", gain: 0.11 * heavy });
    addDrum(barStart + 1.5 * BEAT, { kind: "tom", gain: 0.07 * heavy, pan: -0.18 });
    addDrum(barStart + 3.5 * BEAT, { kind: "tom", gain: 0.075 * heavy, pan: 0.16 });
    if (section === 2) {
      for (let e = 0; e < 8; e += 1) {
        addDrum(barStart + e * (BEAT / 2), { kind: "shaker", gain: e % 2 === 0 ? 0.017 : 0.026, pan: 0.25 });
      }
    }
  }

  // Main horn theme in B and C.
  if (section >= 1) {
    let beatPos = 0;
    for (const [note, beats] of THEME[bar % BARS_PER_SECTION]) {
      const start = barStart + beatPos * BEAT;
      const dur = beats * BEAT * 0.94;
      addHorn(note, start, dur, section === 2 ? 0.052 : 0.043, 0.03);
      if (section === 2) addHorn(note - 12, start, dur, 0.024, -0.12);
      beatPos += beats;
    }
  }
}

// Light stereo echo to glue the mix; no heavy reverb needed.
const d1 = Math.round(0.337 * SR);
for (let i = d1; i < N; i += 1) {
  L[i] += R[i - d1] * 0.105;
  R[i] += L[i - d1] * 0.105;
}
const d2 = Math.round(0.674 * SR);
for (let i = d2; i < N; i += 1) {
  L[i] += R[i - d2] * 0.045;
  R[i] += L[i - d2] * 0.045;
}

// Soft fades at the loop seam and peak normalisation.
const FADE_IN = Math.round(0.045 * SR);
const FADE_OUT = Math.round(0.28 * SR);
let peak = 0;
let rmsSum = 0;
for (let i = 0; i < N; i += 1) {
  let fade = 1;
  if (i < FADE_IN) fade = i / FADE_IN;
  else if (i >= N - FADE_OUT) fade = (N - 1 - i) / FADE_OUT;
  L[i] *= fade;
  R[i] *= fade;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  rmsSum += L[i] * L[i] + R[i] * R[i];
}
const normalise = peak > 0 ? 0.88 / peak : 1;
const L16 = new Int16Array(N);
const R16 = new Int16Array(N);
for (let i = 0; i < N; i += 1) {
  L[i] *= normalise;
  R[i] *= normalise;
  L16[i] = Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767)));
  R16[i] = Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767)));
}

// Encode stereo MP3 (112 kbps) with the pure-JS LAME fork.
const encoder = new Mp3Encoder(2, SR, 112);
const chunks = [];
const BLOCK = 1152;
for (let i = 0; i < N; i += BLOCK) {
  const l = L16.subarray(i, i + BLOCK);
  const r = R16.subarray(i, i + BLOCK);
  const buf = encoder.encodeBuffer(l, r);
  if (buf.length > 0) chunks.push(Buffer.from(buf));
}
const flushed = encoder.flush();
if (flushed.length > 0) chunks.push(Buffer.from(flushed));
await mkdir(path.dirname(outFile), { recursive: true });
const mp3 = Buffer.concat(chunks);
await writeFile(outFile, mp3);

const rmsDb = 20 * Math.log10(Math.sqrt(rmsSum / (2 * N)) * normalise + 1e-12);
console.log(JSON.stringify({
  file: path.relative(root, outFile),
  durationSeconds: Number(DURATION.toFixed(2)),
  sampleRate: SR,
  channels: 2,
  bitrateKbps: 112,
  bytes: mp3.length,
  sourcePeakBeforeNormalisation: Number(peak.toFixed(4)),
  rmsDbfs: Number(rmsDb.toFixed(2)),
  bars: BARS,
  bpm: BPM,
  note: "Original algorithmic composition, not a copy of any commercial or game soundtrack.",
}, null, 2));
