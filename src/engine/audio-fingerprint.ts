import { dotProduct, l2Normalize } from './l2-vector';
import { analyzeSpeechVsMusic, extractVoiceprintWindows } from './voiceprint';

export const BGM_FINGERPRINT_DIM = 64;
export const DEFAULT_BGM_MATCH_THRESHOLD = 0.88;
export const DEFAULT_CLAP_MATCH_THRESHOLD = 0.78;

export type BgmSeverity = 'block' | 'penalty';
export type BgmEmbedderMode = 'dsp' | 'clap';

export interface BgmFingerprintAnchor {
  id: string;
  label: string;
  severity: BgmSeverity;
  embedder?: BgmEmbedderMode;
  embedding: Float32Array;
}

export interface BgmMatchResult {
  matched: boolean;
  score: number;
  anchor?: BgmFingerprintAnchor;
}

export interface AudioStyleAnalysis {
  /** 0..1 pounding bass beat strength (107-150 BPM EDM / 土嗨 remix). */
  bassBeatScore: number;
  /** 0..1 short-period spectral autocorrelation (0.56s-2.4s repetitive meme loop). */
  loopScore: number;
  /** True when the 4s clip is mostly calm human speech without heavy BGM. */
  isLikelySpeechOnly: boolean;
  /** 0..1 Scheirer-Slaney speech-vs-music score (4Hz modulation + pause ratio + ZCR std). */
  speechScore?: number;
  /** True when physical style strongly indicates annoying heavy bass remix or meme loop. */
  hardDisgust: boolean;
  /** Human-readable physical style tags. */
  flags: string[];
}

export interface CapturedAudioSample {
  fingerprint: Float32Array;
  style: AudioStyleAnalysis;
  /** Optional 48kHz mono PCM quantized to Int16 for local CLAP semantic audio inference. */
  pcmInt16?: number[];
  /** Sliding-window 64-dim speaker voiceprint vectors (2.2s windows) extracted from voiced speech. */
  voiceWindows?: number[][];
}

/**
 * Curated list of heavily overused Bilibili/Douyin marketing & slop BGM titles.
 * Treated as a soft low-taste penalty signal rather than an unconditional ban.
 */
export const OVERUSED_BGM_TITLES: readonly string[] = [
  'sold out',
  'the spectre',
  'faded',
  'monody',
  'astronomia',
  'coffin dance',
  'sunburst',
  'nevada',
  'unstoppable',
  'star sky',
  'victory',
  'china-x',
  'intro (the xx)',
  '悬疑',
  '成功学',
];

export function matchOverusedBgmTitle(rawTitle: string | null | undefined): string | null {
  const lower = rawTitle?.trim().toLowerCase();
  if (!lower) return null;
  for (const kw of OVERUSED_BGM_TITLES) {
    if (lower.includes(kw)) return kw;
  }
  return null;
}

const NUM_BANDS = 16;
const MIN_FREQ_HZ = 60;
const MAX_FREQ_HZ = 6000;

function buildBandEdges(sampleRate: number, fftSize: number): Array<{
  startBin: number;
  endBin: number;
  weight: number;
  centerHz: number;
}> {
  const nyquist = sampleRate / 2;
  const binCount = fftSize / 2;
  const binHz = nyquist / binCount;
  const edges: Array<{ startBin: number; endBin: number; weight: number; centerHz: number }> = [];

  for (let b = 0; b < NUM_BANDS; b++) {
    const f0 = MIN_FREQ_HZ * Math.pow(MAX_FREQ_HZ / MIN_FREQ_HZ, b / NUM_BANDS);
    const f1 = MIN_FREQ_HZ * Math.pow(MAX_FREQ_HZ / MIN_FREQ_HZ, (b + 1) / NUM_BANDS);
    const centerHz = (f0 + f1) / 2;
    const startBin = Math.max(1, Math.floor(f0 / binHz));
    const endBin = Math.min(binCount - 1, Math.max(startBin + 1, Math.ceil(f1 / binHz)));
    // De-emphasize primary human speech formants (300-850 Hz) to stay robust against voiceover.
    const weight = centerHz >= 300 && centerHz <= 850 ? 0.65 : 1.2;
    edges.push({ startBin, endBin, weight, centerHz });
  }

  return edges;
}

function extractFrameBands(
  frames: Float32Array[],
  sampleRate: number,
  fftSize: number,
): {
  rawBands: Float32Array[];
  normBands: Float32Array[];
  edges: ReturnType<typeof buildBandEdges>;
} {
  const edges = buildBandEdges(sampleRate, fftSize);
  const rawBands: Float32Array[] = [];
  const normBands: Float32Array[] = [];

  for (const frame of frames) {
    const raw = new Float32Array(NUM_BANDS);
    const weighted = new Float32Array(NUM_BANDS);
    let meanWeighted = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const { startBin, endBin, weight } = edges[b];
      let sum = 0;
      let count = 0;
      for (let i = startBin; i < endBin && i < frame.length; i++) {
        const db = Number.isFinite(frame[i]) ? Math.max(-100, Math.min(0, frame[i])) : -100;
        sum += db;
        count += 1;
      }
      const avgLinear = count > 0 ? (sum / count + 100) / 100 : 0;
      raw[b] = avgLinear;
      weighted[b] = avgLinear * weight;
      meanWeighted += weighted[b];
    }
    meanWeighted /= NUM_BANDS;
    if (meanWeighted < 0.08) continue;

    for (let b = 0; b < NUM_BANDS; b++) {
      weighted[b] = weighted[b] / (meanWeighted + 1e-4);
    }
    rawBands.push(raw);
    normBands.push(weighted);
  }

  return { rawBands, normBands, edges };
}

/**
 * Audio L1 physical style detector (zero ML model, < 3ms):
 * detects pounding 110-155 BPM bass beats (土嗨 remix) and short-period repetitive meme loops,
 * while gating out calm human speech.
 */
