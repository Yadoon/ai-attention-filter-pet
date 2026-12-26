import { DEFAULT_FILTER_CONFIG, type FilterConfig, type Platform } from '@/types/item';

export type ConfigFieldTimestamps = Partial<Record<keyof FilterConfig, number>>;

export interface SyncedVectorItem {
  id: string;
  /** 'n' = negative, 'p' = positive */
  p: 'n' | 'p';
  pl: Platform;
  iid: string;
  /** Truncated embedding text (title | tags) for local re-embedding on another device. */
  t: string;
  /** Optional coarse content zone/category. */
  z?: string;
  w: number;
  /** Optional CURATOR hitCount (positive reinforcement). */
  h?: number;
  /** Optional CURATOR spitCount (false positive penalty). */
  s?: number;
  c: number;
  l: number;
}

export interface SyncedRuleItem {
  k: 'keyword' | 'author_block' | 'author_allow';
  v: string;
}

export interface SyncedBgmItem {
  id: string;
  /** Label (truncated to 40 chars). */
  l: string;
  /** 'b' = block, 'p' = penalty */
  s: 'b' | 'p';
  /** 'c' = clap (512-dim), 'd' = dsp (64-dim) */
  m: 'c' | 'd';
  /** Base64-encoded Int8 quantized embedding. */
  e: string;
  /** Quantization scale (max absolute value in original L2-normalized vector). */
  a: number;
  /** Created timestamp. */
  c: number;
}

export interface SyncedVoiceprintItem {
  id: string;
  /** Label (truncated to 40 chars). */
  l: string;
  /** 'b' = block, 'p' = penalty */
  s: 'b' | 'p';
  /** 'n' = neural, 'd' = dsp (64-dim) */
  m: 'n' | 'd';
  /** Base64-encoded Int8 quantized embedding. */
  e: string;
  /** Quantization scale (max absolute value in original L2-normalized vector). */
  a: number;
  /** Number of merged samples (defaults to 1). */
  n?: number;
  /** Created timestamp. */
  c: number;
  /** Updated timestamp. */
  u: number;
}

export interface SyncTombstones {
  /** Deleted vector IDs -> deletedAt ms */
  v?: Record<string, number>;
  /** Deleted rule keys ("kind:value") -> deletedAt ms */
  r?: Record<string, number>;
  /** Deleted BGM fingerprint IDs -> deletedAt ms */
  b?: Record<string, number>;
  /** Deleted voiceprint IDs -> deletedAt ms */
  vp?: Record<string, number>;
}

export interface SyncSnapshot {
  version: 1;
  updatedAt: number;
  configUpdatedAt?: number;
  /** Per-field last-write timestamps for conflict-free config merging. */
  configTs?: ConfigFieldTimestamps;
  config: Partial<FilterConfig>;
  rules: SyncedRuleItem[];
  vectors: SyncedVectorItem[];
  bgmFingerprints?: SyncedBgmItem[];
  voiceprints?: SyncedVoiceprintItem[];
  tombstones?: SyncTombstones;
}

/**
 * Field-level Last-Write-Wins (LWW-Map CRDT) merge for FilterConfig.
 * Two devices modifying different fields (e.g. threshold vs petSkin) both keep
 * their changes; only edits to the same field resolve by newer timestamp.
 */
export function mergeConfigFieldLww(
  localConfig: FilterConfig,
  localTs: ConfigFieldTimestamps,
  remoteConfig: Partial<FilterConfig> | undefined,
  remoteTs: ConfigFieldTimestamps | undefined,
  fallbackRemoteTs = 0,
  isFreshLocal = false,
): { merged: FilterConfig; mergedTs: ConfigFieldTimestamps; changed: boolean } {
  const merged: FilterConfig = { ...localConfig };
  const mergedTs: ConfigFieldTimestamps = { ...localTs };
  let changed = false;

  if (!remoteConfig || typeof remoteConfig !== 'object') {
    return { merged, mergedTs, changed };
  }

  const keys = Object.keys(remoteConfig) as Array<keyof FilterConfig>;
  for (const key of keys) {
    const remoteVal = remoteConfig[key];
    if (remoteVal === undefined) continue;

    const lTs = typeof localTs[key] === 'number' ? localTs[key]! : 0;
    const rTs = typeof remoteTs?.[key] === 'number' ? remoteTs[key]! : fallbackRemoteTs;

    const remoteWins =
      (isFreshLocal && lTs === 0) || (rTs > 0 && rTs > lTs);

    if (remoteWins) {
      if (key === 'inferenceTimeoutMs' && typeof remoteVal === 'number') {
        const safeTimeout = Math.max(remoteVal, DEFAULT_FILTER_CONFIG.inferenceTimeoutMs);
        if (merged.inferenceTimeoutMs !== safeTimeout) {
          merged.inferenceTimeoutMs = safeTimeout;
          changed = true;
        }
      } else if (merged[key] !== remoteVal) {
        (merged as unknown as Record<string, unknown>)[key] = remoteVal;
        changed = true;
      }
      if (rTs > lTs) {
        mergedTs[key] = rTs;
      }
    }
  }

  return { merged, mergedTs, changed };
}

