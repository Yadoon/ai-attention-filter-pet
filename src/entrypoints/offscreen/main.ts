import {
  AutoProcessor,
  ClapAudioModelWithProjection,
  env,
  pipeline,
  type FeatureExtractionPipeline,
} from '@huggingface/transformers';
import {
  DEFAULT_CLAP_MATCH_THRESHOLD,
  matchBgmFingerprint,
  type BgmFingerprintAnchor,
} from '@/engine/audio-fingerprint';
import {
  DEFAULT_VOICEPRINT_THRESHOLD,
  loadBuiltinVoiceprintPresets,
  matchVoiceprintWindows,
  mergeVoiceprintCentroid,
  type VoiceprintAnchor,
} from '@/engine/voiceprint';
import { evaluateSlopRhetoricSignal } from '@/engine/signals';
import defaultVoiceprintPresets from '@/engine/voiceprint-presets.default.json';
import { extractTopKeywords } from '@/engine/keywords';
import { createEmptyRuleSet, type L1RuleSet } from '@/engine/l1-rules';
import {
  buildEmbeddingText,
  computeCuratorNextWeight,
  CURATOR_EVICT_WEIGHT,
  l2Normalize,
  SOFT_FORGET_MS,
  type AnchorVector,
  type EmbedderMode,
  type InferenceProvider,
} from '@/engine/l2-vector';
import { NgramEmbeddingProvider } from '@/engine/ngram-embedder';
import { evaluateBatch } from '@/engine/pipeline';
import { db, todayKey } from '@/storage/db';
import {
  convertAudioSampleAtomic,
  exportPetDataFromDb,
  importPetDataIntoDb,
} from '@/storage/data-ops';
import {
  decodeQuantizedEmbedding,
  encodeQuantizedEmbedding,
  mergeConfigFieldLww,
  type ConfigFieldTimestamps,
  type SyncSnapshot,
  type SyncTombstones,
} from '@/storage/sync-codec';
import { DEFAULT_FILTER_CONFIG, type FilterConfig } from '@/types/item';
import type {
  EvolutionBranchStatus,
  ExportDataResponse,
  ExtensionMessage,
  ImportDataResponse,
  MatchBgmResponse,
  MatchVoiceprintResponse,
  PetDataBackup,
  PetGrowthSummary,
  PetStatus,
  RecentEatenEntry,
  VoiceprintSummary,
} from '@/types/messages';

const MODEL_ID = 'Xenova/bge-small-zh-v1.5';
const CLAP_MODEL_ID = 'Xenova/clap-htsat-unfused';
const REMOTE_HOSTS = ['https://hf-mirror.com/', 'https://huggingface.co/'];
const MAX_NEGATIVE_ANCHORS = 1000;
const AUTHOR_BLOCK_SUGGEST_THRESHOLD = 3;

env.allowLocalModels = false;
env.useBrowserCache = true;
// MV3 extension pages cannot load scripts from CDN or use SharedArrayBuffer;
// serve ONNX Runtime Web assets locally from chrome-extension://<id>/ort/ in single-threaded mode.
if (env.backends?.onnx) {
  // Suppress harmless ONNX Runtime WebGPU startup warnings so Chrome doesn't flag them as extension errors.
  env.backends.onnx.logLevel = 'error';
  if (env.backends.onnx.webgpu) {
    env.backends.onnx.webgpu.powerPreference = undefined;
  }
}
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.wasmPaths = new URL('/ort/', browser.runtime.getURL('/')).href;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
}

class TransformersEmbeddingProvider implements InferenceProvider {
  readonly name = MODEL_ID;
  readonly mode: EmbedderMode = 'neural';
  private extractor: FeatureExtractionPipeline | null = null;
  private loadingPromise: Promise<boolean> | null = null;
  private inferQueue: Promise<unknown> = Promise.resolve();
  public loading = false;
  public backend: 'webgpu' | 'wasm' | null = null;
  public lastError: string | null = null;

  isReady(): boolean {
    return this.extractor !== null;
  }

  async init(): Promise<boolean> {
    if (this.extractor) return true;
    if (this.loadingPromise) return this.loadingPromise;

    this.loading = true;
    this.lastError = null;
    this.loadingPromise = (async () => {
      // Always run q8 quantized embeddings on WASM for numerical stability and
      // bit-consistent scores across all devices (WebGPU + q8 dequantization can
      // collapse cosine similarities to 0.76-0.82 for unrelated Chinese titles).
      const device = 'wasm' as const;

      for (const host of REMOTE_HOSTS) {
        env.remoteHost = host;
        try {
          console.info(`[AFP] Loading ${MODEL_ID} from ${host} (${device})...`);
          const loaded = await pipeline('feature-extraction', MODEL_ID, {
            device,
            dtype: 'q8',
          });
          this.extractor = loaded as unknown as FeatureExtractionPipeline;
          this.backend = device;
          this.lastError = null;
          console.info(`[AFP] Loaded ${MODEL_ID} on ${device}`);
          return true;
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err);
          console.warn(`[AFP] Failed to load ${MODEL_ID} from ${host} (${device}):`, err);
        }
      }
      return false;
    })().finally(() => {
      this.loading = false;
      this.loadingPromise = null;
    });

    return this.loadingPromise;
  }

  async embedTexts(texts: string[]): Promise<Float32Array[]> {
    if (!this.extractor) {
      throw new Error('Embedding model is not ready');
    }
    // Single-threaded ONNX Runtime Web WASM throws "Session already started" if two
    // inference calls overlap; serialize all calls through an in-order promise queue.
    const run = this.inferQueue.then(async () => {
      if (!this.extractor) {
        throw new Error('Embedding model is not ready');
      }
      const output = await this.extractor(texts, {
        pooling: 'cls',
        normalize: true,
      });
      const list = output.tolist() as number[][];
      return list.map((row) => l2Normalize(new Float32Array(row)));
    });
    this.inferQueue = run.catch(() => {});
    return run;
  }
}

const neuralProvider = new TransformersEmbeddingProvider();
const ngramProvider = new NgramEmbeddingProvider();

/**
 * Opt-in local CLAP audio encoder (~65MB audio tower only, q8) for 512-dim semantic BGM style embeddings.
 */
class ClapAudioEmbeddingProvider {
  private processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>> | null = null;
  private model: Awaited<ReturnType<typeof ClapAudioModelWithProjection.from_pretrained>> | null =
    null;
  private loadingPromise: Promise<boolean> | null = null;
  public loading = false;

  isReady(): boolean {
    return this.processor !== null && this.model !== null;
  }

  async init(): Promise<boolean> {
    if (this.isReady()) return true;
    if (this.loadingPromise) return this.loadingPromise;

    this.loading = true;
    this.loadingPromise = (async () => {
      const device = 'wasm' as const;

      for (const host of REMOTE_HOSTS) {
        env.remoteHost = host;
        try {
          console.info(`[AFP] Loading CLAP audio encoder (${CLAP_MODEL_ID}) from ${host} (${device})...`);
          const [proc, mdl] = await Promise.all([
            AutoProcessor.from_pretrained(CLAP_MODEL_ID),
            ClapAudioModelWithProjection.from_pretrained(CLAP_MODEL_ID, {
              device,
              dtype: 'q8',
            }),
          ]);
          this.processor = proc;
          this.model = mdl;
          console.info(`[AFP] Loaded CLAP audio encoder on ${device}`);
          return true;
        } catch (err) {
          console.warn(`[AFP] Failed to load CLAP from ${host} (${device}):`, err);
        }
      }
      return false;
    })().finally(() => {
      this.loading = false;
      this.loadingPromise = null;
    });

    return this.loadingPromise;
  }

  async embedPcmInt16(pcmInt16: number[]): Promise<Float32Array> {
    if (!this.processor || !this.model) {
      throw new Error('CLAP audio model is not ready');
    }
    const pcm = new Float32Array(pcmInt16.length);
    for (let i = 0; i < pcmInt16.length; i++) {
      pcm[i] = pcmInt16[i] / 32767;
    }
    const audioInputs = await (this.processor as unknown as (audio: Float32Array) => Promise<Record<string, unknown>>)(pcm);
    const out = await (this.model as unknown as (inputs: Record<string, unknown>) => Promise<{ audio_embeds: { tolist: () => number[][] } }>)(audioInputs);
    const rows = out.audio_embeds.tolist();
    return l2Normalize(new Float32Array(rows[0]));
  }
}

const clapProvider = new ClapAudioEmbeddingProvider();