export function analyzeAudioStyle(
  frames: Float32Array[],
  sampleRate = 48000,
  fftSize = 2048,
): AudioStyleAnalysis {
  const { rawBands, edges } = extractFrameBands(frames, sampleRate, fftSize);
  const n = rawBands.length;
  if (n < 12) {
    return {
      bassBeatScore: 0,
      loopScore: 0,
      isLikelySpeechOnly: true,
      hardDisgust: false,
      flags: [],
    };
  }

  // 1. Sub-band dominance for speech gating + bass envelope extraction.
  const bassEnv = new Float32Array(n);
  let bassAvg = 0;
  let speechAvg = 0;
  let highAvg = 0;

  for (let t = 0; t < n; t++) {
    let bSum = 0;
    let bCnt = 0;
    let sSum = 0;
    let sCnt = 0;
    let hSum = 0;
    let hCnt = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const hz = edges[b].centerHz;
      const val = rawBands[t][b];
      if (hz <= 170) {
        bSum += val;
        bCnt += 1;
      } else if (hz >= 300 && hz <= 900) {
        sSum += val;
        sCnt += 1;
      } else if (hz >= 2200) {
        hSum += val;
        hCnt += 1;
      }
    }
    const bVal = bCnt > 0 ? bSum / bCnt : 0;
    bassEnv[t] = bVal;
    bassAvg += bVal;
    speechAvg += sCnt > 0 ? sSum / sCnt : 0;
    highAvg += hCnt > 0 ? hSum / hCnt : 0;
  }
  bassAvg /= n;
  speechAvg /= n;
  highAvg /= n;

  // 2. Bass beat pulse score: combine bass presence, pulse variance, and 107-150 BPM lag correlation (lags 5..7 @ 80ms).
  let bassVar = 0;
  for (let t = 0; t < n; t++) {
    const d = bassEnv[t] - bassAvg;
    bassVar += d * d;
  }
  const bassVariance = bassVar / n;
  const bassStd = Math.sqrt(bassVariance);
  let maxBeatCorr = 0;
  if (bassStd > 0.025) {
    for (let lag = 5; lag <= 7 && lag < n - 4; lag++) {
      let cov = 0;
      const len = n - lag;
      for (let t = 0; t < len; t++) {
        cov += (bassEnv[t] - bassAvg) * (bassEnv[t + lag] - bassAvg);
      }
      const corr = cov / (len * bassVariance + 1e-6);
      if (corr > maxBeatCorr) maxBeatCorr = corr;
    }
  }
  // Bass must be genuinely strong relative to mid speech + have rhythmic pulse.
  const bassPresence = Math.min(1, Math.max(0, (bassAvg - 0.35) / 0.35));
  const pulseStrength = Math.min(1, bassStd / 0.09);
  const bassBeatScore = Number(
    Math.min(1, bassPresence * (0.45 * pulseStrength + 0.55 * Math.max(0, maxBeatCorr))).toFixed(3),
  );

  // 3. Short-period meme loop score: require a TRUE periodic peak (correlation must dip
  //    mid-cycle and rise back up at the repeat period) so steady ambient/cinematic intros
  //    (e.g. slow dramatic build-ups) never false-positive as repetitive meme loops.
  const meanBand = new Float32Array(NUM_BANDS);
  for (let t = 0; t < n; t++) {
    for (let b = 0; b < NUM_BANDS; b++) meanBand[b] += rawBands[t][b];
  }
  for (let b = 0; b < NUM_BANDS; b++) meanBand[b] /= n;

  const centeredFrames = rawBands.map((v) => {
    const c = new Float32Array(NUM_BANDS);
    for (let b = 0; b < NUM_BANDS; b++) c[b] = v[b] - meanBand[b];
    return l2Normalize(c);
  });

  const maxLag = Math.min(28, Math.floor(n / 2));
  const lagCorrs = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sumSim = 0;
    const count = n - lag;
    for (let t = 0; t < count; t++) {
      sumSim += dotProduct(centeredFrames[t], centeredFrames[t + lag]);
    }
    lagCorrs[lag] = sumSim / count;
  }

  let maxLoopCorr = 0;
  for (let lag = 7; lag <= maxLag; lag++) {
    const corr = lagCorrs[lag];
    if (corr <= maxLoopCorr) continue;
    // Check that correlation dipped meaningfully between lag 2 and lag - 2 (true oscillation/repeat).
    let minBetween = 1;
    for (let k = 2; k <= lag - 2; k++) {
      if (lagCorrs[k] < minBetween) minBetween = lagCorrs[k];
    }
    if (corr - minBetween >= 0.35) {
      maxLoopCorr = corr;
    }
  }
  const loopScore = Number(Math.max(0, Math.min(1, maxLoopCorr)).toFixed(3));

  const isLikelySpeechOnly =
    speechAvg > bassAvg * 1.15 &&
    speechAvg > highAvg * 1.1 &&
    bassBeatScore < 0.35 &&
    loopScore < 0.65;

  const flags: string[] = [];
  if (!isLikelySpeechOnly && bassBeatScore >= 0.82) flags.push('土嗨重鼓点');
  if (!isLikelySpeechOnly && loopScore >= 0.85) flags.push('洗脑重复循环');

  return {
    bassBeatScore,
    loopScore,
    isLikelySpeechOnly,
    hardDisgust: flags.length > 0,
    flags,
  };
}

/**
 * Convert a sequence of FFT dB magnitude frames into a volume-invariant 64-dim
 * L2-normalized BGM acoustic fingerprint.
 */