export const SYNC_META_KEY = 'afp_sync_meta';
export const SYNC_CHUNK_PREFIX = 'afp_sync_v_';
export const SYNC_BGM_CHUNK_PREFIX = 'afp_sync_b_';
export const SYNC_VP_CHUNK_PREFIX = 'afp_sync_vp_';
export const MAX_VECTOR_CHUNKS = 10;
export const MAX_BGM_CHUNKS = 3;
export const MAX_VP_CHUNKS = 3;
const MAX_CHUNK_BYTES = 6600; // Safely under chrome.storage.sync's 8192-byte per-item limit.

export function encodeQuantizedEmbedding(embedding: number[]): { e: string; a: number } {
  let maxAbs = 0;
  for (let i = 0; i < embedding.length; i++) {
    const abs = Math.abs(embedding[i]);
    if (abs > maxAbs) maxAbs = abs;
  }
  const scale = maxAbs > 1e-8 ? maxAbs : 1;
  let binary = '';
  for (let i = 0; i < embedding.length; i++) {
    const q = Math.max(-127, Math.min(127, Math.round((embedding[i] / scale) * 127)));
    binary += String.fromCharCode(q & 0xff);
  }
  return {
    e: btoa(binary),
    a: Math.round(scale * 1e6) / 1e6,
  };
}

export function decodeQuantizedEmbedding(encoded: string, scale: number): number[] {
  const binary = atob(encoded);
  const out = new Array<number>(binary.length);
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  let normSq = 0;
  for (let i = 0; i < binary.length; i++) {
    const byte = binary.charCodeAt(i);
    const signed = byte > 127 ? byte - 256 : byte;
    const v = (signed / 127) * safeScale;
    out[i] = v;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-8) {
    for (let i = 0; i < out.length; i++) {
      out[i] /= norm;
    }
  }
  return out;
}

function byteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

/**
 * Pack a SyncSnapshot into chrome.storage.sync-safe key/value chunks (each < 6.6 KB).
 */