function getActiveProvider(): InferenceProvider {
  return neuralProvider.isReady() ? neuralProvider : ngramProvider;
}

let config: FilterConfig = { ...DEFAULT_FILTER_CONFIG };
let cachedRules: L1RuleSet = createEmptyRuleSet();
let cachedAnchors: AnchorVector[] = [];
let cachedBgmAnchors: BgmFingerprintAnchor[] = [];
let cachedUserVoiceprints: VoiceprintAnchor[] = [];

function getEffectiveVoiceprintBank(): VoiceprintAnchor[] {
  const presets = loadBuiltinVoiceprintPresets(config.voiceprintPresetOverrides);
  return [...cachedUserVoiceprints, ...presets];
}

function buildVoiceprintSummaries(): VoiceprintSummary[] {
  const userSummaries: VoiceprintSummary[] = cachedUserVoiceprints.map((v) => ({
    id: v.id,
    label: v.label,
    severity: v.severity,
    embedder: v.embedder ?? 'dsp',
    sampleCount: v.sampleCount ?? 1,
    isPreset: false,
  }));
  const presetSummaries: VoiceprintSummary[] = (defaultVoiceprintPresets.presets ?? []).map((p) => {
    const override = config.voiceprintPresetOverrides?.[p.id];
    const severity: 'block' | 'penalty' | 'off' =
      override === 'block' || override === 'penalty' || override === 'off'
        ? override
        : (p.defaultSeverity as 'block' | 'penalty');
    return {
      id: p.id,
      label: p.label,
      severity,
      embedder: (p.embedder as 'dsp' | 'neural') ?? 'dsp',
      sampleCount: 1,
      isPreset: true,
      group: p.group,
    };
  });
  return [...userSummaries, ...presetSummaries];
}
const authorFeedCounts: Record<string, number> = {};
const authorPositiveCounts: Record<string, number> = {};
const NEST_STASH_KEY = 'afp_nest_stash_v1';
const GROWTH_HABITS_KEY = 'afp_growth_habits_v1';
const MAX_RECENT_EATEN = 30;

interface GrowthHabits {
  nightStashed: number;
}

function loadNestStash(): RecentEatenEntry[] {
  try {
    const raw = window.localStorage.getItem(NEST_STASH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e): e is RecentEatenEntry => e && typeof e.itemId === 'string' && typeof e.title === 'string')
      .slice(0, MAX_RECENT_EATEN);
  } catch {
    return [];
  }
}

function persistNestStash(entries: RecentEatenEntry[]): void {
  try {
    window.localStorage.setItem(NEST_STASH_KEY, JSON.stringify(entries.slice(0, MAX_RECENT_EATEN)));
  } catch {
    // Ignore storage quota errors.
  }
}

function loadGrowthHabits(): GrowthHabits {
  try {
    const raw = window.localStorage.getItem(GROWTH_HABITS_KEY);
    if (!raw) return { nightStashed: 0 };
    const parsed = JSON.parse(raw) as Partial<GrowthHabits>;
    return { nightStashed: typeof parsed.nightStashed === 'number' ? parsed.nightStashed : 0 };
  } catch {
    return { nightStashed: 0 };
  }
}

function persistGrowthHabits(habits: GrowthHabits): void {
  try {
    window.localStorage.setItem(GROWTH_HABITS_KEY, JSON.stringify(habits));
  } catch {
    // Ignore storage quota errors.
  }
}

const recentEaten: RecentEatenEntry[] = loadNestStash();
const growthHabits: GrowthHabits = loadGrowthHabits();

function buildItemUrl(platform: 'bilibili' | 'xiaohongshu' | 'douyin', itemId: string): string | undefined {
  if (platform === 'bilibili' && /^BV[0-9A-Za-z]+$/.test(itemId)) {
    return `https://www.bilibili.com/video/${itemId}`;
  }
  if (platform === 'xiaohongshu' && /^[0-9a-fA-F]{16,32}$/.test(itemId)) {
    return `https://www.xiaohongshu.com/explore/${itemId}`;
  }
  if (platform === 'douyin' && /^\d{15,22}$/.test(itemId)) {
    return `https://www.douyin.com/video/${itemId}`;
  }
  return undefined;
}

function recordRecentEaten(
  item: {
    item_id: string;
    platform?: 'bilibili' | 'xiaohongshu' | 'douyin';
    title: string;
    author_name?: string;
    zone?: string;
  },
  reason: string,
  matchedAnchorId?: string,
): void {
  const existingIdx = recentEaten.findIndex((e) => e.itemId === item.item_id);
  if (existingIdx !== -1) recentEaten.splice(existingIdx, 1);
  const platform = item.platform ?? 'bilibili';
  const now = Date.now();
  const hour = new Date(now).getHours();
  if (existingIdx === -1 && (hour >= 22 || hour < 6)) {
    growthHabits.nightStashed += 1;
    persistGrowthHabits(growthHabits);
  }
  recentEaten.unshift({
    itemId: item.item_id,
    platform,
    title: item.title,
    author: item.author_name || undefined,
    url: buildItemUrl(platform, item.item_id),
    zone: item.zone || undefined,
    reason,
    matchedAnchorId,
    timestamp: now,
  });
  if (recentEaten.length > MAX_RECENT_EATEN) {
    recentEaten.length = MAX_RECENT_EATEN;
  }
  persistNestStash(recentEaten);
}

function computeGrowthSummary(params: {
  totalStashed: number;
  todayStashed: number;
  activeDays: number;
  positiveCount: number;
  slowCount: number;
  ruleCount: number;
  bgmCount: number;
  audioGuardEnabled: boolean;
  nightStashed: number;
}): PetGrowthSummary {
  const exp =
    params.totalStashed * 2 +
    params.positiveCount * 5 +
    params.bgmCount * 8 +
    params.activeDays * 10;
  const thresholds = [0, 20, 60, 120, 220, 360];
  let level = 1;
  for (let i = 1; i < thresholds.length; i += 1) {
    if (exp >= thresholds[i]) level = i + 1;
  }
  const curBase = thresholds[level - 1] ?? 0;
  const nextLevelExp = thresholds[level] ?? thresholds[thresholds.length - 1];
  const progressPct =
    level >= thresholds.length
      ? 100
      : Math.max(0, Math.min(100, Math.round(((exp - curBase) / (nextLevelExp - curBase)) * 100)));

  const branches: EvolutionBranchStatus[] = [
    {
      skinId: 'owl-stardust',
      name: '星砂鸮',
      tag: '夜行守望',
      unlocked: params.nightStashed >= 3 || params.activeDays >= 3,
      hint: '夜间（22:00-06:00）藏品达 3 次或累计陪伴 3 天解锁',
    },
    {
      skinId: 'owl-dream',
      name: '梦绒鸮',
      tag: '柔梦轻眠',
      unlocked: params.totalStashed >= 15 && params.positiveCount >= 1,
      hint: '累计藏进小窝 15 条并有 1 条常驻首页白库解锁',
    },
    {
      skinId: 'owl-moss',
      name: '苔芽鸮',
      tag: '知识育苗',
      unlocked: params.positiveCount >= 3,
      hint: '常驻首页白库达到 3 条解锁',
    },
    {
      skinId: 'owl-frost',
      name: '霜眠鸮',
      tag: '静默音域',
      unlocked: params.bgmCount >= 1 || (params.audioGuardEnabled && params.totalStashed >= 5),
      hint: '录下 1 条音轨指纹，或开启音轨守卫并累计藏品 5 条解锁',
    },
    {
      skinId: 'owl-thunder',
      name: '雷鸣鸮',
      tag: '极速巡视',
      unlocked: params.totalStashed >= 30 || params.todayStashed >= 10,
      hint: '单日藏品达 10 条或累计藏品达 30 条解锁',
    },
    {
      skinId: 'owl-ink',
      name: '墨镜鸮',
      tag: '深度洞察',
      unlocked: params.slowCount >= 3 || params.ruleCount >= 2,
      hint: '沉淀 3 条长期慢记忆或配置 2 条自定义规则解锁',
    },
  ];

  return {
    level,
    exp,
    nextLevelExp,
    progressPct,
    totalStashed: params.totalStashed,
    activeDays: params.activeDays,
    nightStashed: params.nightStashed,
    unlockedCount: branches.filter((b) => b.unlocked).length,
    branches,
  };
}

function readConfigFromStorage(): Partial<FilterConfig> | null {
  try {
    const raw = window.localStorage.getItem('afp_config');
    return raw ? (JSON.parse(raw) as Partial<FilterConfig>) : null;
  } catch {
    return null;
  }
}