export function computeBgmFingerprint(
  frames: Float32Array[],
  sampleRate = 48000,
  fftSize = 2048,
): Float32Array {
  const out = new Float32Array(BGM_FINGERPRINT_DIM);
  if (frames.length === 0) return out;

  const { normBands: frameBandEnergies } = extractFrameBands(frames, sampleRate, fftSize);
  const n = frameBandEnergies.length;
  if (n === 0) return out;

  // 1. Dims 0..15: Mean-centered sub-band energy (signed timbre shape — avoids positive-orthant cosine inflation).
  const mean = new Float32Array(NUM_BANDS);
  for (const v of frameBandEnergies) {
    for (let b = 0; b < NUM_BANDS; b++) mean[b] += v[b];
  }
  let meanOfMean = 0;
  for (let b = 0; b < NUM_BANDS; b++) {
    mean[b] /= n;
    meanOfMean += mean[b];
  }
  meanOfMean /= NUM_BANDS;
  for (let b = 0; b < NUM_BANDS; b++) {
    out[b] = (mean[b] - meanOfMean) * 2.5;
  }

  // 2. Dims 16..31: Mean-centered sub-band standard deviation (dynamic modulation / rhythm).
  const stds = new Float32Array(NUM_BANDS);
  let meanStd = 0;
  for (let b = 0; b < NUM_BANDS; b++) {
    let varSum = 0;
    for (const v of frameBandEnergies) {
      const diff = v[b] - mean[b];
      varSum += diff * diff;
    }
    stds[b] = Math.sqrt(varSum / n);
    meanStd += stds[b];
  }
  meanStd /= NUM_BANDS;
  for (let b = 0; b < NUM_BANDS; b++) {
    out[16 + b] = (stds[b] - meanStd) * 2.2;
  }

  // 3. Dims 32..47: Mean-centered positive spectral flux per band (onset/beat texture).
  if (n > 1) {
    const fluxes = new Float32Array(NUM_BANDS);
    for (let t = 1; t < n; t++) {
      const prev = frameBandEnergies[t - 1];
      const curr = frameBandEnergies[t];
      for (let b = 0; b < NUM_BANDS; b++) {
        const flux = curr[b] - prev[b];
        if (flux > 0) fluxes[b] += flux;
      }
    }
    let meanFlux = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      fluxes[b] /= n - 1;
      meanFlux += fluxes[b];
    }
    meanFlux /= NUM_BANDS;
    for (let b = 0; b < NUM_BANDS; b++) {
      out[32 + b] = (fluxes[b] - meanFlux) * 2.4;
    }
  }

  // 4. Dims 48..63: Inter-band spectral contrast (harmonic slope).
  for (let b = 0; b < NUM_BANDS; b++) {
    const next = mean[(b + 1) % NUM_BANDS];
    out[48 + b] = (next - mean[b]) * 1.8;
  }

  return l2Normalize(out);
}

export function matchBgmFingerprint(
  probe: Float32Array,
  bank: BgmFingerprintAnchor[],
  threshold = DEFAULT_BGM_MATCH_THRESHOLD,
  embedder: BgmEmbedderMode = 'dsp',
): BgmMatchResult {
  let bestScore = 0;
  let bestAnchor: BgmFingerprintAnchor | undefined;

  for (const anchor of bank) {
    if ((anchor.embedder ?? 'dsp') !== embedder) continue;
    const sim = dotProduct(probe, anchor.embedding);
    if (sim > bestScore) {
      bestScore = sim;
      bestAnchor = anchor;
    }
  }

  return {
    matched: bestScore >= threshold,
    score: Number(bestScore.toFixed(4)),
    anchor: bestAnchor,
  };
}

interface AttachedAudioTap {
  ctx: AudioContext;
  source: AudioNode;
  analyser: AnalyserNode;
  mode: 'stream' | 'element';
  stream?: MediaStream;
  outputGain?: GainNode;
}

const videoTapMap = new WeakMap<HTMLVideoElement, AttachedAudioTap>();

/**
 * Recursively discover all <video> elements in the given root (Document, ShadowRoot,
 * or specific card Element) and any nested open Shadow Roots.
 */
export function findAllVideos(
  root: Document | ShadowRoot | Element = document,
): HTMLVideoElement[] {
  const results: HTMLVideoElement[] = [];
  const seen = new Set<HTMLVideoElement>();
  const visitedRoots = new Set<Document | ShadowRoot | Element>();

  const walk = (node: Document | ShadowRoot | Element, depth: number) => {
    if (depth > 6 || visitedRoots.has(node)) return;
    visitedRoots.add(node);
    if (node instanceof HTMLVideoElement && !seen.has(node)) {
      seen.add(node);
      results.push(node);
    }
    const videos = node.querySelectorAll<HTMLVideoElement>('video');
    for (const v of videos) {
      if (!seen.has(v)) {
        seen.add(v);
        results.push(v);
      }
    }
    const all = node.querySelectorAll('*');
    for (const el of all) {
      if (el.shadowRoot) {
        walk(el.shadowRoot, depth + 1);
      }
    }
  };

  walk(root, 0);
  return results;
}

/**
 * Pick the most relevant active <video> on the page: prefers visible, unmuted,
 * currently playing videos over offscreen preloaded feed elements.
 */
export function findActivePlayingVideo(): HTMLVideoElement | null {
  const videos = findAllVideos();
  if (videos.length === 0) return null;

  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;

  let best: HTMLVideoElement | null = null;
  let bestScore = -1;

  for (const v of videos) {
    const rect = v.getBoundingClientRect();
    const overlapW = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
    const overlapH = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    const visibleArea = overlapW * overlapH;
    const isVisible = rect.width >= 80 && rect.height >= 80 && visibleArea > 0;
    const isPlaying = !v.paused && !v.ended && v.readyState >= 2;
    const isAudible = !v.muted && v.volume > 0;

    let score = 0;
    if (isPlaying) score += 1000;
    if (isVisible) score += 500;
    if (isAudible) score += 200;
    if (v.currentSrc || v.src) score += 50;
    score += Math.min(300, visibleArea / 4000);

    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }

  return best;
}

