import { dotProduct, l2Normalize } from './l2-vector';
import defaultVoiceprintPresets from './voiceprint-presets.default.json';

export const VOICEPRINT_DIM = 64;
export const DEFAULT_VOICEPRINT_THRESHOLD = 0.875;

export type VoiceprintSeverity = 'block' | 'penalty';
export type VoiceprintEmbedder = 'dsp' | 'neural';

export interface VoiceprintAnchor {
  id: string;
  label: string;
  severity: VoiceprintSeverity;
  embedder?: VoiceprintEmbedder;
  embedding: Float32Array;
  sampleCount?: number;
  isPreset?: boolean;
  group?: string;
}

export interface VoiceprintPresetEntry {
  id: string;
  label: string;
  group: 'edge-tts' | 'short-video';
  defaultSeverity: VoiceprintSeverity;
  embedder: VoiceprintEmbedder;
  embedding: number[];
}

export interface VoiceprintPresetsPack {
  schemaVersion: number;
  updatedAt: string;
  presets: VoiceprintPresetEntry[];
}

export interface VoiceprintMatchResult {
  matched: boolean;
  score: number;
  matchedWindowCount: number;
  anchor?: VoiceprintAnchor;
}

const TARGET_SR = 16000;
const FRAME_SIZE = 512; // 32ms @ 16kHz
const HOP_SIZE = 256; // 16ms @ 16kHz
const HALF_BINS = FRAME_SIZE >> 1;
const NUM_MEL_FILTERS = 26;
const NUM_MFCC = 12; // C1..C12 (skip C0 loudness)
const MIN_VOICED_FRAMES_PER_WINDOW = 22; // ~0.35s of active speech

/**
 * In-place radix-2 Cooley-Tukey FFT (power-of-2 length).
 */
function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

interface MelBankCache {
  filters: Array<{ startBin: number; weights: Float32Array }>;
  dctCos: Float32Array[]; // [NUM_MFCC][NUM_MEL_FILTERS]
  hann: Float32Array;
  subBands: Array<{ startBin: number; endBin: number }>;
}

let cachedMelBank: MelBankCache | null = null;

function getMelBank(): MelBankCache {
  if (cachedMelBank) return cachedMelBank;

  const minMel = hzToMel(80);
  const maxMel = hzToMel(4000);
  const melPoints = new Float32Array(NUM_MEL_FILTERS + 2);
  for (let i = 0; i < melPoints.length; i++) {
    melPoints[i] = minMel + ((maxMel - minMel) * i) / (NUM_MEL_FILTERS + 1);
  }
  const binHz = TARGET_SR / FRAME_SIZE;
  const binPoints = new Int32Array(melPoints.length);
  for (let i = 0; i < melPoints.length; i++) {
    binPoints[i] = Math.max(
      1,
      Math.min(HALF_BINS - 1, Math.floor(melToHz(melPoints[i]) / binHz)),
    );
  }

  const filters: Array<{ startBin: number; weights: Float32Array }> = [];
  for (let m = 0; m < NUM_MEL_FILTERS; m++) {
    const left = binPoints[m];
    const center = Math.max(left + 1, binPoints[m + 1]);
    const right = Math.max(center + 1, binPoints[m + 2]);
    const len = Math.max(1, Math.min(HALF_BINS, right + 1) - left);
    const weights = new Float32Array(len);
    for (let b = 0; b < len; b++) {
      const k = left + b;
      if (k <= center) {
        weights[b] = (k - left) / Math.max(1, center - left);
      } else {
        weights[b] = Math.max(0, (right - k) / Math.max(1, right - center));
      }
    }
    filters.push({ startBin: left, weights });
  }

  // DCT-II basis for C1..C12 (skip C0)
  const dctCos: Float32Array[] = [];
  const scale = Math.sqrt(2 / NUM_MEL_FILTERS);
  for (let c = 1; c <= NUM_MFCC; c++) {
    const row = new Float32Array(NUM_MEL_FILTERS);
    for (let m = 0; m < NUM_MEL_FILTERS; m++) {
      row[m] = scale * Math.cos((Math.PI * c * (m + 0.5)) / NUM_MEL_FILTERS);
    }
    dctCos.push(row);
  }

  const hann = new Float32Array(FRAME_SIZE);
  for (let i = 0; i < FRAME_SIZE; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FRAME_SIZE - 1)));
  }

  // 12 log-spaced sub-bands across 120Hz..7200Hz for vocal timbre & vocoder sheen
  const subBands: Array<{ startBin: number; endBin: number }> = [];
  for (let b = 0; b < 12; b++) {
    const f0 = 120 * Math.pow(7200 / 120, b / 12);
    const f1 = 120 * Math.pow(7200 / 120, (b + 1) / 12);
    const startBin = Math.max(1, Math.floor(f0 / binHz));
    const endBin = Math.min(HALF_BINS - 1, Math.max(startBin + 1, Math.ceil(f1 / binHz)));
    subBands.push({ startBin, endBin });
  }

  cachedMelBank = { filters, dctCos, hann, subBands };
  return cachedMelBank;
}