const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const SYNC_STATE_STORAGE_KEY = 'afp_sync_state_v1';

interface LocalSyncState {
  configUpdatedAt: number;
  configTs: ConfigFieldTimestamps;
  tombstones: {
    v: Record<string, number>;
    r: Record<string, number>;
    b: Record<string, number>;
    vp: Record<string, number>;
  };
}

function readLocalSyncState(): LocalSyncState {
  try {
    const raw = window.localStorage.getItem(SYNC_STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalSyncState>;
      return {
        configUpdatedAt: typeof parsed.configUpdatedAt === 'number' ? parsed.configUpdatedAt : 0,
        configTs:
          parsed.configTs && typeof parsed.configTs === 'object' ? parsed.configTs : {},
        tombstones: {
          v: parsed.tombstones?.v && typeof parsed.tombstones.v === 'object' ? parsed.tombstones.v : {},
          r: parsed.tombstones?.r && typeof parsed.tombstones.r === 'object' ? parsed.tombstones.r : {},
          b: parsed.tombstones?.b && typeof parsed.tombstones.b === 'object' ? parsed.tombstones.b : {},
          vp: parsed.tombstones?.vp && typeof parsed.tombstones.vp === 'object' ? parsed.tombstones.vp : {},
        },
      };
    }
  } catch {
    // Ignore malformed storage.
  }
  return { configUpdatedAt: 0, configTs: {}, tombstones: { v: {}, r: {}, b: {}, vp: {} } };
}

let localSyncState: LocalSyncState = readLocalSyncState();

function persistLocalSyncState(): void {
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  for (const bucket of ['v', 'r', 'b', 'vp'] as const) {
    for (const [k, ts] of Object.entries(localSyncState.tombstones[bucket])) {
      if (typeof ts !== 'number' || ts < cutoff) {
        delete localSyncState.tombstones[bucket][k];
      }
    }
  }
  try {
    window.localStorage.setItem(SYNC_STATE_STORAGE_KEY, JSON.stringify(localSyncState));
  } catch {
    // Non-fatal.
  }
}

function recordTombstone(bucket: 'v' | 'r' | 'b' | 'vp', key: string, ts = Date.now()): void {
  localSyncState.tombstones[bucket][key] = Math.max(localSyncState.tombstones[bucket][key] ?? 0, ts);
  persistLocalSyncState();
}

function clearTombstone(bucket: 'v' | 'r' | 'b' | 'vp', key: string): void {
  if (key in localSyncState.tombstones[bucket]) {
    delete localSyncState.tombstones[bucket][key];
    persistLocalSyncState();
  }
}

function mergeRemoteTombstones(remote?: SyncTombstones): void {
  if (!remote) return;
  let changed = false;
  for (const bucket of ['v', 'r', 'b', 'vp'] as const) {
    const map = remote[bucket];
    if (!map || typeof map !== 'object') continue;
    for (const [k, ts] of Object.entries(map)) {
      if (typeof ts === 'number' && ts > (localSyncState.tombstones[bucket][k] ?? 0)) {
        localSyncState.tombstones[bucket][k] = ts;
        changed = true;
      }
    }
  }
  if (changed) {
    persistLocalSyncState();
  }
}

function writeConfigToStorage(
  next: FilterConfig,
  updatedAt?: number,
  patchedKeys?: Array<keyof FilterConfig>,
): void {
  try {
    window.localStorage.setItem('afp_config', JSON.stringify(next));
  } catch {
    // Non-fatal.
  }
  if (typeof updatedAt === 'number') {
    localSyncState.configUpdatedAt = Math.max(localSyncState.configUpdatedAt, updatedAt);
    if (patchedKeys) {
      for (const key of patchedKeys) {
        localSyncState.configTs[key] = Math.max(localSyncState.configTs[key] ?? 0, updatedAt);
      }
    }
    persistLocalSyncState();
  }
}

async function loadStateFromDb(): Promise<void> {
  const [rules, vectors, bgms, voiceprints] = await Promise.all([
    db.rules.toArray(),
    db.vectors.toArray(),
    db.bgmFingerprints.toArray(),
    db.voiceprints.toArray(),
  ]);

  const storedCfg = readConfigFromStorage();
  if (storedCfg) {
    const isLegacyPositiveCfg =
      storedCfg.positiveMinSim === undefined && storedCfg.positiveAlpha === 0.35;
    config = {
      ...DEFAULT_FILTER_CONFIG,
      ...storedCfg,
      positiveAlpha: isLegacyPositiveCfg
        ? DEFAULT_FILTER_CONFIG.positiveAlpha
        : (storedCfg.positiveAlpha ?? DEFAULT_FILTER_CONFIG.positiveAlpha),
      positiveMinSim: storedCfg.positiveMinSim ?? DEFAULT_FILTER_CONFIG.positiveMinSim,
      // Upgrade legacy 500ms timeout that caused large search pages to fail-open.
      inferenceTimeoutMs: Math.max(
        storedCfg.inferenceTimeoutMs ?? DEFAULT_FILTER_CONFIG.inferenceTimeoutMs,
        DEFAULT_FILTER_CONFIG.inferenceTimeoutMs,
      ),
    };

    // One-time migration from WebGPU-era inflated thresholds (>=0.72) to calibrated WASM q8 v4 defaults.
    try {
      if (window.localStorage.getItem('afp_v4_threshold_migrated_v1') !== '1') {
        if (config.l2Threshold >= 0.72) {
          config.l2Threshold = DEFAULT_FILTER_CONFIG.l2Threshold;
          config.positiveMinSim = DEFAULT_FILTER_CONFIG.positiveMinSim;
          config.positiveAlpha = DEFAULT_FILTER_CONFIG.positiveAlpha;
          writeConfigToStorage(config, Date.now(), [
            'l2Threshold',
            'positiveMinSim',
            'positiveAlpha',
          ]);
        }
        window.localStorage.setItem('afp_v4_threshold_migrated_v1', '1');
      }
    } catch {
      // Non-fatal.
    }
  }

  const nextRules = createEmptyRuleSet();
  for (const r of rules) {
    if (r.kind === 'author_block') nextRules.blockedAuthors.add(r.value);
    else if (r.kind === 'author_allow') nextRules.allowedAuthors.add(r.value);
    else if (r.kind === 'keyword') nextRules.blockedKeywords.push(r.value);
    else if (r.kind === 'bgm_suspect') nextRules.suspectBgmCounts.set(r.value, r.hitCount);
  }
  cachedRules = nextRules;

  cachedAnchors = vectors.map((v) => ({
    id: v.id,
    itemId: v.itemId,
    platform: v.platform,
    polarity: v.polarity,
    embedding: new Float32Array(v.embedding),
    embedder: v.embedder ?? 'neural',
    text: v.text,
    zone: v.zone,
    weight: v.weight,
    hitCount: v.hitCount ?? 0,
    spitCount: v.spitCount ?? 0,
    createdAt: v.createdAt,
    lastHitAt: v.lastHitAt,
  }));

  cachedBgmAnchors = bgms.map((b) => ({
    id: b.id,
    label: b.label,
    severity: b.severity ?? 'block',
    embedder: b.embedder ?? 'dsp',
    embedding: new Float32Array(b.embedding),
  }));

  cachedUserVoiceprints = voiceprints.map((v) => ({
    id: v.id,
    label: v.label,
    severity: v.severity ?? 'block',
    embedder: v.embedder ?? 'dsp',
    embedding: new Float32Array(v.embedding),
    sampleCount: v.sampleCount ?? 1,
    isPreset: false,
  }));
}

/**
 * Once bge-small-zh finishes loading, upgrade any offline ngram vectors to neural embeddings
 * in small chunks so single-threaded WASM never OOMs or stalls, and neural filtering
 * becomes active incrementally.
 */
async function upgradeNgramVectorsToNeural(): Promise<void> {
  if (!neuralProvider.isReady()) return;
  const all = await db.vectors.toArray();
  const pending = all.filter((v) => v.embedder === 'ngram');
  if (pending.length === 0) return;

  console.info(`[AFP] Upgrading ${pending.length} ngram vectors to neural embeddings...`);
  let upgraded = 0;
  const CHUNK = 8;
  for (let i = 0; i < pending.length; i += CHUNK) {
    const slice = pending.slice(i, i + CHUNK);
    try {
      const embeddings = await neuralProvider.embedTexts(slice.map((v) => v.text));
      for (let j = 0; j < slice.length; j++) {
        await db.vectors.update(slice[j].id, {
          embedding: Array.from(embeddings[j]),
          embedder: 'neural',
        });
        upgraded += 1;
      }
      await loadStateFromDb();
    } catch (err) {
      console.warn(`[AFP] Failed to upgrade ngram vector chunk (${i}..${i + slice.length}):`, err);
    }
  }
  if (upgraded > 0) {
    console.info(`[AFP] Upgraded ${upgraded}/${pending.length} ngram vectors to neural embeddings`);
  }
}