function extractCandidateMediaUrl(video: HTMLVideoElement): string | null {
  const candidates: string[] = [];
  if (video.currentSrc) candidates.push(video.currentSrc);
  if (video.src) candidates.push(video.src);
  const sources = video.querySelectorAll<HTMLSourceElement>('source[src]');
  for (const s of sources) {
    if (s.src) candidates.push(s.src);
  }
  for (const url of candidates) {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      return url;
    }
  }
  return null;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Trim truncated Range-fetched fragmented MP4 (m4s/m4a) buffers to the last complete
 * top-level box boundary (dropping any trailing half-downloaded moof/mdat pair) so
 * Web Audio's `decodeAudioData` reliably succeeds instead of throwing EncodingError.
 */
function trimToValidMp4Boxes(buf: ArrayBuffer): ArrayBuffer {
  if (buf.byteLength < 16) return buf;
  const view = new DataView(buf);
  const firstType = String.fromCharCode(
    view.getUint8(4),
    view.getUint8(5),
    view.getUint8(6),
    view.getUint8(7),
  );
  if (firstType !== 'ftyp' && firstType !== 'styp' && firstType !== 'moov') {
    return buf;
  }
  let pos = 0;
  let validEnd = 0;
  while (pos + 8 <= buf.byteLength) {
    const size = view.getUint32(pos);
    const boxType = String.fromCharCode(
      view.getUint8(pos + 4),
      view.getUint8(pos + 5),
      view.getUint8(pos + 6),
      view.getUint8(pos + 7),
    );
    if (size < 8 || pos + size > buf.byteLength) break;
    pos += size;
    if (boxType !== 'moof') {
      validEnd = pos;
    }
  }
  return validEnd >= 4096 ? buf.slice(0, validEnd) : buf;
}

async function fetchMediaRangeViaExtension(
  url: string,
  maxBytes = 983_040,
): Promise<{ buf: ArrayBuffer | null; error?: string }> {
  const rt = (
    globalThis as unknown as {
      chrome?: {
        runtime?: {
          sendMessage?: (
            msg: unknown,
            cb: (res: { ok?: boolean; base64?: string; error?: string } | undefined) => void,
          ) => void;
          lastError?: { message?: string };
        };
      };
    }
  ).chrome?.runtime;
  if (!rt || typeof rt.sendMessage !== 'function') return { buf: null, error: 'no-chrome-runtime' };

  return new Promise<{ buf: ArrayBuffer | null; error?: string }>((resolve) => {
    const timer = window.setTimeout(() => resolve({ buf: null, error: 'rpc-timeout' }), 6500);
    try {
      rt.sendMessage?.({ type: 'FETCH_MEDIA_RANGE', url, maxBytes }, (res) => {
        window.clearTimeout(timer);
        if (rt.lastError) {
          resolve({ buf: null, error: `lastError:${rt.lastError.message ?? 'unknown'}` });
          return;
        }
        if (!res?.ok || !res.base64) {
          resolve({ buf: null, error: res?.error ?? 'empty-response' });
          return;
        }
        try {
          resolve({ buf: base64ToArrayBuffer(res.base64) });
        } catch {
          resolve({ buf: null, error: 'base64-decode-failed' });
        }
      });
    } catch (err) {
      window.clearTimeout(timer);
      resolve({ buf: null, error: err instanceof Error ? err.message : 'send-throw' });
    }
  });
}

/**
 * Decode raw MP4/AAC/WebM bytes (e.g. from MSE SourceBuffer tap or background Range fetch)
 * offline via AudioContext.decodeAudioData, run DSP + Audio L1 + optional CLAP PCM analysis,
 * and optionally animate real 12-bar FFT spectrum snapshots into `onSpectrum`.
 */
