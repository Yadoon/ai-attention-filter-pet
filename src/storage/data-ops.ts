import { l2Normalize } from '@/engine/l2-vector';
import { mergeVoiceprintCentroid } from '@/engine/voiceprint';
import type {
  BgmFingerprintRecord,
  DailyStatRecord,
  RuleRecord,
  VectorRecord,
  VoiceprintRecord,
} from '@/storage/db';
import type { FilterConfig } from '@/types/item';
import type { PetDataBackup } from '@/types/messages';

export interface TableLike<T, K> {
  toArray(): Promise<T[]>;
  get(key: K): Promise<T | undefined>;
  put(item: T): Promise<unknown>;
  bulkPut(items: T[]): Promise<unknown>;
  add(item: Omit<T, 'id'> | T): Promise<unknown>;
  delete(key: K): Promise<unknown>;
  clear(): Promise<unknown>;
  update(key: K, changes: Partial<T>): Promise<unknown>;
  where(index: string): {
    equals(val: unknown): {
      first(): Promise<T | undefined>;
    };
  };
}

export interface PetDatabaseLike {
  vectors: TableLike<VectorRecord, string>;
  rules: TableLike<RuleRecord, number>;
  stats: TableLike<DailyStatRecord, string>;
  bgmFingerprints: TableLike<BgmFingerprintRecord, string>;
  voiceprints: TableLike<VoiceprintRecord, string>;
  transaction<T>(mode: 'r' | 'rw', ...args: unknown[]): Promise<T>;
}

export interface SaveVectorRecordParams {
  id: string;
  polarity: 'negative' | 'positive';
  platform: VectorRecord['platform'];
  itemId: string;
  text: string;
  zone?: string;
  embedding: number[];
  embedder?: 'neural' | 'ngram';
  weight?: number;
  now?: number;
}

export interface SaveVectorRecordResult {
  ok: boolean;
  id?: string;
  error?: string;
}

/**
 * Persist a semantic negative/positive anchor vector to IndexedDB/Dexie.
 * Never returns `{ ok: true, id }` unless `put()` actually succeeded.
 */
export async function saveVectorRecordToDb(
  database: Pick<PetDatabaseLike, 'vectors'>,
  params: SaveVectorRecordParams,
): Promise<SaveVectorRecordResult> {
  if (
    !params.id ||
    !Array.isArray(params.embedding) ||
    params.embedding.length === 0 ||
    params.embedding.some((v) => typeof v !== 'number' || !Number.isFinite(v))
  ) {
    return { ok: false, error: 'invalid-vector-record' };
  }
  const now = params.now ?? Date.now();
  try {
    await database.vectors.put({
      id: params.id,
      polarity: params.polarity,
      platform: params.platform,
      itemId: params.itemId,
      text: params.text,
      zone: params.zone,
      embedding: params.embedding,
      embedder: params.embedder ?? 'neural',
      weight: params.weight ?? 1.0,
      createdAt: now,
      lastHitAt: now,
    });
    return { ok: true, id: params.id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'vector-put-failed',
    };
  }
}

export interface SaveBgmFingerprintParams {
  label: string;
  severity?: 'block' | 'penalty';
  embedding: number[];
  embedder?: 'dsp' | 'clap';
  sourceItemId?: string;
  now?: number;
}

export interface SaveBgmFingerprintResult {
  ok: boolean;
  id?: string;
  embedder?: 'dsp' | 'clap';
  error?: string;
}

export interface SaveVoiceprintParams {
  label: string;
  severity?: 'block' | 'penalty';
  embedding: number[];
  sourceItemId?: string;
  appendToId?: string;
  now?: number;
}

export interface SaveVoiceprintResult {
  ok: boolean;
  id?: string;
  sampleCount?: number;
  error?: string;
}

/**
 * Persist a BGM fingerprint record to IndexedDB/Dexie.
 * Never returns `{ ok: true, id }` unless `put()` actually succeeded.
 */
export async function saveBgmFingerprintToDb(
  database: Pick<PetDatabaseLike, 'bgmFingerprints'>,
  params: SaveBgmFingerprintParams,
): Promise<SaveBgmFingerprintResult> {
  if (
    !Array.isArray(params.embedding) ||
    params.embedding.length === 0 ||
    params.embedding.some((v) => typeof v !== 'number' || !Number.isFinite(v))
  ) {
    return { ok: false, error: 'invalid-embedding' };
  }
  const now = params.now ?? Date.now();
  const id = `bgm:${now}:${Math.random().toString(36).slice(2, 6)}`;
  const embedder: 'dsp' | 'clap' = params.embedder === 'clap' ? 'clap' : 'dsp';
  try {
    await database.bgmFingerprints.put({
      id,
      label: params.label.trim() || '罐头 BGM',
      severity: params.severity ?? 'block',
      embedder,
      embedding: params.embedding,
      sourceItemId: params.sourceItemId,
      createdAt: now,
    });
    return { ok: true, id, embedder };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'bgm-put-failed',
    };
  }
}