/**
 * One-time idempotent cleanup for legacy vectors that had Bilibili rcmd_reason
 * badges (e.g. " | 1万点赞", " | 很多人都在看") concatenated into text.
 */
async function cleanupLegacyVectorSnippets(): Promise<void> {
  if (!neuralProvider.isReady()) return;
  const all = await db.vectors.toArray();
  const dirty = all.filter((v) => v.text.includes(' | '));
  if (dirty.length === 0) return;

  let cleaned = 0;
  const CHUNK = 16;
  for (let i = 0; i < dirty.length; i += CHUNK) {
    const slice = dirty.slice(i, i + CHUNK);
    const cleanTexts = slice.map((v) => v.text.split(' | ')[0].trim() || v.text);
    try {
      const embeddings = await neuralProvider.embedTexts(cleanTexts);
      for (let j = 0; j < slice.length; j++) {
        await db.vectors.update(slice[j].id, {
          text: cleanTexts[j],
          embedding: Array.from(embeddings[j]),
          embedder: 'neural',
        });
        cleaned += 1;
      }
    } catch {
      // Skip failed chunk; will retry on next startup.
    }
  }

  if (cleaned > 0) {
    console.info(`[AFP] Cleaned ${cleaned} legacy vectors (removed rcmd_reason suffix)`);
    await loadStateFromDb();
  }
}

async function incrementDailyStat(field: 'eatenCount' | 'spitCount', delta = 1): Promise<void> {
  const key = todayKey();
  const existing = await db.stats.get(key);
  if (existing) {
    await db.stats.update(key, { [field]: Math.max(0, existing[field] + delta) });
  } else {
    await db.stats.put({
      date: key,
      eatenCount: field === 'eatenCount' ? Math.max(0, delta) : 0,
      spitCount: field === 'spitCount' ? Math.max(0, delta) : 0,
    });
  }
}

async function pruneNegativeBankIfNeeded(): Promise<void> {
  const negatives = await db.vectors.where('polarity').equals('negative').sortBy('lastHitAt');
  if (negatives.length <= MAX_NEGATIVE_ANCHORS) return;
  const excess = negatives.slice(0, negatives.length - MAX_NEGATIVE_ANCHORS);
  await db.vectors.bulkDelete(excess.map((v) => v.id));
}

