import type {
  BgmFingerprintRecord,
  DailyStatRecord,
  RuleRecord,
  VectorRecord,
  VoiceprintRecord,
} from '@/storage/db';
import type { SyncSnapshot } from '@/storage/sync-codec';
import type { SponsorSegment } from '@/engine/sponsorblock';
import type { ActiveUpdateBanner } from '@/engine/update-notice';
import type { FilterConfig, FilterDecision, NormalizedItem } from './item';

export interface PetDataBackup {
  schemaVersion: 1;
  exportedAt: string;
  config?: Partial<FilterConfig>;
  vectors: VectorRecord[];
  rules: RuleRecord[];
  stats: DailyStatRecord[];
  bgmFingerprints?: BgmFingerprintRecord[];
  voiceprints?: VoiceprintRecord[];
}

export type ExtensionMessage =
  | { type: 'EVALUATE_BATCH'; items: NormalizedItem[] }
  | { type: 'FEED_ITEM'; item: NormalizedItem; blockAuthor?: boolean }
  | { type: 'SPIT_ITEM'; item: NormalizedItem; matchedAnchorId?: string; matchedAnchorIds?: string[] }
  | { type: 'UNDO_FEED'; itemId: string }
  | { type: 'GET_STATUS' }
  | { type: 'RETRY_MODEL_LOAD' }
  | { type: 'UPDATE_CONFIG'; patch: Partial<FilterConfig> }
  | { type: 'ADD_RULE'; kind: 'keyword' | 'author_block'; value: string }
  | { type: 'REMOVE_RULE'; id: number }
  | { type: 'REMOVE_VECTOR'; id: string }
  | {
      type: 'LIST_NEGATIVE_VECTORS';
      query?: string;
      sort?: 'recent' | 'hits';
      offset?: number;
      limit?: number;
    }
  | { type: 'PURGE_RETIRED_VECTORS' }
  | { type: 'RESTORE_VECTOR_WEIGHT'; id: string }
  | { type: 'EXPORT_DATA' }
  | { type: 'IMPORT_DATA'; data: PetDataBackup; mode?: 'merge' | 'replace' }
  | { type: 'GET_SYNC_SNAPSHOT' }
  | { type: 'APPLY_SYNC_SNAPSHOT'; snapshot: SyncSnapshot }
  | { type: 'SYNC_NOW'; direction?: 'both' | 'pull' }
  | {
      type: 'ADD_BGM_FINGERPRINT';
      label: string;
      severity?: 'block' | 'penalty';
      embedding: number[];
      pcmInt16?: number[];
      sourceItemId?: string;
    }
  | { type: 'REMOVE_BGM_FINGERPRINT'; id: string }
  | { type: 'SET_BGM_SEVERITY'; id: string; severity: 'block' | 'penalty' }
  | { type: 'MATCH_BGM_FINGERPRINT'; embedding: number[]; pcmInt16?: number[] }
  | {
      type: 'ADD_VOICEPRINT';
      label: string;
      severity?: 'block' | 'penalty';
      embedding: number[];
      appendToId?: string;
      sourceItemId?: string;
    }
  | { type: 'REMOVE_VOICEPRINT'; id: string }
  | { type: 'SET_VOICEPRINT_SEVERITY'; id: string; severity: 'block' | 'penalty' | 'off' }
  | { type: 'MATCH_VOICEPRINT'; windows: number[][]; title?: string; author?: string }
  | {
      type: 'CONVERT_AUDIO_SAMPLE';
      direction: 'voiceprint_to_bgm' | 'bgm_to_voiceprint';
      sourceId: string;
      label: string;
      severity?: 'block' | 'penalty';
      embedding: number[];
      pcmInt16?: number[];
      sourceItemId?: string;
    }
  | { type: 'GET_SPONSOR_SEGMENTS'; bvid: string }
  | { type: 'FETCH_MEDIA_RANGE'; url: string; maxBytes?: number }
  | { type: 'GET_UPDATE_NOTICE' }
  | { type: 'DISMISS_UPDATE_NOTICE'; kind: 'just_updated' | 'update_available'; version: string };

export interface UpdateNoticeResponse {
  ok: boolean;
  currentVersion: string;
  isStoreInstall: boolean;
  banner: ActiveUpdateBanner | null;
}

export interface BgmFingerprintSummary {
  id: string;
  label: string;
  severity: 'block' | 'penalty';
  embedder: 'dsp' | 'clap';
}