export async function decodeAndAnalyzeAudioBuffer(
  buf: ArrayBuffer,
  capturePcm = false,
  onProgress?: (pct: number) => void,
  onSpectrum?: (bars: number[]) => void,
): Promise<CapturedAudioSample | null> {
  if (!buf || buf.byteLength < 1024) return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  onProgress?.(40);
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(buf.slice(0));
    const ch0 = decoded.getChannelData(0);
    let mono: Float32Array;
    if (decoded.numberOfChannels > 1) {
      const ch1 = decoded.getChannelData(1);
      mono = new Float32Array(ch0.length);
      for (let i = 0; i < ch0.length; i++) {
        mono[i] = 0.5 * (ch0[i] + ch1[i]);
      }
    } else {
      mono = ch0;
    }

    onProgress?.(75);
    const sample = analyzeDecodedPcm(mono, decoded.sampleRate, capturePcm);
    if (!sample) return null;

    if (onSpectrum && mono.length >= 2048) {
      const fftSize = 2048;
      const halfBins = fftSize >> 1;
      const barCount = 12;
      const frameCount = 16;
      const maxStart = Math.max(0, mono.length - fftSize);
      const step = frameCount > 1 ? Math.floor(maxStart / (frameCount - 1)) : 0;
      const re = new Float32Array(fftSize);
      const im = new Float32Array(fftSize);
      const hann = new Float32Array(fftSize);
      for (let i = 0; i < fftSize; i++) {
        hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
      }
      for (let f = 0; f < frameCount; f++) {
        const pos = Math.min(maxStart, f * step);
        for (let i = 0; i < fftSize; i++) {
          re[i] = mono[pos + i] * hann[i];
          im[i] = 0;
        }
        fftRadix2(re, im);
        const bars = new Array<number>(barCount);
        for (let b = 0; b < barCount; b++) {
          const start = Math.floor(2 * Math.pow(190, b / barCount));
          const end = Math.max(start + 1, Math.floor(2 * Math.pow(190, (b + 1) / barCount)));
          let peakDb = -100;
          for (let k = start; k < Math.min(end, halfBins); k++) {
            const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]) / (fftSize * 0.5);
            const db = mag > 1e-6 ? 20 * Math.log10(mag) : -100;
            if (db > peakDb) peakDb = db;
          }
          bars[b] = Math.max(0.12, Math.min(1, (peakDb + 88) / 64));
        }
        onSpectrum(bars);
        onProgress?.(Math.min(99, 75 + Math.round(((f + 1) / frameCount) * 24)));
        await new Promise((r) => window.setTimeout(r, 140));
      }
    }

    onProgress?.(100);
    return sample;
  } catch {
    return null;
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * CORS-immune fallback: fetch the first ~960KB of a direct https:// video URL via
 * the extension background service worker (which holds CDN host_permissions),
 * decode its audio track offline, and run the exact same DSP + CLAP analysis.
 */
async function captureMediaUrlRangeSample(
  url: string,
  capturePcm = false,
  onProgress?: (pct: number) => void,
  onSpectrum?: (bars: number[]) => void,
): Promise<CapturedAudioSample | null> {
  onProgress?.(25);
  const { buf } = await fetchMediaRangeViaExtension(url, 983_040);
  if (!buf || buf.byteLength < 1024) return null;
  return decodeAndAnalyzeAudioBuffer(buf, capturePcm, onProgress, onSpectrum);
}

function getOrCreateAudioTap(
  video: HTMLVideoElement,
  preferElement = false,
): AttachedAudioTap | null {
  const existing = videoTapMap.get(video);
  if (existing) {
    const streamDead =
      existing.mode === 'stream' &&
      (!existing.stream ||
        existing.stream.getAudioTracks().length === 0 ||
        existing.stream.getAudioTracks().every((t) => t.readyState === 'ended'));
    const needUpgradeToElement = preferElement && existing.mode === 'stream';
    if (!streamDead && !needUpgradeToElement) {
      if (existing.ctx.state === 'suspended') {
        void existing.ctx.resume();
      }
      return existing;
    }
    try {
      existing.source.disconnect();
      void existing.ctx.close();
    } catch {
      // Ignore cleanup errors.
    }
    videoTapMap.delete(video);
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  // Prefer captureStream() when audible: it never conflicts with players (like Douyin's xgplayer)
  // that already created a MediaElementAudioSourceNode, and never mutes the <video> element.
  if (!preferElement) {
    try {
      const capFn =
        (video as unknown as { captureStream?: () => MediaStream }).captureStream ??
        (video as unknown as { mozCaptureStream?: () => MediaStream }).mozCaptureStream;
      if (typeof capFn === 'function') {
        const stream = capFn.call(video);
        if (stream && stream.getAudioTracks().length > 0) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 2048;
          analyser.smoothingTimeConstant = 0.5;
          // Do NOT connect analyser -> ctx.destination for MediaStreamSource (avoids audio echo).
          source.connect(analyser);
          const tap: AttachedAudioTap = { ctx, source, analyser, mode: 'stream', stream };
          videoTapMap.set(video, tap);
          return tap;
        }
      }
    } catch {
      // Fall through to MediaElementAudioSourceNode.
    }
  }

  try {
    const ctx = new AudioCtx();
    const source = ctx.createMediaElementSource(video);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.5;
    const outputGain = ctx.createGain();
    outputGain.gain.value = 1;
    // Tap analyser BEFORE outputGain so setting outputGain=0 keeps speakers 100% silent
    // while analyser & PCM recorder still receive full-volume audio.
    source.connect(analyser);
    source.connect(outputGain);
    outputGain.connect(ctx.destination);
    const tap: AttachedAudioTap = { ctx, source, analyser, mode: 'element', outputGain };
    videoTapMap.set(video, tap);
    return tap;
  } catch {
    return null;
  }
}

const loadedWorkletCtxs = new WeakSet<AudioContext>();

const PCM_WORKLET_CODE = `
class AfpPcmTapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Int16Array(4096);
    this._pos = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      this._buf[this._pos++] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
      if (this._pos >= this._buf.length) {
        const out = this._buf;
        this.port.postMessage(out, [out.buffer]);
        this._buf = new Int16Array(4096);
        this._pos = 0;
      }
    }
    return true;
  }
}
registerProcessor('afp-pcm-tap', AfpPcmTapProcessor);
`;

async function ensurePcmWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (loadedWorkletCtxs.has(ctx)) return true;
  if (!ctx.audioWorklet) return false;
  const blob = new Blob([PCM_WORKLET_CODE], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  try {
    await ctx.audioWorklet.addModule(url);
    loadedWorkletCtxs.add(ctx);
    return true;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Sample live FFT frames (and optionally 3s of 48kHz mono PCM for CLAP) from a playing
 * <video> element without interrupting playback. Supports:
 * 1) Audible live capture via captureStream() / MediaElementAudioSourceNode
 * 2) Muted direct https:// videos via extension background Range fetch + offline decode
 * 3) Muted MSE blob: videos (e.g. Douyin xgplayer) via zero-leak GainNode(0) silent tap
 */