async function handleMessage(msg: ExtensionMessage): Promise<unknown> {
  switch (msg.type) {
    case 'EVALUATE_BATCH': {
      const activeProvider = getActiveProvider();
      const result = await evaluateBatch(msg.items, {
        rules: cachedRules,
        anchors: cachedAnchors,
        config,
        provider: activeProvider,
        authorFeedCounts,
        authorPositiveCounts,
      });
      const itemMap = new Map(msg.items.map((item) => [item.item_id, item]));
      let eatenNow = 0;
      const hitAnchorIds = new Set<string>();
      for (const decision of result.decisions) {
        if (decision.blocked) {
          eatenNow += 1;
          if (decision.layer === 'L2' && decision.matchedAnchorId) {
            hitAnchorIds.add(decision.matchedAnchorId);
          }
          const item = itemMap.get(decision.item_id);
          if (item) {
            recordRecentEaten(item, decision.reason ?? '自动收纳', decision.matchedAnchorId);
          }
        }
      }
      if (hitAnchorIds.size > 0) {
        const hitNow = Date.now();
        for (const anchor of cachedAnchors) {
          if (hitAnchorIds.has(anchor.id)) {
            anchor.hitCount = (anchor.hitCount ?? 0) + 1;
            anchor.lastHitAt = hitNow;
          }
        }
        void (async () => {
          for (const id of hitAnchorIds) {
            const existing = await db.vectors.get(id);
            if (existing) {
              await db.vectors.update(id, {
                hitCount: (existing.hitCount ?? 0) + 1,
                lastHitAt: hitNow,
              });
            }
          }
        })();
      }
      if (eatenNow > 0) {
        void incrementDailyStat('eatenCount', eatenNow);
      }
      return result;
    }

    case 'FEED_ITEM': {
      const { item, blockAuthor } = msg;
      const now = Date.now();

      if (item.author_id) {
        authorFeedCounts[item.author_id] = (authorFeedCounts[item.author_id] ?? 0) + 1;
      }

      if (blockAuthor && item.author_id) {
        await db.rules.put({
          kind: 'author_block',
          value: item.author_id,
          platform: item.platform,
          hitCount: 1,
          createdAt: now,
        });
      }

      if (item.bgm?.music_id) {
        const existingBgm = await db.rules
          .where('[kind+value]')
          .equals(['bgm_suspect', item.bgm.music_id])
          .first();
        if (existingBgm?.id) {
          await db.rules.update(existingBgm.id, { hitCount: existingBgm.hitCount + 1 });
        } else {
          await db.rules.add({
            kind: 'bgm_suspect',
            value: item.bgm.music_id,
            platform: item.platform,
            hitCount: 1,
            createdAt: now,
          });
        }
      }

      // If this exact item was previously whitelisted ("留在首页"), clear its positive anchor
      // so the user's new explicit "藏进小窝" action wins cleanly.
      const oldPosId = `pos:${item.platform}:${item.item_id}`;
      const existingPos = await db.vectors.get(oldPosId);
      if (existingPos) {
        await db.vectors.delete(oldPosId);
        recordTombstone('v', oldPosId, now);
      }

      // Always embed using active provider (neural when ready, offline ngram otherwise).
      const activeProvider = getActiveProvider();
      try {
        const text = buildEmbeddingText(item);
        const [embedding] = await activeProvider.embedTexts([text]);
        const vecId = `neg:${item.platform}:${item.item_id}`;
        await db.vectors.put({
          id: vecId,
          polarity: 'negative',
          platform: item.platform,
          itemId: item.item_id,
          text,
          zone: item.zone,
          embedding: Array.from(embedding),
          embedder: activeProvider.mode ?? 'neural',
          weight: 1.0,
          createdAt: now,
          lastHitAt: now,
        });
        clearTombstone('v', vecId);
        await pruneNegativeBankIfNeeded();
      } catch {
        // Keep rule updates even if embedding fails.
      }

      recordRecentEaten(item, '手动藏进小窝');
      await incrementDailyStat('eatenCount', 1);
      await loadStateFromDb();

      const count = item.author_id ? authorFeedCounts[item.author_id] ?? 1 : 0;
      return {
        ok: true,
        authorFeedCount: count,
        suggestBlockAuthor: !blockAuthor && count >= AUTHOR_BLOCK_SUGGEST_THRESHOLD,
      };
    }

    case 'SPIT_ITEM': {
      const { item, matchedAnchorId, matchedAnchorIds } = msg;
      const now = Date.now();

      if (item.author_id) {
        authorPositiveCounts[item.author_id] = (authorPositiveCounts[item.author_id] ?? 0) + 1;
      }

      const culpritIds =
        Array.isArray(matchedAnchorIds) && matchedAnchorIds.length > 0
          ? matchedAnchorIds
          : matchedAnchorId
            ? [matchedAnchorId]
            : [];
      for (const culpritId of culpritIds) {
        const existingNeg = await db.vectors.get(culpritId);
        if (existingNeg) {
          const nextSpitCount = (existingNeg.spitCount ?? 0) + 1;
          const nextWeight = computeCuratorNextWeight(
            existingNeg.weight,
            existingNeg.hitCount ?? 0,
            nextSpitCount,
          );
          await db.vectors.update(culpritId, {
            weight: nextWeight,
            spitCount: nextSpitCount,
            lastHitAt: now,
          });
        }
      }

      // If this exact item was previously manually stashed ("藏进小窝"), clear its exact negative anchor.
      const oldNegId = `neg:${item.platform}:${item.item_id}`;
      const existingExactNeg = await db.vectors.get(oldNegId);
      if (existingExactNeg) {
        await db.vectors.delete(oldNegId);
        recordTombstone('v', oldNegId, now);
      }

      const activeProvider = getActiveProvider();
      try {
        const text = buildEmbeddingText(item);
        const [embedding] = await activeProvider.embedTexts([text]);
        const posId = `pos:${item.platform}:${item.item_id}`;
        await db.vectors.put({
          id: posId,
          polarity: 'positive',
          platform: item.platform,
          itemId: item.item_id,
          text,
          zone: item.zone,
          embedding: Array.from(embedding),
          embedder: activeProvider.mode ?? 'neural',
          weight: 1.0,
          createdAt: now,
          lastHitAt: now,
        });
        clearTombstone('v', posId);
      } catch {
        // Non-fatal.
      }

      const stashedIdx = recentEaten.findIndex((e) => e.itemId === item.item_id);
      if (stashedIdx !== -1) {
        recentEaten.splice(stashedIdx, 1);
        persistNestStash(recentEaten);
      }

      await incrementDailyStat('spitCount', 1);
      await loadStateFromDb();
      return { ok: true };
    }

    case 'UNDO_FEED': {
      const idx = recentEaten.findIndex((e) => e.itemId === msg.itemId);
      if (idx !== -1) {
        recentEaten.splice(idx, 1);
        persistNestStash(recentEaten);
      }
      const candidates = await db.vectors.where('itemId').equals(msg.itemId).toArray();
      if (candidates.length > 0) {
        const now = Date.now();
        await db.vectors.bulkDelete(candidates.map((c) => c.id));
        for (const c of candidates) {
          recordTombstone('v', c.id, now);
        }
      }
      await incrementDailyStat('eatenCount', -1);
      await loadStateFromDb();
      return { ok: true };
    }

    case 'UPDATE_CONFIG': {
      const now = Date.now();
      const patchedKeys = Object.keys(msg.patch) as Array<keyof FilterConfig>;
      config = { ...config, ...msg.patch };
      writeConfigToStorage(config, now, patchedKeys);
      if (config.enableAudioClap && !clapProvider.isReady() && !clapProvider.loading) {
        void clapProvider.init();
      }
      return { ok: true, config };
    }

    case 'GET_STATUS': {
      const [stat, allStats, negRecords, allRules] = await Promise.all([
        db.stats.get(todayKey()),
        db.stats.toArray(),
        db.vectors.where('polarity').equals('negative').toArray(),
        db.rules.toArray(),
      ]);
      const texts = [
        ...negRecords.map((v) => v.text),
        ...recentEaten.map((e) => e.title),
      ];
      const rules = allRules
        .filter(
          (r): r is typeof r & { id: number; kind: 'keyword' | 'author_block' } =>
            typeof r.id === 'number' &&
            (r.kind === 'keyword' || r.kind === 'author_block'),
        )
        .map((r) => ({ id: r.id, kind: r.kind, value: r.value }));
      const positiveAnchors = cachedAnchors
        .filter((a) => a.polarity === 'positive')
        .map((a) => ({
          id: a.id,
          title: (a.text?.split(' | ')[0] ?? a.id).slice(0, 26),
        }));
      const nowTs = Date.now();
      let slowCount = 0;
      let fastCount = 0;
      let softForgotCount = 0;
      const evictedItems: Array<{ id: string; title: string; spitCount: number }> = [];
      for (const a of cachedAnchors) {
        if (a.polarity !== 'negative') continue;
        if (a.weight <= CURATOR_EVICT_WEIGHT) {
          evictedItems.push({
            id: a.id,
            title: (a.text?.split(' | ')[0] ?? a.id).slice(0, 24),
            spitCount: a.spitCount ?? 1,
          });
        } else if ((a.hitCount ?? 0) >= 2) {
          slowCount += 1;
        } else {
          const lastActive = Math.max(a.lastHitAt, a.createdAt ?? 0);
          if (nowTs - lastActive > SOFT_FORGET_MS) {
            softForgotCount += 1;
          } else {
            fastCount += 1;
          }
        }
      }
      const totalStashed = allStats.reduce((sum, s) => sum + (s.eatenCount ?? 0), 0);
      const activeDays = allStats.filter((s) => (s.eatenCount ?? 0) > 0 || (s.spitCount ?? 0) > 0).length;
      const growth = computeGrowthSummary({
        totalStashed,
        todayStashed: stat?.eatenCount ?? 0,
        activeDays,
        positiveCount: positiveAnchors.length,
        slowCount,
        ruleCount: rules.length,
        bgmCount: cachedBgmAnchors.length,
        audioGuardEnabled: config.enableAudioStyleGuard ?? false,
        nightStashed: growthHabits.nightStashed,
      });

      const status: PetStatus = {
        modelReady: neuralProvider.isReady(),
        modelLoading: neuralProvider.loading,
        modelError: neuralProvider.lastError,
        clapReady: clapProvider.isReady(),
        clapLoading: clapProvider.loading,
        backend: neuralProvider.backend ?? 'ngram',
        todayEaten: stat?.eatenCount ?? 0,
        negativeCount: cachedAnchors.filter((a) => a.polarity === 'negative').length,
        positiveCount: positiveAnchors.length,
        authorFeedCounts,
        topKeywords: extractTopKeywords(texts, 12),
        recentEaten: recentEaten.slice(0, 12),
        rules,
        positiveAnchors,
        bgmFingerprints: cachedBgmAnchors.map((b) => ({
          id: b.id,
          label: b.label,
          severity: b.severity,
          embedder: b.embedder ?? 'dsp',
        })),
        voiceprints: buildVoiceprintSummaries(),
        memoryHealth: {
          slowCount,
          fastCount,
          softForgotCount,
          evictedCount: evictedItems.length,
          evictedItems: evictedItems.slice(0, 10),
        },
        growth,
        config,
      };
      return status;
    }

    case 'RETRY_MODEL_LOAD': {
      const ok = await neuralProvider.init();
      if (ok) {
        await upgradeNgramVectorsToNeural();
        await cleanupLegacyVectorSnippets();
      }
      return {
        ok,
        backend: neuralProvider.backend ?? 'ngram',
        error: neuralProvider.lastError,
      };
    }

    case 'ADD_BGM_FINGERPRINT': {
      const id = `bgm:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
      let finalEmbedding = msg.embedding;
      let embedder: 'dsp' | 'clap' = 'dsp';

      if (clapProvider.isReady() && Array.isArray(msg.pcmInt16) && msg.pcmInt16.length >= 24_000) {
        try {
          const clapVec = await clapProvider.embedPcmInt16(msg.pcmInt16);
          finalEmbedding = Array.from(clapVec);
          embedder = 'clap';
        } catch (err) {
          console.warn('[AFP] CLAP embed failed during capture, falling back to DSP:', err);
        }
      }

      await db.bgmFingerprints.put({
        id,
        label: msg.label.trim() || '罐头 BGM',
        severity: msg.severity ?? 'block',
        embedder,
        embedding: finalEmbedding,
        sourceItemId: msg.sourceItemId,
        createdAt: Date.now(),
      });
      clearTombstone('b', id);
      await loadStateFromDb();
      return { ok: true, id, embedder };
    }

    case 'REMOVE_BGM_FINGERPRINT': {
      await db.bgmFingerprints.delete(msg.id);
      recordTombstone('b', msg.id);
      await loadStateFromDb();
      return { ok: true };
    }

    case 'SET_BGM_SEVERITY': {
      await db.bgmFingerprints.update(msg.id, { severity: msg.severity });
      await loadStateFromDb();
      return { ok: true };
    }

    case 'MATCH_BGM_FINGERPRINT': {
      if (cachedBgmAnchors.length === 0) {
        const empty: MatchBgmResponse = { ok: true, matched: false, score: 0 };
        return empty;
      }

      // 1. When CLAP is ready and CLAP anchors exist, use CLAP authoritatively (do not fall back to legacy DSP chips).
      const hasClapAnchors = cachedBgmAnchors.some((a) => a.embedder === 'clap');
      if (
        hasClapAnchors &&
        clapProvider.isReady() &&
        Array.isArray(msg.pcmInt16) &&
        msg.pcmInt16.length >= 24_000
      ) {
        try {
          const clapProbe = await clapProvider.embedPcmInt16(msg.pcmInt16);
          const clapRes = matchBgmFingerprint(
            clapProbe,
            cachedBgmAnchors,
            DEFAULT_CLAP_MATCH_THRESHOLD,
            'clap',
          );
          const reply: MatchBgmResponse = {
            ok: true,
            matched: clapRes.matched,
            score: clapRes.score,
            label: clapRes.anchor?.label,
            severity: clapRes.anchor?.severity,
            id: clapRes.anchor?.id,
          };
          return reply;
        } catch (err) {
          console.warn('[AFP] CLAP match failed, falling back to DSP:', err);
        }
      }

      // 2. Fallback to 64-dim DSP fingerprint matching.
      if (!Array.isArray(msg.embedding)) {
        const empty: MatchBgmResponse = { ok: true, matched: false, score: 0 };
        return empty;
      }
      const probe = new Float32Array(msg.embedding);
      const res = matchBgmFingerprint(probe, cachedBgmAnchors, undefined, 'dsp');
      const reply: MatchBgmResponse = {
        ok: true,
        matched: res.matched,
        score: res.score,
        label: res.anchor?.label,
        severity: res.anchor?.severity,
        id: res.anchor?.id,
      };
      return reply;
    }

    case 'ADD_VOICEPRINT': {
      if (!Array.isArray(msg.embedding) || msg.embedding.length === 0) {
        return { ok: false };
      }
      const now = Date.now();
      const incoming = l2Normalize(new Float32Array(msg.embedding));

      if (msg.appendToId) {
        const existing = await db.voiceprints.get(msg.appendToId);
        if (existing) {
          const merged = mergeVoiceprintCentroid(
            new Float32Array(existing.embedding),
            existing.sampleCount ?? 1,
            incoming,
          );
          await db.voiceprints.update(existing.id, {
            embedding: Array.from(merged),
            sampleCount: (existing.sampleCount ?? 1) + 1,
            updatedAt: now,
          });
          await loadStateFromDb();
          return { ok: true, id: existing.id, sampleCount: (existing.sampleCount ?? 1) + 1 };
        }
      }

      const id = `vp:${now}:${Math.random().toString(36).slice(2, 6)}`;
      await db.voiceprints.put({
        id,
        label: msg.label.trim() || 'AI 合成音色',
        severity: msg.severity ?? 'block',
        embedder: 'dsp',
        embedding: Array.from(incoming),
        sampleCount: 1,
        sourceItemId: msg.sourceItemId,
        createdAt: now,
        updatedAt: now,
      });
      clearTombstone('vp', id);
      await loadStateFromDb();
      return { ok: true, id, sampleCount: 1 };
    }

    case 'REMOVE_VOICEPRINT': {
      await db.voiceprints.delete(msg.id);
      recordTombstone('vp', msg.id);
      await loadStateFromDb();
      return { ok: true };
    }

    case 'SET_VOICEPRINT_SEVERITY': {
      if (msg.id.startsWith('preset:')) {
        const nextOverrides = {
          ...(config.voiceprintPresetOverrides ?? {}),
          [msg.id]: msg.severity,
        };
        config = { ...config, voiceprintPresetOverrides: nextOverrides };
        writeConfigToStorage(config, Date.now(), ['voiceprintPresetOverrides']);
        return { ok: true };
      }
      if (msg.severity === 'off') {
        await db.voiceprints.delete(msg.id);
        recordTombstone('vp', msg.id);
      } else {
        await db.voiceprints.update(msg.id, {
          severity: msg.severity,
          updatedAt: Date.now(),
        });
      }
      await loadStateFromDb();
      return { ok: true };
    }

    case 'CONVERT_AUDIO_SAMPLE': {
      let finalEmbedding = msg.embedding;
      let embedder: 'dsp' | 'clap' | 'neural' = 'dsp';

      // Compute CLAP embedding BEFORE opening the Dexie transaction so the transaction
      // never awaits non-IndexedDB async work.
      if (
        msg.direction === 'voiceprint_to_bgm' &&
        clapProvider.isReady() &&
        Array.isArray(msg.pcmInt16) &&
        msg.pcmInt16.length >= 24_000
      ) {
        try {
          const clapVec = await clapProvider.embedPcmInt16(msg.pcmInt16);
          finalEmbedding = Array.from(clapVec);
          embedder = 'clap';
        } catch (err) {
          console.warn('[AFP] CLAP embed failed during convert, falling back to DSP:', err);
        }
      }

      const result = await convertAudioSampleAtomic(db, {
        direction: msg.direction,
        sourceId: msg.sourceId,
        label: msg.label,
        severity: msg.severity,
        embedding: finalEmbedding,
        embedder,
        sourceItemId: msg.sourceItemId,
      });

      if (result.ok && result.id) {
        if (msg.direction === 'voiceprint_to_bgm') {
          clearTombstone('b', result.id);
          recordTombstone('vp', msg.sourceId);
        } else {
          clearTombstone('vp', result.id);
          recordTombstone('b', msg.sourceId);
        }
        await loadStateFromDb();
      }
      return result;
    }

    case 'MATCH_VOICEPRINT': {
      if (config.enableVoiceprintGuard === false || !Array.isArray(msg.windows) || msg.windows.length === 0) {
        const empty: MatchVoiceprintResponse = { ok: true, matched: false, score: 0 };
        return empty;
      }
      const bank = getEffectiveVoiceprintBank();
      if (bank.length === 0) {
        const empty: MatchVoiceprintResponse = { ok: true, matched: false, score: 0 };
        return empty;
      }

      const probeWindows = msg.windows
        .filter((w) => Array.isArray(w) && w.length > 0)
        .map((w) => new Float32Array(w));
      const res = matchVoiceprintWindows(probeWindows, bank, DEFAULT_VOICEPRINT_THRESHOLD, 'dsp');
      if (!res.matched || !res.anchor) {
        const miss: MatchVoiceprintResponse = {
          ok: true,
          matched: false,
          score: res.score,
          matchedWindowCount: res.matchedWindowCount,
        };
        return miss;
      }

      let escalatedByRhetoric = false;
      let rhetoricNotes: string[] | undefined;
      if (res.anchor.severity === 'penalty' && config.enableSlopRhetoricGuard !== false) {
        const rhetoric = evaluateSlopRhetoricSignal(msg.title, msg.author);
        if (rhetoric.matched) {
          escalatedByRhetoric = true;
          rhetoricNotes = rhetoric.notes;
        }
      }

      const reply: MatchVoiceprintResponse = {
        ok: true,
        matched: true,
        score: res.score,
        matchedWindowCount: res.matchedWindowCount,
        label: res.anchor.label,
        severity: res.anchor.severity,
        id: res.anchor.id,
        escalatedByRhetoric,
        rhetoricNotes,
      };
      return reply;
    }

    case 'REMOVE_VECTOR': {
      await db.vectors.delete(msg.id);
      recordTombstone('v', msg.id);
      await loadStateFromDb();
      return { ok: true };
    }

    case 'LIST_NEGATIVE_VECTORS': {
      const q = (msg.query ?? '').trim().toLowerCase();
      const sort = msg.sort === 'hits' ? 'hits' : 'recent';
      const offset = Math.max(0, Math.floor(msg.offset ?? 0));
      const limit = Math.max(1, Math.min(100, Math.floor(msg.limit ?? 20)));
      const allNeg = await db.vectors.where('polarity').equals('negative').toArray();
      const filtered = q
        ? allNeg.filter((v) => v.text.toLowerCase().includes(q))
        : allNeg;
      filtered.sort((a, b) => {
        if (sort === 'hits') {
          const diff = (b.hitCount ?? 0) - (a.hitCount ?? 0);
          if (diff !== 0) return diff;
        }
        return (b.createdAt ?? 0) - (a.createdAt ?? 0);
      });
      const slice = filtered.slice(offset, offset + limit).map((v) => ({
        id: v.id,
        text: v.text,
        hitCount: v.hitCount ?? 0,
        spitCount: v.spitCount ?? 0,
        weight: v.weight ?? 1,
        createdAt: v.createdAt ?? 0,
        platform: v.platform,
      }));
      return {
        items: slice,
        total: filtered.length,
        hasMore: offset + slice.length < filtered.length,
      };
    }

    case 'PURGE_RETIRED_VECTORS': {
      const now = Date.now();
      const negatives = await db.vectors.where('polarity').equals('negative').toArray();
      const retiredIds: string[] = [];
      for (const v of negatives) {
        const isEvicted = v.weight <= CURATOR_EVICT_WEIGHT;
        const lastActive = Math.max(v.lastHitAt, v.createdAt ?? 0);
        const isSoftForgot = (v.hitCount ?? 0) < 2 && now - lastActive > SOFT_FORGET_MS;
        if (isEvicted || isSoftForgot) {
          retiredIds.push(v.id);
        }
      }
      if (retiredIds.length > 0) {
        await db.vectors.bulkDelete(retiredIds);
        for (const id of retiredIds) {
          recordTombstone('v', id, now);
        }
        await loadStateFromDb();
      }
      return { ok: true, purged: retiredIds.length };
    }

    case 'RESTORE_VECTOR_WEIGHT': {
      const existing = await db.vectors.get(msg.id);
      if (existing) {
        await db.vectors.update(msg.id, {
          weight: 1.0,
          spitCount: 0,
          lastHitAt: Date.now(),
        });
        await loadStateFromDb();
      }
      return { ok: true };
    }

    case 'ADD_RULE': {
      const rawValues =
        msg.kind === 'keyword'
          ? msg.value.split(/[,，\n]/).map((s) => s.trim())
          : [msg.value.trim()];
      const values = rawValues.filter((v) => v.length > 0);
      const now = Date.now();
      let added = 0;

      for (const value of values) {
        clearTombstone('r', `${msg.kind}:${value}`);
        const existing = await db.rules
          .where('[kind+value]')
          .equals([msg.kind, value])
          .first();
        if (!existing) {
          await db.rules.add({
            kind: msg.kind,
            value,
            hitCount: 0,
            createdAt: now,
          });
          added += 1;
        }
      }

      await loadStateFromDb();
      return { ok: true, added };
    }

    case 'REMOVE_RULE': {
      const existing = await db.rules.get(msg.id);
      await db.rules.delete(msg.id);
      if (existing) {
        recordTombstone('r', `${existing.kind}:${existing.value}`);
      }
      await loadStateFromDb();
      return { ok: true };
    }

    case 'EXPORT_DATA': {
      const data = await exportPetDataFromDb(db, config);
      const res: ExportDataResponse = { ok: true, data };
      return res;
    }

    case 'IMPORT_DATA': {
      const payload = msg.data;
      if (!payload || !Array.isArray(payload.vectors)) {
        const res: ImportDataResponse = {
          ok: false,
          importedVectors: 0,
          importedRules: 0,
          importedBgm: 0,
          importedVoiceprints: 0,
          error: '备份文件格式不正确（缺少 vectors 数组）',
        };
        return res;
      }

      const mode = msg.mode ?? 'merge';
      const imported = await importPetDataIntoDb(db, payload, mode);
      for (const id of imported.importedVectorIds) clearTombstone('v', id);
      for (const id of imported.importedBgmIds) clearTombstone('b', id);
      for (const id of imported.importedVoiceprintIds) clearTombstone('vp', id);

      if (payload.config && typeof payload.config === 'object') {
        const importedKeys = Object.keys(payload.config) as Array<keyof FilterConfig>;
        config = {
          ...config,
          ...payload.config,
          inferenceTimeoutMs: Math.max(
            payload.config.inferenceTimeoutMs ?? DEFAULT_FILTER_CONFIG.inferenceTimeoutMs,
            DEFAULT_FILTER_CONFIG.inferenceTimeoutMs,
          ),
        };
        writeConfigToStorage(config, Date.now(), importedKeys);
      }

      await pruneNegativeBankIfNeeded();
      await loadStateFromDb();
      if (neuralProvider.isReady()) {
        void upgradeNgramVectorsToNeural().then(() => cleanupLegacyVectorSnippets());
      }

      const res: ImportDataResponse = {
        ok: true,
        importedVectors: imported.importedVectors,
        importedRules: imported.importedRules,
        importedBgm: imported.importedBgm,
        importedVoiceprints: imported.importedVoiceprints,
      };
      return res;
    }

    case 'GET_SYNC_SNAPSHOT': {
      const [vectors, rules, bgmFingerprints, voiceprints] = await Promise.all([
        db.vectors.toArray(),
        db.rules.toArray(),
        db.bgmFingerprints.toArray(),
        db.voiceprints.toArray(),
      ]);
      const snapshot: SyncSnapshot = {
        version: 1,
        updatedAt: Date.now(),
        configUpdatedAt: localSyncState.configUpdatedAt || undefined,
        configTs: localSyncState.configTs,
        config,
        rules: rules
          .filter(
            (r): r is typeof r & { kind: 'keyword' | 'author_block' | 'author_allow' } =>
              r.kind === 'keyword' || r.kind === 'author_block' || r.kind === 'author_allow',
          )
          .map((r) => ({ k: r.kind, v: r.value })),
        vectors: vectors.map((v) => ({
          id: v.id,
          p: v.polarity === 'positive' ? 'p' : 'n',
          pl: v.platform,
          iid: v.itemId,
          t: v.text.slice(0, 120),
          ...(v.zone ? { z: v.zone } : {}),
          w: v.weight,
          ...(v.hitCount ? { h: v.hitCount } : {}),
          ...(v.spitCount ? { s: v.spitCount } : {}),
          c: v.createdAt,
          l: v.lastHitAt,
        })),
        bgmFingerprints: bgmFingerprints
          .filter((b) => Array.isArray(b.embedding) && b.embedding.length > 0)
          .map((b) => {
            const { e, a } = encodeQuantizedEmbedding(b.embedding);
            return {
              id: b.id,
              l: b.label.slice(0, 40),
              s: b.severity === 'penalty' ? 'p' : 'b',
              m: b.embedder === 'clap' ? 'c' : 'd',
              e,
              a,
              c: b.createdAt,
            };
          }),
        voiceprints: voiceprints
          .filter((vp) => Array.isArray(vp.embedding) && vp.embedding.length > 0)
          .map((vp) => {
            const { e, a } = encodeQuantizedEmbedding(vp.embedding);
            return {
              id: vp.id,
              l: vp.label.slice(0, 40),
              s: vp.severity === 'penalty' ? 'p' : 'b',
              m: vp.embedder === 'neural' ? 'n' : 'd',
              e,
              a,
              ...(vp.sampleCount > 1 ? { n: vp.sampleCount } : {}),
              c: vp.createdAt,
              u: vp.updatedAt || vp.createdAt,
            };
          }),
        tombstones: localSyncState.tombstones,
      };
      return { ok: true, snapshot };
    }

    case 'APPLY_SYNC_SNAPSHOT': {
      const snap = msg.snapshot;
      if (!snap || snap.version !== 1) {
        return { ok: false, pulledVectors: 0, pulledBgm: 0, pulledVoiceprints: 0 };
      }

      mergeRemoteTombstones(snap.tombstones);

      const [existingVectors, existingRules, existingBgm, existingVp] = await Promise.all([
        db.vectors.toArray(),
        db.rules.toArray(),
        db.bgmFingerprints.toArray(),
        db.voiceprints.toArray(),
      ]);
      const existingVecMap = new Map(existingVectors.map((v) => [v.id, v]));
      const existingRuleMap = new Map(existingRules.map((r) => [`${r.kind}:${r.value}`, r]));
      const existingBgmMap = new Map(existingBgm.map((b) => [b.id, b]));
      const existingVpMap = new Map(existingVp.map((vp) => [vp.id, vp]));

      // 1. Apply tombstone deletions locally (LWW: delete wins only if newer than local item).
      const vecsToDelete: string[] = [];
      for (const v of existingVectors) {
        const deletedAt = localSyncState.tombstones.v[v.id];
        if (deletedAt && deletedAt > Math.max(v.createdAt, v.lastHitAt)) {
          vecsToDelete.push(v.id);
          existingVecMap.delete(v.id);
        }
      }
      if (vecsToDelete.length > 0) {
        await db.vectors.bulkDelete(vecsToDelete);
      }

      const rulesToDelete: number[] = [];
      for (const r of existingRules) {
        const key = `${r.kind}:${r.value}`;
        const deletedAt = localSyncState.tombstones.r[key];
        if (deletedAt && deletedAt > r.createdAt && typeof r.id === 'number') {
          rulesToDelete.push(r.id);
          existingRuleMap.delete(key);
        }
      }
      if (rulesToDelete.length > 0) {
        await db.rules.bulkDelete(rulesToDelete);
      }

      const bgmToDelete: string[] = [];
      for (const b of existingBgm) {
        const deletedAt = localSyncState.tombstones.b[b.id];
        if (deletedAt && deletedAt > b.createdAt) {
          bgmToDelete.push(b.id);
          existingBgmMap.delete(b.id);
        }
      }
      if (bgmToDelete.length > 0) {
        await db.bgmFingerprints.bulkDelete(bgmToDelete);
      }

      const vpToDelete: string[] = [];
      for (const vp of existingVp) {
        const deletedAt = localSyncState.tombstones.vp[vp.id];
        if (deletedAt && deletedAt > Math.max(vp.createdAt, vp.updatedAt || 0)) {
          vpToDelete.push(vp.id);
          existingVpMap.delete(vp.id);
        }
      }
      if (vpToDelete.length > 0) {
        await db.voiceprints.bulkDelete(vpToDelete);
      }

      // 2. Merge remote rules (skip rules superseded by a newer tombstone).
      const now = Date.now();
      for (const r of snap.rules) {
        const key = `${r.k}:${r.v}`;
        const deletedAt = localSyncState.tombstones.r[key];
        if (deletedAt && deletedAt >= snap.updatedAt) continue;
        if (!existingRuleMap.has(key)) {
          await db.rules.add({
            kind: r.k,
            value: r.v,
            hitCount: 0,
            createdAt: snap.updatedAt || now,
          });
        }
      }

      // 3. Merge remote BGM fingerprints with LWW conflict resolution.
      let pulledBgm = 0;
      if (Array.isArray(snap.bgmFingerprints)) {
        for (const b of snap.bgmFingerprints) {
          const deletedAt = localSyncState.tombstones.b[b.id];
          if (deletedAt && deletedAt > (b.c || 0)) continue;
          const localBgm = existingBgmMap.get(b.id);
          if (localBgm && localBgm.createdAt >= (b.c || 0)) continue;
          if (typeof b.e === 'string' && b.e.length > 0) {
            try {
              const embedding = decodeQuantizedEmbedding(b.e, b.a);
              if (embedding.length > 0) {
                await db.bgmFingerprints.put({
                  id: b.id,
                  label: b.l || '罐头 BGM',
                  severity: b.s === 'p' ? 'penalty' : 'block',
                  embedder: b.m === 'c' ? 'clap' : 'dsp',
                  embedding,
                  createdAt: b.c || now,
                });
                pulledBgm += 1;
              }
            } catch {
              // Skip malformed quantized entry.
            }
          }
        }
      }

      // 3b. Merge remote custom voiceprints with LWW conflict resolution.
      let pulledVoiceprints = 0;
      if (Array.isArray(snap.voiceprints)) {
        for (const vp of snap.voiceprints) {
          const remoteTs = Math.max(vp.c || 0, vp.u || 0);
          const deletedAt = localSyncState.tombstones.vp[vp.id];
          if (deletedAt && deletedAt > remoteTs) continue;
          const localVp = existingVpMap.get(vp.id);
          if (localVp && Math.max(localVp.createdAt, localVp.updatedAt || 0) >= remoteTs) continue;
          if (typeof vp.e === 'string' && vp.e.length > 0) {
            try {
              const embedding = decodeQuantizedEmbedding(vp.e, vp.a);
              if (embedding.length > 0) {
                await db.voiceprints.put({
                  id: vp.id,
                  label: vp.l || 'AI 合成音色',
                  severity: vp.s === 'p' ? 'penalty' : 'block',
                  embedder: vp.m === 'n' ? 'neural' : 'dsp',
                  embedding,
                  sampleCount: typeof vp.n === 'number' && vp.n >= 1 ? Math.floor(vp.n) : 1,
                  createdAt: vp.c || now,
                  updatedAt: vp.u || vp.c || now,
                });
                pulledVoiceprints += 1;
              }
            } catch {
              // Skip malformed quantized entry.
            }
          }
        }
      }

      // 4. Merge config via field-level LWW (edits to different fields on different devices both survive).
      const cfgMerge = mergeConfigFieldLww(
        config,
        localSyncState.configTs,
        snap.config,
        snap.configTs,
        snap.configUpdatedAt ?? 0,
        existingVectors.length === 0,
      );
      localSyncState.configTs = cfgMerge.mergedTs;
      if (cfgMerge.changed) {
        config = cfgMerge.merged;
        writeConfigToStorage(config, Math.max(localSyncState.configUpdatedAt, snap.configUpdatedAt ?? 0));
      } else {
        persistLocalSyncState();
      }

      // 5. Resolve vector conflicts (LWW on weight/lastHitAt) & re-embed missing remote vectors.
      const missing: typeof snap.vectors = [];
      let pulledVectors = 0;
      for (const s of snap.vectors) {
        const deletedAt = localSyncState.tombstones.v[s.id];
        if (deletedAt && deletedAt > Math.max(s.c, s.l)) continue;

        const existing = existingVecMap.get(s.id);
        if (existing) {
          if (s.l > existing.lastHitAt) {
            await db.vectors.update(s.id, {
              weight: s.w,
              hitCount: Math.max(existing.hitCount ?? 0, s.h ?? 0),
              spitCount: Math.max(existing.spitCount ?? 0, s.s ?? 0),
              lastHitAt: s.l,
            });
            pulledVectors += 1;
          }
        } else if (s.t.trim().length > 0) {
          missing.push(s);
        }
      }

      if (missing.length > 0) {
        const provider = getActiveProvider();
        // Use small chunks (4) so single-threaded WASM stays responsive during sync pull.
        const CHUNK = 4;
        for (let i = 0; i < missing.length; i += CHUNK) {
          const slice = missing.slice(i, i + CHUNK);
          try {
            const embeddings = await provider.embedTexts(slice.map((s) => s.t));
            for (let j = 0; j < slice.length; j++) {
              const s = slice[j];
              await db.vectors.put({
                id: s.id,
                polarity: s.p === 'p' ? 'positive' : 'negative',
                platform: s.pl,
                itemId: s.iid,
                text: s.t,
                zone: s.z,
                embedding: Array.from(embeddings[j]),
                embedder: provider.mode ?? 'neural',
                weight: s.w,
                hitCount: s.h ?? 0,
                spitCount: s.s ?? 0,
                createdAt: s.c,
                lastHitAt: s.l,
              });
              pulledVectors += 1;
            }
          } catch (err) {
            console.warn('[AFP] Sync pull re-embed chunk failed:', err);
          }
        }
      }

      await pruneNegativeBankIfNeeded();
      await loadStateFromDb();
      if (neuralProvider.isReady()) {
        void upgradeNgramVectorsToNeural().then(() => cleanupLegacyVectorSnippets());
      }
      return { ok: true, pulledVectors, pulledBgm, pulledVoiceprints };
    }
  }
}

/**
 * One-time idempotent migration after unifying all devices onto WASM + q8:
 * re-embed existing vectors so any embeddings previously produced by buggy
 * WebGPU + q8 dequantization are replaced with clean WASM q8 embeddings.
 */
async function reembedLegacyWebGpuVectorsIfNeeded(): Promise<void> {
  if (!neuralProvider.isReady()) return;
  try {
    if (window.localStorage.getItem('afp_wasm_reembed_v1') === '1') return;
  } catch {
    return;
  }

  const all = await db.vectors.toArray();
  if (all.length === 0) {
    try {
      window.localStorage.setItem('afp_wasm_reembed_v1', '1');
    } catch {
      // Ignore storage error.
    }
    return;
  }

  let updated = 0;
  let allSucceeded = true;
  const CHUNK = 4;
  for (let i = 0; i < all.length; i += CHUNK) {
    const slice = all.slice(i, i + CHUNK);
    const cleanTexts = slice.map((v) => v.text.split(' | ')[0].trim() || v.text);
    try {
      const embeddings = await neuralProvider.embedTexts(cleanTexts);
      for (let j = 0; j < slice.length; j++) {
        await db.vectors.update(slice[j].id, {
          text: cleanTexts[j],
          embedding: Array.from(embeddings[j]),
          embedder: 'neural',
        });
        updated += 1;
      }
    } catch {
      allSucceeded = false;
    }
  }

  if (updated > 0) {
    console.info(`[AFP] Re-embedded ${updated} vectors on unified WASM q8 backend`);
    await loadStateFromDb();
  }
  if (allSucceeded) {
    try {
      window.localStorage.setItem('afp_wasm_reembed_v1', '1');
    } catch {
      // Ignore storage error.
    }
  }
}

void (async () => {
  await loadStateFromDb();
  const ok = await neuralProvider.init();
  if (ok) {
    await reembedLegacyWebGpuVectorsIfNeeded();
    await upgradeNgramVectorsToNeural();
    await cleanupLegacyVectorSnippets();
  }
  if (config.enableAudioClap) {
    void clapProvider.init();
  }
})();

browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
  const message = rawMessage as (ExtensionMessage & { target?: string }) | undefined;
  if (message?.target !== 'offscreen') return false;
  void handleMessage(message)
    .then(sendResponse)
    .catch(() => sendResponse({ ok: false }));
  return true;
});