export interface VoiceprintSummary {
  id: string;
  label: string;
  severity: 'block' | 'penalty' | 'off';
  embedder: 'dsp' | 'neural';
  sampleCount: number;
  isPreset?: boolean;
  group?: string;
}

export interface RuleSummary {
  id: number;
  kind: 'keyword' | 'author_block';
  value: string;
}

export interface AnchorSummary {
  id: string;
  title: string;
}

export interface NegativeVectorSummary {
  id: string;
  text: string;
  hitCount: number;
  spitCount: number;
  weight: number;
  createdAt: number;
  platform: 'bilibili' | 'xiaohongshu' | 'douyin';
}

export interface ListNegativeVectorsResponse {
  items: NegativeVectorSummary[];
  total: number;
  hasMore: boolean;
}

export interface EvictedAnchorSummary {
  id: string;
  title: string;
  spitCount: number;
}

export interface MemoryHealthSummary {
  slowCount: number;
  fastCount: number;
  softForgotCount: number;
  evictedCount: number;
  evictedItems: EvictedAnchorSummary[];
}

export interface KeywordCount {
  word: string;
  count: number;
}

export interface RecentEatenEntry {
  itemId: string;
  platform?: 'bilibili' | 'xiaohongshu' | 'douyin';
  title: string;
  author?: string;
  url?: string;
  zone?: string;
  reason: string;
  matchedAnchorId?: string;
  timestamp: number;
}

export interface EvolutionBranchStatus {
  skinId: 'owl-stardust' | 'owl-dream' | 'owl-moss' | 'owl-frost' | 'owl-thunder' | 'owl-ink';
  name: string;
  tag: string;
  unlocked: boolean;
  hint: string;
}

export interface PetGrowthSummary {
  level: number;
  exp: number;
  nextLevelExp: number;
  progressPct: number;
  totalStashed: number;
  activeDays: number;
  nightStashed: number;
  unlockedCount: number;
  branches: EvolutionBranchStatus[];
}

export interface PetStatus {
  modelReady: boolean;
  modelLoading: boolean;
  modelError?: string | null;
  clapReady: boolean;
  clapLoading: boolean;
  backend: 'webgpu' | 'wasm' | 'ngram';
  todayEaten: number;
  negativeCount: number;
  positiveCount: number;
  authorFeedCounts: Record<string, number>;
  topKeywords: KeywordCount[];
  recentEaten: RecentEatenEntry[];
  rules: RuleSummary[];
  positiveAnchors: AnchorSummary[];
  bgmFingerprints: BgmFingerprintSummary[];
  voiceprints?: VoiceprintSummary[];
  memoryHealth?: MemoryHealthSummary;
  growth?: PetGrowthSummary;
  config: FilterConfig;
}

export type EvaluateBatchResponse = {
  decisions: FilterDecision[];
  degraded: boolean;
};

export type FeedItemResponse = {
  ok: boolean;
  authorFeedCount: number;
  suggestBlockAuthor: boolean;
};

export type ExportDataResponse = {
  ok: boolean;
  data?: PetDataBackup;
};

export type ImportDataResponse = {
  ok: boolean;
  importedVectors: number;
  importedRules: number;
  importedBgm?: number;
  importedVoiceprints?: number;
  error?: string;
};

export type SyncNowResponse = {
  ok: boolean;
  direction?: 'both' | 'pull';
  syncedVectors: number;
  pulledVectors: number;
  remoteVectors?: number;
  syncedBgm?: number;
  pulledBgm?: number;
  syncedVoiceprints?: number;
  pulledVoiceprints?: number;
  error?: string;
};

export type ConvertAudioSampleResponse = {
  ok: boolean;
  id?: string;
  embedder?: 'dsp' | 'clap' | 'neural';
  error?: string;
};

export type MatchBgmResponse = {
  ok: boolean;
  matched: boolean;
  score: number;
  label?: string;
  severity?: 'block' | 'penalty';
  id?: string;
};

export type MatchVoiceprintResponse = {
  ok: boolean;
  matched: boolean;
  score: number;
  matchedWindowCount?: number;
  label?: string;
  severity?: 'block' | 'penalty';
  id?: string;
  /** True when a 'penalty' voiceprint was escalated to block via pseudo-causal/slop rhetoric fusion. */
  escalatedByRhetoric?: boolean;
  rhetoricNotes?: string[];
};

export type SponsorSegmentsResponse = {
  ok: boolean;
  segments: SponsorSegment[];
};

export type FetchMediaRangeResponse = {
  ok: boolean;
  base64?: string;
  contentType?: string;
  error?: string;
};