export function packSyncSnapshot(snapshot: SyncSnapshot): {
  items: Record<string, unknown>;
  chunkCount: number;
  bgmChunkCount: number;
  vpChunkCount: number;
} {
  // Prioritize positive anchors and most recently hit negative anchors if space is tight.
  const sortedVectors = [...snapshot.vectors].sort((a, b) => {
    if (a.p !== b.p) return a.p === 'p' ? -1 : 1;
    return b.l - a.l;
  });

  const chunks: SyncedVectorItem[][] = [];
  let current: SyncedVectorItem[] = [];
  let currentBytes = 2; // "[]"

  for (const vec of sortedVectors) {
    const compact: SyncedVectorItem = {
      ...vec,
      t: vec.t.slice(0, 120),
    };
    const itemBytes = byteLength(JSON.stringify(compact)) + 1;
    if (current.length > 0 && currentBytes + itemBytes > MAX_CHUNK_BYTES) {
      chunks.push(current);
      if (chunks.length >= MAX_VECTOR_CHUNKS) break;
      current = [compact];
      currentBytes = 2 + itemBytes;
    } else {
      current.push(compact);
      currentBytes += itemBytes;
    }
  }
  if (current.length > 0 && chunks.length < MAX_VECTOR_CHUNKS) {
    chunks.push(current);
  }

  // Pack BGM fingerprints into dedicated chunks (prioritize CLAP over DSP, newest first).
  const sortedBgm = [...(snapshot.bgmFingerprints ?? [])].sort((a, b) => {
    if (a.m !== b.m) return a.m === 'c' ? -1 : 1;
    return b.c - a.c;
  });
  const bgmChunks: SyncedBgmItem[][] = [];
  let curBgm: SyncedBgmItem[] = [];
  let curBgmBytes = 2;

  for (const bgm of sortedBgm) {
    const compact: SyncedBgmItem = {
      ...bgm,
      l: bgm.l.slice(0, 40),
    };
    const itemBytes = byteLength(JSON.stringify(compact)) + 1;
    if (curBgm.length > 0 && curBgmBytes + itemBytes > MAX_CHUNK_BYTES) {
      bgmChunks.push(curBgm);
      if (bgmChunks.length >= MAX_BGM_CHUNKS) break;
      curBgm = [compact];
      curBgmBytes = 2 + itemBytes;
    } else {
      curBgm.push(compact);
      curBgmBytes += itemBytes;
    }
  }
  if (curBgm.length > 0 && bgmChunks.length < MAX_BGM_CHUNKS) {
    bgmChunks.push(curBgm);
  }

  // Pack custom voiceprints into dedicated chunks (newest updated first).
  const sortedVp = [...(snapshot.voiceprints ?? [])].sort(
    (a, b) => Math.max(b.u, b.c) - Math.max(a.u, a.c),
  );
  const vpChunks: SyncedVoiceprintItem[][] = [];
  let curVp: SyncedVoiceprintItem[] = [];
  let curVpBytes = 2;

  for (const vp of sortedVp) {
    const compact: SyncedVoiceprintItem = {
      ...vp,
      l: vp.l.slice(0, 40),
    };
    const itemBytes = byteLength(JSON.stringify(compact)) + 1;
    if (curVp.length > 0 && curVpBytes + itemBytes > MAX_CHUNK_BYTES) {
      vpChunks.push(curVp);
      if (vpChunks.length >= MAX_VP_CHUNKS) break;
      curVp = [compact];
      curVpBytes = 2 + itemBytes;
    } else {
      curVp.push(compact);
      curVpBytes += itemBytes;
    }
  }
  if (curVp.length > 0 && vpChunks.length < MAX_VP_CHUNKS) {
    vpChunks.push(curVp);
  }

  // Keep rules & tombstones compact within meta item (< 6.6 KB).
  const safeRules: SyncedRuleItem[] = [];
  const safeTombstones: SyncTombstones = {};
  const metaBase: Record<string, unknown> = {
    version: 1 as const,
    updatedAt: snapshot.updatedAt,
    ...(typeof snapshot.configUpdatedAt === 'number'
      ? { configUpdatedAt: snapshot.configUpdatedAt }
      : {}),
    ...(snapshot.configTs && Object.keys(snapshot.configTs).length > 0
      ? { configTs: snapshot.configTs }
      : {}),
    config: snapshot.config,
    rules: safeRules,
    chunkCount: chunks.length,
    bgmChunkCount: bgmChunks.length,
    vpChunkCount: vpChunks.length,
  };
  for (const rule of snapshot.rules) {
    safeRules.push(rule);
    if (byteLength(JSON.stringify(metaBase)) > MAX_CHUNK_BYTES) {
      safeRules.pop();
      break;
    }
  }

  // Pack most recent tombstones if space remains in meta item.
  if (snapshot.tombstones) {
    const entries: Array<{ bucket: 'v' | 'r' | 'b' | 'vp'; key: string; ts: number }> = [];
    for (const bucket of ['v', 'r', 'b', 'vp'] as const) {
      const map = snapshot.tombstones[bucket];
      if (!map) continue;
      for (const [key, ts] of Object.entries(map)) {
        if (typeof ts === 'number' && Number.isFinite(ts)) {
          entries.push({ bucket, key, ts });
        }
      }
    }
    entries.sort((a, b) => b.ts - a.ts);
    if (entries.length > 0) {
      metaBase.tombstones = safeTombstones;
      for (const { bucket, key, ts } of entries) {
        if (!safeTombstones[bucket]) safeTombstones[bucket] = {};
        safeTombstones[bucket]![key] = ts;
        if (byteLength(JSON.stringify(metaBase)) > MAX_CHUNK_BYTES) {
          delete safeTombstones[bucket]![key];
          if (Object.keys(safeTombstones[bucket]!).length === 0) {
            delete safeTombstones[bucket];
          }
          break;
        }
      }
      if (Object.keys(safeTombstones).length === 0) {
        delete metaBase.tombstones;
      }
    }
  }

  const items: Record<string, unknown> = {
    [SYNC_META_KEY]: metaBase,
  };
  for (let i = 0; i < chunks.length; i++) {
    items[`${SYNC_CHUNK_PREFIX}${i}`] = chunks[i];
  }
  for (let i = 0; i < bgmChunks.length; i++) {
    items[`${SYNC_BGM_CHUNK_PREFIX}${i}`] = bgmChunks[i];
  }
  for (let i = 0; i < vpChunks.length; i++) {
    items[`${SYNC_VP_CHUNK_PREFIX}${i}`] = vpChunks[i];
  }

  return {
    items,
    chunkCount: chunks.length,
    bgmChunkCount: bgmChunks.length,
    vpChunkCount: vpChunks.length,
  };
}