/**
 * Persist (or append to) a voiceprint record in IndexedDB/Dexie.
 * Never returns `{ ok: true, id }` unless the DB write actually succeeded.
 */
export async function saveVoiceprintToDb(
  database: Pick<PetDatabaseLike, 'voiceprints'>,
  params: SaveVoiceprintParams,
): Promise<SaveVoiceprintResult> {
  if (
    !Array.isArray(params.embedding) ||
    params.embedding.length === 0 ||
    params.embedding.some((v) => typeof v !== 'number' || !Number.isFinite(v))
  ) {
    return { ok: false, error: 'invalid-embedding' };
  }
  const now = params.now ?? Date.now();
  const incoming = l2Normalize(new Float32Array(params.embedding));
  try {
    if (params.appendToId) {
      const existing = await database.voiceprints.get(params.appendToId);
      if (existing) {
        const merged = mergeVoiceprintCentroid(
          new Float32Array(existing.embedding),
          existing.sampleCount ?? 1,
          incoming,
        );
        const nextCount = (existing.sampleCount ?? 1) + 1;
        await database.voiceprints.update(existing.id, {
          embedding: Array.from(merged),
          sampleCount: nextCount,
          updatedAt: now,
        });
        return { ok: true, id: existing.id, sampleCount: nextCount };
      }
    }

    const id = `vp:${now}:${Math.random().toString(36).slice(2, 6)}`;
    await database.voiceprints.put({
      id,
      label: params.label.trim() || 'AI 合成音色',
      severity: params.severity ?? 'block',
      embedder: 'dsp',
      embedding: Array.from(incoming),
      sampleCount: 1,
      sourceItemId: params.sourceItemId,
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true, id, sampleCount: 1 };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'voiceprint-put-failed',
    };
  }
}

export interface ConvertAudioSampleParams {
  direction: 'voiceprint_to_bgm' | 'bgm_to_voiceprint';
  sourceId: string;
  label: string;
  severity?: 'block' | 'penalty';
  embedding: number[];
  embedder?: 'dsp' | 'clap' | 'neural';
  sourceItemId?: string;
  now?: number;
}

export interface ConvertAudioSampleResult {
  ok: boolean;
  id?: string;
  embedder?: 'dsp' | 'clap' | 'neural';
  error?: string;
}

/**
 * Atomically convert a saved audio record between voiceprints and bgmFingerprints
 * inside a single IndexedDB/Dexie read-write transaction.
 *
 * Writes the target record FIRST and deletes the source record SECOND so that any
 * failure aborts the transaction and rolls back completely (never losing both).
 */
export async function convertAudioSampleAtomic(
  database: PetDatabaseLike,
  params: ConvertAudioSampleParams,
): Promise<ConvertAudioSampleResult> {
  if (!params.sourceId || typeof params.sourceId !== 'string') {
    return { ok: false, error: 'invalid-source-id' };
  }
  if (
    !Array.isArray(params.embedding) ||
    params.embedding.length === 0 ||
    params.embedding.some((v) => typeof v !== 'number' || !Number.isFinite(v))
  ) {
    return { ok: false, error: 'invalid-embedding' };
  }

  const now = params.now ?? Date.now();
  const suffix = Math.random().toString(36).slice(2, 6);

  try {
    if (params.direction === 'voiceprint_to_bgm') {
      const id = `bgm:${now}:${suffix}`;
      const embedder: 'dsp' | 'clap' = params.embedder === 'clap' ? 'clap' : 'dsp';
      const record: BgmFingerprintRecord = {
        id,
        label: params.label.trim() || '罐头 BGM',
        severity: params.severity ?? 'block',
        embedder,
        embedding: params.embedding,
        sourceItemId: params.sourceItemId,
        createdAt: now,
      };
      await database.transaction(
        'rw',
        database.bgmFingerprints,
        database.voiceprints,
        async () => {
          await database.bgmFingerprints.put(record);
          await database.voiceprints.delete(params.sourceId);
        },
      );
      return { ok: true, id, embedder };
    }

    const id = `vp:${now}:${suffix}`;
    const normalized = Array.from(l2Normalize(new Float32Array(params.embedding)));
    const embedder: 'dsp' | 'neural' = params.embedder === 'neural' ? 'neural' : 'dsp';
    const record: VoiceprintRecord = {
      id,
      label: params.label.trim() || 'AI 合成音色',
      severity: params.severity ?? 'block',
      embedder,
      embedding: normalized,
      sampleCount: 1,
      sourceItemId: params.sourceItemId,
      createdAt: now,
      updatedAt: now,
    };
    await database.transaction(
      'rw',
      database.bgmFingerprints,
      database.voiceprints,
      async () => {
        await database.voiceprints.put(record);
        await database.bgmFingerprints.delete(params.sourceId);
      },
    );
    return { ok: true, id, embedder };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'convert-transaction-failed',
    };
  }
}