export async function captureVideoAudioSample(
  video: HTMLVideoElement,
  durationMs = 4000,
  onProgress?: (pct: number) => void,
  capturePcm = false,
  onSpectrum?: (bars: number[]) => void,
  captureVoice = true,
): Promise<CapturedAudioSample | null> {
  const directUrl = extractCandidateMediaUrl(video);
  const isMuted = video.muted || video.volume === 0;

  // If the video is muted and has a direct https:// URL, try background Range fetch first;
  // if the CDN rejects Range fetch (e.g. 403), fall through to the GainNode(0) silent tap.
  if (isMuted && directUrl) {
    const ranged = await captureMediaUrlRangeSample(directUrl, capturePcm, onProgress);
    if (ranged) return ranged;
  }

  const tap = getOrCreateAudioTap(video, isMuted);
  if (!tap) {
    if (directUrl) {
      return captureMediaUrlRangeSample(directUrl, capturePcm, onProgress);
    }
    return null;
  }
  if (tap.ctx.state === 'suspended') {
    await tap.ctx.resume().catch(() => {});
  }

  // Zero-leak silent tap for muted MSE blob: videos:
  // Mute the Web Audio speaker gate (outputGain = 0) BEFORE temporarily unmuting <video>,
  // so 0 dB reaches the user's speakers while analyser/PCM get full-volume audio.
  let silentStealthActive = false;
  const savedMuted = video.muted;
  const savedVolume = video.volume;
  const wasPlaying = !video.paused && !video.ended;

  if (isMuted && tap.mode === 'element' && tap.outputGain) {
    tap.outputGain.gain.setValueAtTime(0, tap.ctx.currentTime);
    silentStealthActive = true;
    video.muted = false;
    if (video.volume === 0) video.volume = 1;

    await new Promise((resolve) => window.setTimeout(resolve, 60));
    // If Chrome autoplay policy paused the video upon unmuting (no user gesture yet), revert cleanly.
    if (wasPlaying && video.paused) {
      video.muted = savedMuted;
      video.volume = savedVolume;
      void video.play().catch(() => {});
      window.setTimeout(() => {
        try {
          tap.outputGain?.gain.setValueAtTime(1, tap.ctx.currentTime);
        } catch {
          // Ignore if context closed.
        }
      }, 50);
      return null;
    }
  }

  // Optional parallel PCM recorder for local CLAP model and/or speaker voiceprint extraction.
  // Uses AudioWorkletNode (zero deprecation warnings) instead of deprecated ScriptProcessorNode.
  const needPcmStream = capturePcm || captureVoice;
  const maxPcmSamples = Math.min(192_000, Math.round((durationMs / 1000) * tap.ctx.sampleRate));
  const pcmChunks: Int16Array[] = [];
  let pcmCount = 0;
  let workletNode: AudioWorkletNode | null = null;
  let silentGain: GainNode | null = null;

  if (needPcmStream && typeof AudioWorkletNode !== 'undefined' && tap.ctx.audioWorklet) {
    try {
      const loaded = await ensurePcmWorkletLoaded(tap.ctx);
      if (loaded) {
        workletNode = new AudioWorkletNode(tap.ctx, 'afp-pcm-tap');
        silentGain = tap.ctx.createGain();
        silentGain.gain.value = 0;
        workletNode.port.onmessage = (ev: MessageEvent<Int16Array>) => {
          if (video.paused || video.ended || pcmCount >= maxPcmSamples) return;
          const incoming = ev.data;
          if (!incoming || incoming.length === 0) return;
          const take = Math.min(incoming.length, maxPcmSamples - pcmCount);
          pcmChunks.push(take === incoming.length ? incoming : incoming.subarray(0, take));
          pcmCount += take;
        };
        tap.source.connect(workletNode);
        workletNode.connect(silentGain);
        silentGain.connect(tap.ctx.destination);
      }
    } catch {
      workletNode = null;
    }
  }

  const sampleIntervalMs = 80;
  const totalSteps = Math.max(10, Math.floor(durationMs / sampleIntervalMs));
  const frames: Float32Array[] = [];
  const binCount = tap.analyser.frequencyBinCount;
  let maxFiniteDb = -Infinity;
  let corsSilenceDetected = false;

  try {
    for (let step = 0; step < totalSteps; step++) {
      await new Promise((resolve) => window.setTimeout(resolve, sampleIntervalMs));
      if (!video.paused && !video.ended) {
        const buf = new Float32Array(binCount);
        tap.analyser.getFloatFrequencyData(buf);
        for (let i = 0; i < buf.length; i++) {
          if (Number.isFinite(buf[i]) && buf[i] > maxFiniteDb) {
            maxFiniteDb = buf[i];
          }
        }
        frames.push(buf);

        if (onSpectrum) {
          const barCount = 12;
          const bars = new Array<number>(barCount);
          // Log-like span across audible bins (bins 2..380 of 1024 ≈ 46Hz..8.9kHz @ 48kHz)
          for (let b = 0; b < barCount; b++) {
            const start = Math.floor(2 * Math.pow(190, b / barCount));
            const end = Math.max(start + 1, Math.floor(2 * Math.pow(190, (b + 1) / barCount)));
            let peak = -100;
            for (let k = start; k < Math.min(end, buf.length); k++) {
              if (Number.isFinite(buf[k]) && buf[k] > peak) peak = buf[k];
            }
            // Map [-88dB, -24dB] -> [0.1, 1.0]
            bars[b] = Math.max(0.1, Math.min(1, (peak + 88) / 64));
          }
          onSpectrum(bars);
        }

        // Early CORS-silence detection: after ~800ms (10 frames) of active playback,
        // if Web Audio is still outputting pure -Infinity / <= -98dB zeros and we have
        // a direct https:// URL, abort the silent loop and use background Range decode.
        if (frames.length === 10 && maxFiniteDb <= -98 && directUrl) {
          corsSilenceDetected = true;
          break;
        }
      }
      onProgress?.(Math.min(100, Math.round(((step + 1) / totalSteps) * 100)));
    }
  } finally {
    if (silentStealthActive) {
      try {
        video.muted = savedMuted;
        video.volume = savedVolume;
      } catch {
        // Ignore if video detached.
      }
      window.setTimeout(() => {
        try {
          tap.outputGain?.gain.setValueAtTime(1, tap.ctx.currentTime);
        } catch {
          // Ignore if context closed.
        }
      }, 50);
    }
    if (workletNode) {
      try {
        workletNode.port.onmessage = null;
        tap.source.disconnect(workletNode);
        workletNode.disconnect();
        silentGain?.disconnect();
      } catch {
        // Ignore disconnect errors if node already detached.
      }
    }
  }

  if (corsSilenceDetected && directUrl) {
    return captureMediaUrlRangeSample(directUrl, capturePcm, onProgress);
  }

  if (frames.length < 12) {
    if (directUrl) {
      return captureMediaUrlRangeSample(directUrl, capturePcm, onProgress);
    }
    return null;
  }

  const fingerprint = computeBgmFingerprint(frames, tap.ctx.sampleRate, tap.analyser.fftSize);
  let normSq = 0;
  for (let i = 0; i < fingerprint.length; i++) normSq += fingerprint[i] * fingerprint[i];
  if (normSq <= 0.01) {
    if (directUrl) {
      return captureMediaUrlRangeSample(directUrl, capturePcm, onProgress);
    }
    return null;
  }

  const style = analyzeAudioStyle(frames, tap.ctx.sampleRate, tap.analyser.fftSize);

  let pcmInt16: number[] | undefined;
  let voiceWindows: number[][] | undefined;
  if (pcmCount >= 24_000) {
    const floatPcm = new Float32Array(pcmCount);
    const merged = capturePcm ? new Array<number>(Math.min(pcmCount, 144_000)) : undefined;
    let offset = 0;
    for (const chunk of pcmChunks) {
      for (let i = 0; i < chunk.length; i++) {
        const val = chunk[i];
        floatPcm[offset] = val / 32767;
        if (merged && offset < merged.length) {
          merged[offset] = val;
        }
        offset++;
      }
    }
    pcmInt16 = merged;
    if (captureVoice) {
      const smd = analyzeSpeechVsMusic(floatPcm, tap.ctx.sampleRate);
      style.speechScore = smd.speechScore;
      style.isLikelySpeechOnly =
        smd.isSpeechDominant && style.bassBeatScore < 0.38 && style.loopScore < 0.68;
      if (style.isLikelySpeechOnly) {
        style.flags = [];
        style.hardDisgust = false;
      }
      const wins = extractVoiceprintWindows(floatPcm, tap.ctx.sampleRate);
      if (wins.length > 0) {
        voiceWindows = wins.map((w) => Array.from(w));
      }
    }
  }

  return { fingerprint, style, pcmInt16, voiceWindows };
}