/**
 * Resample mono PCM to 16kHz using simple box-averaging anti-alias filter when downsampling.
 */
export function resampleTo16k(pcm: Float32Array, sampleRate: number): Float32Array {
  if (sampleRate === TARGET_SR || pcm.length === 0) return pcm;
  const ratio = sampleRate / TARGET_SR;
  const dstLen = Math.max(1, Math.floor(pcm.length / ratio));
  const out = new Float32Array(dstLen);
  if (ratio > 1) {
    for (let i = 0; i < dstLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(pcm.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let k = start; k < end; k++) sum += pcm[k];
      out[i] = sum / (end - start);
    }
  } else {
    for (let i = 0; i < dstLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = pcm[Math.min(pcm.length - 1, idx)];
      const b = pcm[Math.min(pcm.length - 1, idx + 1)];
      out[i] = a + (b - a) * frac;
    }
  }
  return out;
}

/**
 * Estimate fundamental frequency F0 (Hz) for a single 32ms @ 16kHz frame via normalized
 * autocorrelation (NACF) over [73Hz, 320Hz]. Returns 0 if unvoiced/noisy.
 */
function estimateFramePitch(frame: Float32Array): number {
  const minLag = 50; // 320 Hz
  const maxLag = 220; // 72.7 Hz
  const n = frame.length;

  let energy0 = 0;
  for (let i = 0; i < n; i++) energy0 += frame[i] * frame[i];
  if (energy0 < 1e-5) return 0;

  let bestLag = 0;
  let bestCorr = 0;
  const corrs = new Float32Array(maxLag + 1);

  for (let lag = minLag; lag <= maxLag; lag++) {
    let dot = 0;
    let eA = 0;
    let eB = 0;
    const len = n - lag;
    for (let i = 0; i < len; i++) {
      const a = frame[i];
      const b = frame[i + lag];
      dot += a * b;
      eA += a * a;
      eB += b * b;
    }
    const denom = Math.sqrt(eA * eB) + 1e-8;
    const c = dot / denom;
    corrs[lag] = c;
    if (c > bestCorr) {
      bestCorr = c;
      bestLag = lag;
    }
  }

  // Require clear harmonic periodicity for voiced speech
  if (bestCorr < 0.45 || bestLag === 0) return 0;

  // Parabolic interpolation around peak lag
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = corrs[bestLag - 1];
    const y1 = corrs[bestLag];
    const y2 = corrs[bestLag + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-6) {
      refinedLag = bestLag + (y0 - y2) / denom;
    }
  }
  const f0 = TARGET_SR / refinedLag;
  return f0 >= 70 && f0 <= 330 ? f0 : 0;
}

/**
 * Compute a 64-dim speaker voiceprint embedding from a 16kHz PCM segment (~1.5s-5s).
 * Returns null if the segment does not contain enough active human speech frames.
 */