export async function exportPetDataFromDb(
  database: PetDatabaseLike,
  config: FilterConfig,
): Promise<PetDataBackup> {
  const [vectors, rules, stats, bgmFingerprints, voiceprints] = await Promise.all([
    database.vectors.toArray(),
    database.rules.toArray(),
    database.stats.toArray(),
    database.bgmFingerprints.toArray(),
    database.voiceprints.toArray(),
  ]);
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    config,
    vectors,
    rules,
    stats,
    bgmFingerprints,
    voiceprints,
  };
}

export interface ImportPetDataResult {
  importedVectors: number;
  importedRules: number;
  importedBgm: number;
  importedVoiceprints: number;
  importedVectorIds: string[];
  importedBgmIds: string[];
  importedVoiceprintIds: string[];
}

export async function importPetDataIntoDb(
  database: PetDatabaseLike,
  payload: PetDataBackup,
  mode: 'merge' | 'replace' = 'merge',
): Promise<ImportPetDataResult> {
  const now = Date.now();
  const validVectors = payload.vectors.filter(
    (v) =>
      v &&
      typeof v.id === 'string' &&
      (v.polarity === 'negative' || v.polarity === 'positive') &&
      typeof v.text === 'string' &&
      Array.isArray(v.embedding) &&
      v.embedding.length > 0,
  );
  const validRules = Array.isArray(payload.rules)
    ? payload.rules.filter(
        (r) => r && typeof r.kind === 'string' && typeof r.value === 'string',
      )
    : [];
  const validStats = Array.isArray(payload.stats)
    ? payload.stats.filter((s) => s && typeof s.date === 'string')
    : [];
  const validBgm = Array.isArray(payload.bgmFingerprints)
    ? payload.bgmFingerprints.filter(
        (b) =>
          b &&
          typeof b.id === 'string' &&
          typeof b.label === 'string' &&
          Array.isArray(b.embedding) &&
          b.embedding.length > 0,
      )
    : [];
  const validVoiceprints: VoiceprintRecord[] = Array.isArray(payload.voiceprints)
    ? payload.voiceprints
        .filter(
          (vp) =>
            vp &&
            typeof vp.id === 'string' &&
            typeof vp.label === 'string' &&
            Array.isArray(vp.embedding) &&
            vp.embedding.length > 0,
        )
        .map((vp) => ({
          id: vp.id,
          label: vp.label.trim() || 'AI 合成音色',
          severity: vp.severity === 'penalty' ? 'penalty' : 'block',
          embedder: vp.embedder === 'neural' ? 'neural' : 'dsp',
          embedding: vp.embedding,
          sampleCount:
            typeof vp.sampleCount === 'number' && vp.sampleCount >= 1
              ? Math.floor(vp.sampleCount)
              : 1,
          sourceItemId: vp.sourceItemId,
          createdAt: typeof vp.createdAt === 'number' ? vp.createdAt : now,
          updatedAt:
            typeof vp.updatedAt === 'number'
              ? vp.updatedAt
              : typeof vp.createdAt === 'number'
                ? vp.createdAt
                : now,
        }))
    : [];

  let importedRules = 0;

  await database.transaction(
    'rw',
    [
      database.vectors,
      database.rules,
      database.stats,
      database.bgmFingerprints,
      database.voiceprints,
    ],
    async () => {
      if (mode === 'replace') {
        await Promise.all([
          database.vectors.clear(),
          database.rules.clear(),
          database.stats.clear(),
          database.bgmFingerprints.clear(),
          database.voiceprints.clear(),
        ]);
      }

      if (validVectors.length > 0) {
        await database.vectors.bulkPut(validVectors);
      }

      if (validBgm.length > 0) {
        await database.bgmFingerprints.bulkPut(validBgm);
      }

      if (validVoiceprints.length > 0) {
        await database.voiceprints.bulkPut(validVoiceprints);
      }

      for (const rule of validRules) {
        const existing = await database.rules
          .where('[kind+value]')
          .equals([rule.kind, rule.value])
          .first();
        if (!existing) {
          const { id: _ignored, ...rest } = rule;
          await database.rules.add(rest);
          importedRules += 1;
        }
      }

      for (const stat of validStats) {
        const existing = await database.stats.get(stat.date);
        if (!existing) {
          await database.stats.put(stat);
        } else {
          await database.stats.update(stat.date, {
            eatenCount: Math.max(existing.eatenCount, stat.eatenCount),
            spitCount: Math.max(existing.spitCount, stat.spitCount),
          });
        }
      }
    },
  );

  return {
    importedVectors: validVectors.length,
    importedRules,
    importedBgm: validBgm.length,
    importedVoiceprints: validVoiceprints.length,
    importedVectorIds: validVectors.map((v) => v.id),
    importedBgmIds: validBgm.map((b) => b.id),
    importedVoiceprintIds: validVoiceprints.map((vp) => vp.id),
  };
}