export async function captureVideoAudioFingerprint(
  video: HTMLVideoElement,
  durationMs = 4000,
  onProgress?: (pct: number) => void,
): Promise<Float32Array | null> {
  const sample = await captureVideoAudioSample(video, durationMs, onProgress);
  return sample?.fingerprint ?? null;
}

/**
 * Fast in-place radix-2 Cooley-Tukey FFT (power-of-2 length) for offline PCM spectral analysis.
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

/**
 * Offline PCM analyzer for hover pre-checking (~12s decoded audio):
 * automatically skips the first 2s intro, selects the highest-energy 5s music window,
 * computes 80ms-hop FFT dB frames, and returns the exact same CapturedAudioSample.
 */
export function analyzeDecodedPcm(
  pcm: Float32Array,
  sampleRate: number,
  capturePcmForClap = false,
): CapturedAudioSample | null {
  if (pcm.length < sampleRate * 1.5) return null;

  const totalSec = pcm.length / sampleRate;
  const skipSamples = totalSec >= 7 ? Math.floor(2 * sampleRate) : 0;
  const windowSamples = Math.min(pcm.length - skipSamples, Math.floor(5 * sampleRate));
  if (windowSamples < sampleRate * 1.2) return null;

  // Slide a 5s window (1s step) after the intro to pick the loudest BGM segment.
  const stepSamples = Math.max(1, Math.floor(sampleRate));
  let bestStart = skipSamples;
  let bestEnergy = -1;
  for (let s = skipSamples; s + windowSamples <= pcm.length; s += stepSamples) {
    let energy = 0;
    for (let i = s; i < s + windowSamples; i += 8) {
      energy += pcm[i] * pcm[i];
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestStart = s;
    }
  }

  const fftSize = 2048;
  const hopSamples = Math.max(256, Math.round(0.08 * sampleRate));
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const frames: Float32Array[] = [];
  const halfBins = fftSize >> 1;

  for (let pos = bestStart; pos + fftSize <= bestStart + windowSamples; pos += hopSamples) {
    for (let i = 0; i < fftSize; i++) {
      re[i] = pcm[pos + i] * hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);
    const dbFrame = new Float32Array(halfBins);
    for (let k = 0; k < halfBins; k++) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]) / (fftSize * 0.5);
      dbFrame[k] = mag > 1e-6 ? Math.max(-100, 20 * Math.log10(mag)) : -100;
    }
    frames.push(dbFrame);
  }

  if (frames.length < 12) return null;
  const fingerprint = computeBgmFingerprint(frames, sampleRate, fftSize);
  let normSq = 0;
  for (let i = 0; i < fingerprint.length; i++) normSq += fingerprint[i] * fingerprint[i];
  if (normSq <= 0.01) return null;

  const style = analyzeAudioStyle(frames, sampleRate, fftSize);
  const smd = analyzeSpeechVsMusic(pcm, sampleRate);
  style.speechScore = smd.speechScore;
  style.isLikelySpeechOnly =
    smd.isSpeechDominant && style.bassBeatScore < 0.38 && style.loopScore < 0.68;
  if (style.isLikelySpeechOnly) {
    style.flags = [];
    style.hardDisgust = false;
  }

  let pcmInt16: number[] | undefined;
  if (capturePcmForClap) {
    // Extract up to 3s from the peak window, resampled to 48kHz if needed.
    const targetSr = 48000;
    const srcLen = Math.min(windowSamples, Math.floor(3 * sampleRate));
    const dstLen = Math.min(144_000, Math.round((srcLen / sampleRate) * targetSr));
    const out = new Array<number>(dstLen);
    const ratio = srcLen / dstLen;
    for (let i = 0; i < dstLen; i++) {
      const idx = bestStart + Math.min(srcLen - 1, Math.floor(i * ratio));
      out[i] = Math.max(-32768, Math.min(32767, Math.round(pcm[idx] * 32767)));
    }
    pcmInt16 = out;
  }

  const rawVoiceWindows = extractVoiceprintWindows(pcm, sampleRate);
  const voiceWindows =
    rawVoiceWindows.length > 0 ? rawVoiceWindows.map((w) => Array.from(w)) : undefined;

  return { fingerprint, style, pcmInt16, voiceWindows };
}

/**
 * Fetch the first ~12-15s of Bilibili DASH audio for a single hovered BV card,
 * decode it silently offline, and return its audio sample + optional BGM title.
 */
