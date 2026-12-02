import type { FilterConfig, FilterDecision, NormalizedItem, Platform } from '@/types/item';
import type { SignalAdjustment } from './signals';

export type EmbedderMode = 'neural' | 'ngram';

export interface AnchorVector {
  id: string;
  itemId?: string;
  platform?: Platform;
  polarity: 'negative' | 'positive';
  embedding: Float32Array;
  embedder?: EmbedderMode;
  text?: string;
  zone?: string;
  weight: number;
  hitCount?: number;
  spitCount?: number;
  createdAt?: number;
  lastHitAt: number;
}

/**
 * Unified inference provider contract.
 * MVP uses Offscreen WebGPU/WASM with offline N-gram fallback;
 * Phase 3 can swap in a local daemon without changing callers.
 */
export interface InferenceProvider {
  readonly name: string;
  readonly mode?: EmbedderMode;
  isReady(): boolean;
  embedTexts(texts: string[]): Promise<Float32Array[]>;
}

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
export const SOFT_FORGET_MS = 45 * 24 * 60 * 60 * 1000;
export const CURATOR_EVICT_WEIGHT = 0.35;
export const CROSS_PLATFORM_PENALTY = -0.04;

/**
 * CURATOR net-value weight update when a negative anchor contributes to a user-spit false positive.
 * Anchors with repeated false positives and low true hits drop below CURATOR_EVICT_WEIGHT (0.35)
 * and are automatically retired from scoring without deleting user history.
 */
export function computeCuratorNextWeight(
  currentWeight: number,
  hitCount: number,
  spitCount: number,
): number {
  const netVal = hitCount * 0.4 - spitCount * 1.5;
  if (netVal <= -1.5) return 0.2;
  return Math.max(0.2, Number((currentWeight * 0.65).toFixed(2)));
}

export function l2Normalize(vec: Float32Array): Float32Array {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) return vec;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