/**
 * Unpack chrome.storage.sync records back into a SyncSnapshot.
 */
export function unpackSyncSnapshot(
  raw: Record<string, unknown>,
): SyncSnapshot | null {
  const meta = raw[SYNC_META_KEY] as
    | {
        version?: number;
        updatedAt?: number;
        configUpdatedAt?: number;
        configTs?: ConfigFieldTimestamps;
        config?: Partial<FilterConfig>;
        rules?: SyncedRuleItem[];
        chunkCount?: number;
        bgmChunkCount?: number;
        vpChunkCount?: number;
        tombstones?: SyncTombstones;
      }
    | undefined;

  if (!meta || meta.version !== 1 || typeof meta.updatedAt !== 'number') {
    return null;
  }

  const chunkCount = Math.min(MAX_VECTOR_CHUNKS, Math.max(0, Number(meta.chunkCount ?? 0)));
  const vectors: SyncedVectorItem[] = [];
  for (let i = 0; i < chunkCount; i++) {
    const chunk = raw[`${SYNC_CHUNK_PREFIX}${i}`];
    if (Array.isArray(chunk)) {
      for (const item of chunk) {
        if (item && typeof (item as SyncedVectorItem).id === 'string') {
          vectors.push(item as SyncedVectorItem);
        }
      }
    }
  }

  const bgmChunkCount = Math.min(MAX_BGM_CHUNKS, Math.max(0, Number(meta.bgmChunkCount ?? 0)));
  const bgmFingerprints: SyncedBgmItem[] = [];
  for (let i = 0; i < bgmChunkCount; i++) {
    const chunk = raw[`${SYNC_BGM_CHUNK_PREFIX}${i}`];
    if (Array.isArray(chunk)) {
      for (const item of chunk) {
        if (
          item &&
          typeof (item as SyncedBgmItem).id === 'string' &&
          typeof (item as SyncedBgmItem).e === 'string'
        ) {
          bgmFingerprints.push(item as SyncedBgmItem);
        }
      }
    }
  }

  const vpChunkCount = Math.min(MAX_VP_CHUNKS, Math.max(0, Number(meta.vpChunkCount ?? 0)));
  const voiceprints: SyncedVoiceprintItem[] = [];
  for (let i = 0; i < vpChunkCount; i++) {
    const chunk = raw[`${SYNC_VP_CHUNK_PREFIX}${i}`];
    if (Array.isArray(chunk)) {
      for (const item of chunk) {
        if (
          item &&
          typeof (item as SyncedVoiceprintItem).id === 'string' &&
          typeof (item as SyncedVoiceprintItem).e === 'string'
        ) {
          voiceprints.push(item as SyncedVoiceprintItem);
        }
      }
    }
  }

  return {
    version: 1,
    updatedAt: meta.updatedAt,
    configUpdatedAt: typeof meta.configUpdatedAt === 'number' ? meta.configUpdatedAt : undefined,
    configTs: meta.configTs && typeof meta.configTs === 'object' ? meta.configTs : undefined,
    config: meta.config ?? {},
    rules: Array.isArray(meta.rules) ? meta.rules : [],
    vectors,
    bgmFingerprints,
    voiceprints,
    tombstones: meta.tombstones && typeof meta.tombstones === 'object' ? meta.tombstones : undefined,
  };
}

export function getAllSyncKeys(): string[] {
  const keys = [SYNC_META_KEY];
  for (let i = 0; i < MAX_VECTOR_CHUNKS; i++) {
    keys.push(`${SYNC_CHUNK_PREFIX}${i}`);
  }
  for (let i = 0; i < MAX_BGM_CHUNKS; i++) {
    keys.push(`${SYNC_BGM_CHUNK_PREFIX}${i}`);
  }
  for (let i = 0; i < MAX_VP_CHUNKS; i++) {
    keys.push(`${SYNC_VP_CHUNK_PREFIX}${i}`);
  }
  return keys;
}