export function computeVoiceprintFrom16kSegment(segment: Float32Array): Float32Array | null {
  if (segment.length < FRAME_SIZE * 10) return null;

  const bank = getMelBank();
  const numFrames = Math.floor((segment.length - FRAME_SIZE) / HOP_SIZE) + 1;
  if (numFrames < MIN_VOICED_FRAMES_PER_WINDOW) return null;

  // First pass: estimate adaptive energy threshold for VAD
  const frameRms = new Float32Array(numFrames);
  let peakRms = 0;
  for (let f = 0; f < numFrames; f++) {
    const start = f * HOP_SIZE;
    let sumSq = 0;
    for (let i = 0; i < FRAME_SIZE; i++) {
      const s = segment[start + i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / FRAME_SIZE);
    frameRms[f] = rms;
    if (rms > peakRms) peakRms = rms;
  }
  if (peakRms < 0.012) return null;
  const vadRmsThreshold = Math.max(0.01, peakRms * 0.14);

  const re = new Float32Array(FRAME_SIZE);
  const im = new Float32Array(FRAME_SIZE);
  const power = new Float32Array(HALF_BINS);
  const rawFrame = new Float32Array(FRAME_SIZE);
  const melLog = new Float32Array(NUM_MEL_FILTERS);

  const binHz = TARGET_SR / FRAME_SIZE;
  const speechBinStart = Math.max(1, Math.floor(150 / binHz));
  const speechBinEnd = Math.min(HALF_BINS - 1, Math.ceil(3400 / binHz));
  const highBinStart = Math.max(1, Math.floor(3200 / binHz));
  const highBinEnd = Math.min(HALF_BINS - 1, Math.ceil(7200 / binHz));

  const mfccFrames: Float32Array[] = [];
  const subBandFrames: Float32Array[] = [];
  const f0Values: number[] = [];
  let totalSpeechFrames = 0;
  let sumCentroid = 0;
  let sumRolloff = 0;
  let sumFlatness = 0;
  let sumHighMidRatio = 0;

  for (let f = 0; f < numFrames; f++) {
    if (frameRms[f] < vadRmsThreshold) continue;

    const start = f * HOP_SIZE;
    // ZCR check to reject pure hiss/whoosh sound effects
    let zc = 0;
    let prev = segment[start];
    rawFrame[0] = prev;
    for (let i = 1; i < FRAME_SIZE; i++) {
      const curr = segment[start + i];
      rawFrame[i] = curr;
      if ((curr >= 0 && prev < 0) || (curr < 0 && prev >= 0)) zc++;
      prev = curr;
    }
    const zcr = zc / FRAME_SIZE;
    if (zcr > 0.38) continue;

    // Pre-emphasized windowed FFT for vocal tract / MFCC
    re[0] = rawFrame[0] * bank.hann[0];
    im[0] = 0;
    for (let i = 1; i < FRAME_SIZE; i++) {
      re[i] = (rawFrame[i] - 0.97 * rawFrame[i - 1]) * bank.hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);

    let totalPower = 0;
    let speechPower = 0;
    let highPower = 0;
    let weightedFreq = 0;
    let logPowerSum = 0;

    for (let k = 1; k < HALF_BINS; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      power[k] = p;
      totalPower += p;
      if (k >= speechBinStart && k <= speechBinEnd) speechPower += p;
      if (k >= highBinStart && k <= highBinEnd) highPower += p;
      weightedFreq += k * binHz * p;
      logPowerSum += Math.log(p + 1e-12);
    }
    if (totalPower < 1e-9) continue;

    const speechRatio = speechPower / totalPower;
    // Gate out pure sub-bass thumps or non-vocal high-frequency sound effects
    if (speechRatio < 0.5) continue;

    totalSpeechFrames++;

    // Spectral centroid, 85% rolloff, flatness, high/speech ratio
    sumCentroid += weightedFreq / totalPower / 4000;
    let cumP = 0;
    const targetP = totalPower * 0.85;
    let rolloffHz = 4000;
    for (let k = 1; k < HALF_BINS; k++) {
      cumP += power[k];
      if (cumP >= targetP) {
        rolloffHz = k * binHz;
        break;
      }
    }
    sumRolloff += rolloffHz / 8000;
    const geoMean = Math.exp(logPowerSum / (HALF_BINS - 1));
    const arithMean = totalPower / (HALF_BINS - 1);
    sumFlatness += Math.min(1, geoMean / (arithMean + 1e-12));
    sumHighMidRatio += Math.log10((highPower + 1e-9) / (speechPower + 1e-9) + 1e-4);

    // Mel filterbank log energies -> MFCC C1..C12
    for (let m = 0; m < NUM_MEL_FILTERS; m++) {
      const { startBin, weights } = bank.filters[m];
      let e = 0;
      for (let b = 0; b < weights.length; b++) {
        e += power[startBin + b] * weights[b];
      }
      melLog[m] = Math.log(e + 1e-10);
    }
    const mfcc = new Float32Array(NUM_MFCC);
    for (let c = 0; c < NUM_MFCC; c++) {
      const basis = bank.dctCos[c];
      let sum = 0;
      for (let m = 0; m < NUM_MEL_FILTERS; m++) {
        sum += melLog[m] * basis[m];
      }
      mfcc[c] = sum;
    }
    mfccFrames.push(mfcc);

    // 12 sub-band relative log energies
    const sb = new Float32Array(12);
    let sbMean = 0;
    for (let b = 0; b < 12; b++) {
      const { startBin, endBin } = bank.subBands[b];
      let e = 0;
      for (let k = startBin; k < endBin; k++) e += power[k];
      const val = Math.log(e / Math.max(1, endBin - startBin) + 1e-10);
      sb[b] = val;
      sbMean += val;
    }
    sbMean /= 12;
    for (let b = 0; b < 12; b++) sb[b] -= sbMean;
    subBandFrames.push(sb);

    // Pitch F0 estimation on raw frame
    const f0 = estimateFramePitch(rawFrame);
    if (f0 > 0) f0Values.push(f0);
  }

  if (totalSpeechFrames < MIN_VOICED_FRAMES_PER_WINDOW || f0Values.length < 8) {
    return null;
  }

  const out = new Float32Array(VOICEPRINT_DIM);
  const n = mfccFrames.length;

  // 1. Dims 0..11: Mean MFCC (vocal tract shape)
  const mfccMean = new Float32Array(NUM_MFCC);
  for (const v of mfccFrames) {
    for (let c = 0; c < NUM_MFCC; c++) mfccMean[c] += v[c];
  }
  let meanOfMfccMean = 0;
  for (let c = 0; c < NUM_MFCC; c++) {
    mfccMean[c] /= n;
    meanOfMfccMean += mfccMean[c];
  }
  meanOfMfccMean /= NUM_MFCC;
  for (let c = 0; c < NUM_MFCC; c++) {
    // Attenuate C1 (global spectral tilt shared by all human speech) to sharpen speaker separation.
    const w = c === 0 ? 0.18 : 0.48;
    out[c] = (mfccMean[c] - meanOfMfccMean) * w;
  }

  // 2. Dims 12..23: Std MFCC (centered)
  const mfccStd = new Float32Array(NUM_MFCC);
  let meanStd = 0;
  for (let c = 0; c < NUM_MFCC; c++) {
    let vs = 0;
    for (const v of mfccFrames) {
      const d = v[c] - mfccMean[c];
      vs += d * d;
    }
    mfccStd[c] = Math.sqrt(vs / n);
    meanStd += mfccStd[c];
  }
  meanStd /= NUM_MFCC;
  for (let c = 0; c < NUM_MFCC; c++) {
    out[12 + c] = (mfccStd[c] - meanStd) * 0.45;
  }

  // 3. Dims 24..35: Delta-MFCC Std (articulation speed / TTS smoothness)
  if (n > 2) {
    const dStd = new Float32Array(NUM_MFCC);
    let meanDStd = 0;
    for (let c = 0; c < NUM_MFCC; c++) {
      let vs = 0;
      for (let t = 1; t < n - 1; t++) {
        const d = (mfccFrames[t + 1][c] - mfccFrames[t - 1][c]) * 0.5;
        vs += d * d;
      }
      dStd[c] = Math.sqrt(vs / (n - 2));
      meanDStd += dStd[c];
    }
    meanDStd /= NUM_MFCC;
    for (let c = 0; c < NUM_MFCC; c++) {
      out[24 + c] = (dStd[c] - meanDStd) * 0.55;
    }
  }

  // 4. Dims 36..47: F0 pitch distribution (8-bin soft semitone histogram + 4 summary stats)
  // Semitones relative to 75 Hz spanning [0, 26] (~75Hz..336Hz)
  const semitones = f0Values.map((f) => 12 * Math.log2(f / 75));
  semitones.sort((a, b) => a - b);
  const pitchBins = new Float32Array(8);
  for (const st of semitones) {
    const pos = Math.max(0, Math.min(7.999, (st / 26) * 8));
    const lo = Math.floor(pos);
    const frac = pos - lo;
    pitchBins[lo] += 1 - frac;
    if (lo + 1 < 8) pitchBins[lo + 1] += frac;
  }
  const f0Count = semitones.length;
  for (let b = 0; b < 8; b++) {
    pitchBins[b] /= f0Count;
    // Center around uniform 1/8 = 0.125 and boost pitch identity weight
    out[36 + b] = (pitchBins[b] - 0.125) * 5.6;
  }

  const medianSt = semitones[Math.floor(f0Count * 0.5)];
  const q25 = semitones[Math.floor(f0Count * 0.25)];
  const q75 = semitones[Math.floor(f0Count * 0.75)];
  let stSum = 0;
  for (const st of semitones) stSum += st;
  const stMean = stSum / f0Count;
  let stVar = 0;
  for (const st of semitones) stVar += (st - stMean) * (st - stMean);
  const stStd = Math.sqrt(stVar / f0Count);

  out[44] = ((medianSt - 12) / 8) * 1.4; // Low male (<0) vs high female (>0)
  out[45] = ((q75 - q25 - 3.0) / 3.0) * 0.7; // Pitch IQR (TTS tends to be narrower)
  out[46] = ((stStd - 2.5) / 2.5) * 0.7;
  out[47] = (f0Count / totalSpeechFrames - 0.55) * 1.1; // Voiced ratio

  // 5. Dims 48..59: 12-band vocal spectral envelope (centered)
  for (let b = 0; b < 12; b++) {
    let sum = 0;
    for (const sb of subBandFrames) sum += sb[b];
    out[48 + b] = (sum / n) * 0.35;
  }

  // 6. Dims 60..63: Global spectral shape stats
  out[60] = (sumCentroid / totalSpeechFrames - 0.4) * 1.4;
  out[61] = (sumRolloff / totalSpeechFrames - 0.45) * 1.4;
  out[62] = (sumFlatness / totalSpeechFrames - 0.15) * 1.6;
  out[63] = (sumHighMidRatio / totalSpeechFrames + 1.2) * 0.7;

  return l2Normalize(out);
}

/**
 * Extract overlapping 2.2s sliding-window voiceprints from decoded mono PCM.
 * Using short windows (2.2s, hop 1.1s) ensures alternating dual-speaker dialogues
 * (e.g., male questioner + female narrator) produce clean single-speaker windows.
 */
export function extractVoiceprintWindows(
  pcm: Float32Array,
  sampleRate: number,
  maxWindows = 12,
): Float32Array[] {
  const pcm16k = resampleTo16k(pcm, sampleRate);
  const winLen = Math.floor(2.2 * TARGET_SR);
  const hopLen = Math.floor(1.1 * TARGET_SR);

  if (pcm16k.length < Math.floor(1.0 * TARGET_SR)) return [];

  // Short clip (< 2.4s): compute a single window directly
  if (pcm16k.length <= Math.floor(2.4 * TARGET_SR)) {
    const single = computeVoiceprintFrom16kSegment(pcm16k);
    return single ? [single] : [];
  }

  const windows: Float32Array[] = [];
  for (let start = 0; start + winLen <= pcm16k.length && windows.length < maxWindows; start += hopLen) {
    const slice = pcm16k.subarray(start, start + winLen);
    const vp = computeVoiceprintFrom16kSegment(slice);
    if (vp) windows.push(vp);
  }
  return windows;
}

/**
 * Compute a representative centroid embedding from multiple voiceprint windows
 * (used when the user clicks "Remember this AI voice" on a 3-4s recording).
 */
export function computeVoiceprintCentroid(windows: Float32Array[]): Float32Array | null {
  if (windows.length === 0) return null;
  if (windows.length === 1) return l2Normalize(windows[0]);
  const acc = new Float32Array(VOICEPRINT_DIM);
  for (const w of windows) {
    for (let i = 0; i < VOICEPRINT_DIM; i++) acc[i] += w[i];
  }
  return l2Normalize(acc);
}

/**
 * Merge a new voiceprint sample into an existing centroid using sampleCount weighting.
 */
export function mergeVoiceprintCentroid(
  existing: Float32Array,
  existingCount: number,
  incoming: Float32Array,
): Float32Array {
  const weight = Math.max(1, Math.min(8, existingCount));
  const out = new Float32Array(VOICEPRINT_DIM);
  for (let i = 0; i < VOICEPRINT_DIM; i++) {
    out[i] = existing[i] * weight + incoming[i];
  }
  return l2Normalize(out);
}

/**
 * Match a set of sliding-window voiceprints against a voiceprint bank.
 * Uses Top-2 consensus (or single-window strong match) so dual-speaker videos
 * still reliably trigger if either speaker matches a blocked AI voice.
 */
export function matchVoiceprintWindows(
  windows: Float32Array[],
  bank: VoiceprintAnchor[],
  threshold = DEFAULT_VOICEPRINT_THRESHOLD,
  embedder: VoiceprintEmbedder = 'dsp',
): VoiceprintMatchResult {
  if (windows.length === 0 || bank.length === 0) {
    return { matched: false, score: 0, matchedWindowCount: 0 };
  }

  let bestScore = 0;
  let bestMatchedWindows = 0;
  let bestAnchor: VoiceprintAnchor | undefined;
  let bestMatched = false;

  for (const anchor of bank) {
    if ((anchor.embedder ?? 'dsp') !== embedder) continue;
    const sims: number[] = [];
    let hitCount = 0;
    for (const w of windows) {
      const sim = dotProduct(w, anchor.embedding);
      sims.push(sim);
      if (sim >= threshold) hitCount++;
    }
    sims.sort((a, b) => b - a);
    const top1 = sims[0] ?? 0;
    const top2 = sims[1] ?? top1;

    const score = windows.length >= 2 ? 0.6 * top1 + 0.4 * top2 : top1;
    const matched =
      windows.length >= 2
        ? hitCount >= 2 || top1 >= threshold + 0.06
        : top1 >= threshold + 0.03;

    // Prefer matched anchors over unmatched, and higher score on ties
    if (
      (matched && !bestMatched) ||
      (matched === bestMatched && score > bestScore)
    ) {
      bestMatched = matched;
      bestScore = score;
      bestMatchedWindows = hitCount;
      bestAnchor = anchor;
    }
  }

  return {
    matched: bestMatched,
    score: Number(bestScore.toFixed(4)),
    matchedWindowCount: bestMatchedWindows,
    anchor: bestAnchor,
  };
}

export interface SpeechMusicAnalysis {
  /** 0..1 overall speech-dominance confidence (Scheirer & Slaney 1997 features). */
  speechScore: number;
  /** 0..1 energy modulation concentration in the 2.5-6 Hz human syllabic band. */
  mod4HzRatio: number;
  /** 0..1 fraction of frames below 50% mean RMS (speech pauses / breaths). */
  lowEnergyRatio: number;
  /** Standard deviation of active-frame zero-crossing rate (unvoiced/voiced contrast). */
  zcrStd: number;
  /** True when audio is predominantly speech rather than continuous BGM/music. */
  isSpeechDominant: boolean;
}

/**
 * Speech/Music Discriminator (SMD) based on Scheirer & Slaney (1997, IEEE ICASSP)
 * and Saunders (1996): combines 4 Hz syllabic modulation energy, low-energy pause ratio,
 * and active-frame ZCR standard deviation (< 2ms, zero ML model).
 */
export function analyzeSpeechVsMusic(
  pcm: Float32Array,
  sampleRate: number,
): SpeechMusicAnalysis {
  const pcm16k = resampleTo16k(pcm, sampleRate);
  const numFrames = Math.floor((pcm16k.length - FRAME_SIZE) / HOP_SIZE) + 1;
  if (numFrames < 24) {
    return {
      speechScore: 0.5,
      mod4HzRatio: 0,
      lowEnergyRatio: 0,
      zcrStd: 0,
      isSpeechDominant: false,
    };
  }

  const rmsArr = new Float32Array(numFrames);
  const zcrArr = new Float32Array(numFrames);
  let rmsSum = 0;
  let peakRms = 0;

  for (let f = 0; f < numFrames; f++) {
    const start = f * HOP_SIZE;
    let sumSq = 0;
    let zc = 0;
    let prev = pcm16k[start];
    sumSq += prev * prev;
    for (let i = 1; i < FRAME_SIZE; i++) {
      const curr = pcm16k[start + i];
      sumSq += curr * curr;
      if ((curr >= 0 && prev < 0) || (curr < 0 && prev >= 0)) zc++;
      prev = curr;
    }
    const rms = Math.sqrt(sumSq / FRAME_SIZE);
    rmsArr[f] = rms;
    zcrArr[f] = zc / FRAME_SIZE;
    rmsSum += rms;
    if (rms > peakRms) peakRms = rms;
  }

  const meanRms = rmsSum / numFrames;
  if (peakRms < 0.008 || meanRms < 1e-5) {
    return {
      speechScore: 0,
      mod4HzRatio: 0,
      lowEnergyRatio: 1,
      zcrStd: 0,
      isSpeechDominant: false,
    };
  }

  // 1. Low-energy frame ratio (frames < 50% of mean RMS: pauses between words/sentences).
  const lowThresh = meanRms * 0.5;
  let lowCount = 0;
  const activeZcrs: number[] = [];
  const activeThresh = Math.max(0.008, peakRms * 0.12);
  for (let f = 0; f < numFrames; f++) {
    if (rmsArr[f] < lowThresh) lowCount++;
    if (rmsArr[f] >= activeThresh) activeZcrs.push(zcrArr[f]);
  }
  const lowEnergyRatio = lowCount / numFrames;

  // 2. ZCR standard deviation on active frames (voiced vowels vs unvoiced fricatives).
  let zcrStd = 0;
  if (activeZcrs.length >= 10) {
    let zMean = 0;
    for (const z of activeZcrs) zMean += z;
    zMean /= activeZcrs.length;
    let zVar = 0;
    for (const z of activeZcrs) {
      const d = z - zMean;
      zVar += d * d;
    }
    zcrStd = Math.sqrt(zVar / activeZcrs.length);
  }

  // 3. 4 Hz syllabic modulation energy ratio (2.5-6.0 Hz vs 0.5-15 Hz envelope spectrum).
  const frameRate = TARGET_SR / HOP_SIZE; // 62.5 Hz
  const envLen = Math.min(numFrames, 512); // up to ~8.2s
  const env = new Float32Array(envLen);
  let envMean = 0;
  for (let i = 0; i < envLen; i++) envMean += rmsArr[i];
  envMean /= envLen;
  for (let i = 0; i < envLen; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (envLen - 1)));
    env[i] = (rmsArr[i] - envMean) * w;
  }

  let syllabicPower = 0;
  let totalModPower = 0;
  const minK = Math.max(1, Math.floor((0.5 * envLen) / frameRate));
  const maxK = Math.min(Math.floor(envLen / 2), Math.ceil((15.0 * envLen) / frameRate));
  for (let k = minK; k <= maxK; k++) {
    const freqHz = (k * frameRate) / envLen;
    let re = 0;
    let im = 0;
    const step = (-2 * Math.PI * k) / envLen;
    for (let t = 0; t < envLen; t++) {
      const ang = step * t;
      re += env[t] * Math.cos(ang);
      im += env[t] * Math.sin(ang);
    }
    const p = re * re + im * im;
    totalModPower += p;
    if (freqHz >= 2.5 && freqHz <= 6.0) {
      syllabicPower += p;
    }
  }
  const mod4HzRatio = totalModPower > 1e-9 ? syllabicPower / totalModPower : 0;

  // Normalize each feature to [0, 1] using Scheirer & Slaney (1997) empirical speech/music ranges.
  const normMod = Math.max(0, Math.min(1, (mod4HzRatio - 0.16) / 0.28));
  const normLow = Math.max(0, Math.min(1, (lowEnergyRatio - 0.1) / 0.28));
  const normZcr = Math.max(0, Math.min(1, (zcrStd - 0.03) / 0.065));

  const speechScore = Number((0.35 * normMod + 0.35 * normLow + 0.3 * normZcr).toFixed(3));
  return {
    speechScore,
    mod4HzRatio: Number(mod4HzRatio.toFixed(3)),
    lowEnergyRatio: Number(lowEnergyRatio.toFixed(3)),
    zcrStd: Number(zcrStd.toFixed(4)),
    isSpeechDominant: speechScore >= 0.56,
  };
}

/**
 * Load built-in preset AI voiceprint anchors (Edge-TTS + popular short-video narrators).
 */
export function loadBuiltinVoiceprintPresets(
  overrides?: Record<string, 'block' | 'penalty' | 'off'>,
): VoiceprintAnchor[] {
  const pack = defaultVoiceprintPresets as VoiceprintPresetsPack;
  const out: VoiceprintAnchor[] = [];
  for (const p of pack.presets ?? []) {
    if (!Array.isArray(p.embedding) || p.embedding.length !== VOICEPRINT_DIM) continue;
    const override = overrides?.[p.id];
    if (override === 'off') continue;
    const severity: VoiceprintSeverity =
      override === 'block' || override === 'penalty' ? override : p.defaultSeverity;
    out.push({
      id: p.id,
      label: p.label,
      severity,
      embedder: p.embedder,
      embedding: l2Normalize(new Float32Array(p.embedding)),
      isPreset: true,
      group: p.group,
    });
  }
  return out;
}