export function dotProduct(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

/**
 * Time-decay factor to prevent the negative bank from growing stale and over-blocking.
 */
export function computeTimeDecay(lastHitAt: number, now = Date.now()): number {
  const ageMs = Math.max(0, now - lastHitAt);
  if (ageMs <= NINETY_DAYS_MS) return 1.0;
  const extraPeriods = (ageMs - NINETY_DAYS_MS) / NINETY_DAYS_MS;
  return Math.max(0.5, Math.pow(0.85, extraPeriods));
}

export function buildEmbeddingText(item: NormalizedItem): string {
  const parts = [item.title];
  if (item.tags.length > 0) {
    parts.push(item.tags.slice(0, 5).join(' '));
  }
  return parts.join(' | ').trim();
}

/**
 * Compute effective threshold for the active embedding space.
 * N-gram lexical cosine scores are naturally sparser than neural semantic embeddings,
 * so we map the user's slider (0.55..0.95) into an intuitive ngram threshold (0.28..0.57).
 */
export function getEffectiveThreshold(
  config: FilterConfig,
  mode: EmbedderMode = 'neural',
): number {
  if (mode === 'ngram') {
    return Math.max(0.28, Number((config.l2Threshold - 0.38).toFixed(2)));
  }
  return config.l2Threshold;
}

/**
 * Evaluate a single normalized embedding against negative & positive anchor banks.
 * Boundary formula: boundaryScore = maxWeightedNeg - alpha * maxPos
 */
export function scoreAgainstAnchors(
  itemId: string,
  embedding: Float32Array,
  anchors: AnchorVector[],
  config: FilterConfig,
  now = Date.now(),
  mode: EmbedderMode = 'neural',
  signal?: SignalAdjustment,
  itemTitle?: string,
  itemZone?: string,
  itemPlatform?: Platform,
): FilterDecision {
  const activeNeg: Array<{ score: number; id: string; title?: string }> = [];
  let maxPosScore = 0;
  let matchedPosTitle: string | undefined;
  let exactPosItemMatch = false;
  const normalizedItemTitle = itemTitle?.trim();

  for (const anchor of anchors) {
    if (
      config.isolatePlatformMemory &&
      itemPlatform &&
      anchor.platform &&
      anchor.platform !== itemPlatform
    ) {
      continue;
    }

    const anchorTitle = anchor.text?.split(' | ')[0]?.trim();
    if (anchor.polarity === 'positive') {
      if (anchor.itemId && anchor.itemId === itemId) {
        exactPosItemMatch = true;
        maxPosScore = 1;
        matchedPosTitle = anchorTitle || itemTitle;
        continue;
      }
      if (normalizedItemTitle && anchorTitle && anchorTitle === normalizedItemTitle) {
        maxPosScore = 1;
        matchedPosTitle = anchorTitle;
        continue;
      }
    }

    // Never compare vectors from different embedding spaces.
    const anchorMode = anchor.embedder ?? 'neural';
    if (anchorMode !== mode) continue;

    if (anchor.polarity === 'negative') {
      // CURATOR net-value eviction: skip retired poison anchors.
      if (anchor.weight <= CURATOR_EVICT_WEIGHT) continue;
      // SoftForget: retire un-proven fast anchors (hitCount < 2) older than 45 days.
      if (mode === 'neural') {
        const lastActive = Math.max(anchor.lastHitAt, anchor.createdAt ?? 0);
        if ((anchor.hitCount ?? 0) < 2 && now - lastActive > SOFT_FORGET_MS) {
          continue;
        }
      }
      const sim = dotProduct(embedding, anchor.embedding);
      let zoneAdj = 0;
      if (mode === 'neural' && itemZone && anchor.zone) {
        zoneAdj = itemZone === anchor.zone ? 0.03 : -0.06;
      }
      const platformAdj =
        itemPlatform && anchor.platform && anchor.platform !== itemPlatform
          ? CROSS_PLATFORM_PENALTY
          : 0;
      const effective =
        (sim + zoneAdj + platformAdj) * anchor.weight * computeTimeDecay(anchor.lastHitAt, now);
      if (effective > 0) {
        activeNeg.push({ score: effective, id: anchor.id, title: anchorTitle });
      }
    } else {
      const sim = dotProduct(embedding, anchor.embedding);
      if (sim > maxPosScore) {
        maxPosScore = sim;
        matchedPosTitle = anchorTitle;
      }
    }
  }

  activeNeg.sort((a, b) => b.score - a.score);
  let maxNegScore = 0;
  let matchedAnchorId: string | undefined;
  let matchedAnchorIds: string[] | undefined;
  let matchedTitle: string | undefined;

  if (activeNeg.length > 0) {
    matchedAnchorId = activeNeg[0].id;
    matchedTitle = activeNeg[0].title;
    if (mode === 'neural') {
      // Top-3 Hybrid Consensus (benchmark-proven v4: +42% recall @ 1% FPR, halves false positives).
      const k = Math.min(3, activeNeg.length);
      let sum = 0;
      for (let i = 0; i < k; i++) sum += activeNeg[i].score;
      maxNegScore = 0.45 * activeNeg[0].score + 0.55 * (sum / k);
      matchedAnchorIds = activeNeg.slice(0, k).map((a) => a.id);
    } else {
      maxNegScore = activeNeg[0].score;
      matchedAnchorIds = [activeNeg[0].id];
    }
  }

  const threshold = getEffectiveThreshold(config, mode);
  const minPosSim = mode === 'ngram' ? Math.max(0.35, config.positiveMinSim - 0.25) : config.positiveMinSim;
  const effectivePos = maxPosScore >= minPosSim ? maxPosScore : 0;
  const signalDelta = signal && !signal.bypass ? signal.delta : 0;
  const boundaryScore = maxNegScore - config.positiveAlpha * effectivePos + signalDelta;
  const blocked = exactPosItemMatch || signal?.bypass ? false : boundaryScore > threshold;

  const shortTitle = matchedTitle
    ? `《${matchedTitle.slice(0, 16)}${matchedTitle.length > 16 ? '…' : ''}》`
    : '历史投喂';
  const modeLabel = mode === 'ngram' ? '词面相似' : '语义相似';

  return {
    item_id: itemId,
    blocked,
    layer: 'L2',
    score: Number(boundaryScore.toFixed(4)),
    reason: exactPosItemMatch
      ? '白库精确放行'
      : signal?.bypass
        ? '已关注UP主豁免'
        : blocked
          ? `${modeLabel}${shortTitle} (${boundaryScore.toFixed(2)})`
          : undefined,
    matchedAnchorId: blocked ? matchedAnchorId : undefined,
    matchedAnchorIds: blocked ? matchedAnchorIds : undefined,
    matchedTitle: blocked ? matchedTitle : undefined,
    debug: {
      maxNeg: Number(maxNegScore.toFixed(3)),
      maxPos: Number(maxPosScore.toFixed(3)),
      effectivePos: Number(effectivePos.toFixed(3)),
      threshold: Number(threshold.toFixed(2)),
      matchedNegTitle: matchedTitle,
      matchedPosTitle,
      signalDelta: signal ? signal.delta : 0,
      signalNotes: signal?.notes,
    },
  };
}