export async function fetchAndAnalyzeBiliHoverAudio(
  bvid: string,
  capturePcmForClap = false,
  signal?: AbortSignal,
  rangeBytes = 163839,
): Promise<{
  sample: CapturedAudioSample | null;
  bgmTitle?: string;
  rateLimited?: boolean;
  error?: string;
}> {
  const timeoutCtrl = new AbortController();
  const timer = window.setTimeout(() => timeoutCtrl.abort(), 7000);
  const onParentAbort = () => timeoutCtrl.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    // 1. Get cid (and any official bgm info) from Bilibili's lightweight view API.
    const viewRes = await fetch(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
      { credentials: 'include', signal: timeoutCtrl.signal },
    );
    if (viewRes.status === 412 || viewRes.status === 429) {
      return { sample: null, rateLimited: true, error: `view-http-${viewRes.status}` };
    }
    if (!viewRes.ok) return { sample: null, error: `view-http-${viewRes.status}` };
    const viewJson = (await viewRes.json()) as {
      data?: { cid?: number; pages?: Array<{ cid?: number }> };
    };
    const cid = viewJson.data?.cid ?? viewJson.data?.pages?.[0]?.cid;
    if (!cid) return { sample: null, error: 'no-cid' };

    // 2. Request DASH audio stream URLs (pick lowest-bandwidth audio track ~64kbps to save data).
    const playRes = await fetch(
      `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=16&fnval=16`,
      { credentials: 'include', signal: timeoutCtrl.signal },
    );
    if (playRes.status === 412 || playRes.status === 429) {
      return { sample: null, rateLimited: true, error: `playurl-http-${playRes.status}` };
    }
    if (!playRes.ok) return { sample: null, error: `playurl-http-${playRes.status}` };
    const playJson = (await playRes.json()) as {
      data?: {
        dash?: {
          audio?: Array<{
            bandwidth?: number;
            baseUrl?: string;
            base_url?: string;
            backupUrl?: string[];
            backup_url?: string[];
          }>;
        };
      };
    };
    const audioTracks = playJson.data?.dash?.audio;
    if (!Array.isArray(audioTracks) || audioTracks.length === 0) {
      return { sample: null, error: 'no-dash-audio' };
    }

    const sorted = [...audioTracks].sort((a, b) => (a.bandwidth ?? 0) - (b.bandwidth ?? 0));
    const track = sorted[0];
    const candidates = [
      track?.baseUrl,
      track?.base_url,
      ...(track?.backupUrl ?? []),
      ...(track?.backup_url ?? []),
    ].filter((u): u is string => typeof u === 'string' && u.startsWith('http'));
    // Prefer official bilivideo.com / bilivideo.cn CDN over slow/flaky PCDN mirrors.
    const audioUrl =
      candidates.find((u) => /\.bilivideo\.(com|cn)\//i.test(u)) ?? candidates[0];
    if (!audioUrl) return { sample: null, error: 'no-audio-url' };

    // 3. Fetch first rangeBytes via CORS-simple streaming GET (NO Range header -> skips
    //    OPTIONS preflight which Bilibili CDN rejects with 404, while browser automatically
    //    sends Referer: https://www.bilibili.com/ so CDN returns 200 OK instead of 403!).
    //    Cancel the stream immediately once `rangeBytes` have arrived.
    const fetchStreamingPrefix = async (url: string): Promise<ArrayBuffer | null> => {
      const streamCtrl = new AbortController();
      const onTimeout = () => streamCtrl.abort();
      timeoutCtrl.signal.addEventListener('abort', onTimeout, { once: true });
      try {
        const res = await fetch(url, { credentials: 'omit', signal: streamCtrl.signal });
        if (!res.ok) return null;
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let total = 0;
          const target = rangeBytes + 1;
          while (total < target) {
            const { done, value } = await reader.read();
            if (done || !value) break;
            const take = Math.min(value.byteLength, target - total);
            chunks.push(take < value.byteLength ? value.subarray(0, take) : value);
            total += take;
            if (total >= target) {
              await reader.cancel().catch(() => {});
              streamCtrl.abort();
              break;
            }
          }
          if (total < 8192) return null;
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          return merged.buffer;
        }
        const full = await res.arrayBuffer();
        return full.byteLength >= 8192 ? full.slice(0, rangeBytes + 1) : null;
      } catch {
        return null;
      } finally {
        timeoutCtrl.signal.removeEventListener('abort', onTimeout);
      }
    };

    let arrayBuffer = await fetchStreamingPrefix(audioUrl);
    if (!arrayBuffer) {
      const altUrl = candidates.find((u) => u !== audioUrl);
      if (altUrl) {
        arrayBuffer = await fetchStreamingPrefix(altUrl);
      }
    }
    if (!arrayBuffer || arrayBuffer.byteLength < 8192) {
      return { sample: null, error: 'stream-prefix-failed' };
    }

    // 4. Trim to valid MP4 box boundary and decode completely silently using OfflineAudioContext.
    const cleanBuf = trimToValidMp4Boxes(arrayBuffer);
    const OfflineCtx =
      window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
        .webkitOfflineAudioContext;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    let decoded: AudioBuffer;
    if (OfflineCtx) {
      const offline = new OfflineCtx(1, 1, 48000);
      decoded = await offline.decodeAudioData(cleanBuf.slice(0));
    } else if (AudioCtx) {
      const ctx = new AudioCtx();
      try {
        decoded = await ctx.decodeAudioData(cleanBuf.slice(0));
      } finally {
        void ctx.close().catch(() => {});
      }
    } else {
      return { sample: null, error: 'no-audio-ctx' };
    }

    const mono = decoded.getChannelData(0);
    const sample = analyzeDecodedPcm(mono, decoded.sampleRate, capturePcmForClap);
    return sample ? { sample } : { sample: null, error: 'analyze-null' };
  } catch (err) {
    return {
      sample: null,
      error: err instanceof Error ? err.message : 'fetch-decode-error',
    };
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}
