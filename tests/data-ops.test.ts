import { describe, expect, it } from 'vitest';
import {
  convertAudioSampleAtomic,
  exportPetDataFromDb,
  importPetDataIntoDb,
  type PetDatabaseLike,
  type TableLike,
} from '@/storage/data-ops';
import type {
  BgmFingerprintRecord,
  DailyStatRecord,
  RuleRecord,
  VectorRecord,
  VoiceprintRecord,
} from '@/storage/db';
import { DEFAULT_FILTER_CONFIG } from '@/types/item';

class InMemoryTable<T extends Record<string, unknown>, K extends string | number>
  implements TableLike<T, K>
{
  private rows = new Map<K, T>();
  private nextAutoId = 1;
  failNextPut: Error | null = null;
  failNextDelete: Error | null = null;

  constructor(private readonly keyField: keyof T, private readonly autoIncrement = false) {}

  snapshot(): Map<K, T> {
    return new Map(
      Array.from(this.rows.entries()).map(([k, v]) => [k, structuredClone(v)]),
    );
  }

  restore(snap: Map<K, T>): void {
    this.rows = snap;
  }

  async toArray(): Promise<T[]> {
    return Array.from(this.rows.values()).map((v) => structuredClone(v));
  }

  async get(key: K): Promise<T | undefined> {
    const val = this.rows.get(key);
    return val ? structuredClone(val) : undefined;
  }

  async put(item: T): Promise<unknown> {
    if (this.failNextPut) {
      const err = this.failNextPut;
      this.failNextPut = null;
      throw err;
    }
    const key = item[this.keyField] as K;
    this.rows.set(key, structuredClone(item));
    return key;
  }

  async bulkPut(items: T[]): Promise<unknown> {
    for (const item of items) {
      await this.put(item);
    }
    return undefined;
  }

  async add(item: Omit<T, 'id'> | T): Promise<unknown> {
    const copy = structuredClone(item) as T;
    if (this.autoIncrement && copy[this.keyField] == null) {
      (copy as Record<string, unknown>)[this.keyField as string] = this.nextAutoId++;
    }
    return this.put(copy);
  }

  async delete(key: K): Promise<unknown> {
    if (this.failNextDelete) {
      const err = this.failNextDelete;
      this.failNextDelete = null;
      throw err;
    }
    this.rows.delete(key);
    return undefined;
  }

  async clear(): Promise<unknown> {
    this.rows.clear();
    return undefined;
  }

  async update(key: K, changes: Partial<T>): Promise<unknown> {
    const existing = this.rows.get(key);
    if (!existing) return 0;
    this.rows.set(key, { ...existing, ...structuredClone(changes) });
    return 1;
  }

  where(index: string) {
    return {
      equals: (val: unknown) => ({
        first: async (): Promise<T | undefined> => {
          if (index === '[kind+value]' && Array.isArray(val)) {
            const [kind, value] = val;
            for (const row of this.rows.values()) {
              if (row.kind === kind && row.value === value) {
                return structuredClone(row);
              }
            }
          }
          return undefined;
        },
      }),
    };
  }
}

function createTransactionalFakeDb() {
  const vectors = new InMemoryTable<VectorRecord & Record<string, unknown>, string>('id');
  const rules = new InMemoryTable<RuleRecord & Record<string, unknown>, number>('id', true);
  const stats = new InMemoryTable<DailyStatRecord & Record<string, unknown>, string>('date');
  const bgmFingerprints = new InMemoryTable<BgmFingerprintRecord & Record<string, unknown>, string>(
    'id',
  );
  const voiceprints = new InMemoryTable<VoiceprintRecord & Record<string, unknown>, string>('id');

  const db: PetDatabaseLike = {
    vectors: vectors as unknown as TableLike<VectorRecord, string>,
    rules: rules as unknown as TableLike<RuleRecord, number>,
    stats: stats as unknown as TableLike<DailyStatRecord, string>,
    bgmFingerprints: bgmFingerprints as unknown as TableLike<BgmFingerprintRecord, string>,
    voiceprints: voiceprints as unknown as TableLike<VoiceprintRecord, string>,
    async transaction<T>(_mode: 'r' | 'rw', ...args: unknown[]): Promise<T> {
      const fn = args[args.length - 1] as () => Promise<T>;
      const snaps = {
        vectors: vectors.snapshot(),
        rules: rules.snapshot(),
        stats: stats.snapshot(),
        bgm: bgmFingerprints.snapshot(),
        vp: voiceprints.snapshot(),
      };
      try {
        return await fn();
      } catch (err) {
        // Real IndexedDB/Dexie transaction abort rollback semantics.
        vectors.restore(snaps.vectors);
        rules.restore(snaps.rules);
        stats.restore(snaps.stats);
        bgmFingerprints.restore(snaps.bgm);
        voiceprints.restore(snaps.vp);
        throw err;
      }
    },
  };

  return { db, vectors, rules, stats, bgmFingerprints, voiceprints };
}

describe('data-ops: atomic audio conversion & backup round-trip', () => {
  it('atomically converts voiceprint to BGM and rolls back completely if write fails', async () => {
    const { db, bgmFingerprints, voiceprints } = createTransactionalFakeDb();
    await voiceprints.put({
      id: 'vp:orig',
      label: '营销号男声',
      severity: 'block',
      embedder: 'dsp',
      embedding: [0.5, 0.5, 0.5, 0.5],
      sampleCount: 1,
      createdAt: 1000,
      updatedAt: 1000,
    });

    // Simulate a DB write failure on bgmFingerprints.put
    bgmFingerprints.failNextPut = new Error('QuotaExceededError');
    const failed = await convertAudioSampleAtomic(db, {
      direction: 'voiceprint_to_bgm',
      sourceId: 'vp:orig',
      label: '误判配乐',
      embedding: [0.1, 0.2, 0.3, 0.4],
    });

    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('QuotaExceededError');
    // Original voiceprint MUST still exist, and BGM table MUST remain empty
    expect(await voiceprints.toArray()).toHaveLength(1);
    expect((await voiceprints.get('vp:orig'))?.label).toBe('营销号男声');
    expect(await bgmFingerprints.toArray()).toHaveLength(0);

    // Simulate failure on the delete step — target write must ALSO roll back!
    voiceprints.failNextDelete = new Error('AbortError');
    const failedDelete = await convertAudioSampleAtomic(db, {
      direction: 'voiceprint_to_bgm',
      sourceId: 'vp:orig',
      label: '误判配乐',
      embedding: [0.1, 0.2, 0.3, 0.4],
    });
    expect(failedDelete.ok).toBe(false);
    expect(await voiceprints.toArray()).toHaveLength(1);
    expect(await bgmFingerprints.toArray()).toHaveLength(0);

    // Happy path succeeds atomically
    const ok = await convertAudioSampleAtomic(db, {
      direction: 'voiceprint_to_bgm',
      sourceId: 'vp:orig',
      label: '误判配乐',
      embedding: [0.1, 0.2, 0.3, 0.4],
    });
    expect(ok.ok).toBe(true);
    expect(ok.id).toMatch(/^bgm:/);
    expect(await voiceprints.toArray()).toHaveLength(0);
    const bgms = await bgmFingerprints.toArray();
    expect(bgms).toHaveLength(1);
    expect(bgms[0].label).toBe('误判配乐');
  });

  it('atomically converts BGM to voiceprint and rejects invalid embeddings without deleting source', async () => {
    const { db, bgmFingerprints, voiceprints } = createTransactionalFakeDb();
    await bgmFingerprints.put({
      id: 'bgm:orig',
      label: '误判人声',
      severity: 'block',
      embedder: 'dsp',
      embedding: [0.3, 0.4, 0.5, 0.6],
      createdAt: 2000,
    });

    const bad = await convertAudioSampleAtomic(db, {
      direction: 'bgm_to_voiceprint',
      sourceId: 'bgm:orig',
      label: '人声',
      embedding: [],
    });
    expect(bad.ok).toBe(false);
    expect(await bgmFingerprints.toArray()).toHaveLength(1);
    expect(await voiceprints.toArray()).toHaveLength(0);

    const ok = await convertAudioSampleAtomic(db, {
      direction: 'bgm_to_voiceprint',
      sourceId: 'bgm:orig',
      label: 'AI 旁白',
      embedding: [3, 4, 0, 0],
    });
    expect(ok.ok).toBe(true);
    expect(ok.id).toMatch(/^vp:/);
    expect(await bgmFingerprints.toArray()).toHaveLength(0);
    const vps = await voiceprints.toArray();
    expect(vps).toHaveLength(1);
    expect(vps[0].label).toBe('AI 旁白');
    // L2 normalized [3, 4, 0, 0] -> [0.6, 0.8, 0, 0]
    expect(vps[0].embedding[0]).toBeCloseTo(0.6, 5);
    expect(vps[0].embedding[1]).toBeCloseTo(0.8, 5);
  });

  it('round-trips JSON backup export and import including manually captured voiceprints', async () => {
    const src = createTransactionalFakeDb();
    await src.vectors.put({
      id: 'neg:bilibili:BV1test',
      polarity: 'negative',
      platform: 'bilibili',
      itemId: 'BV1test',
      text: '震惊营销号标题',
      embedding: [0.6, 0.8],
      weight: 1,
      createdAt: 100,
      lastHitAt: 200,
    });
    await src.rules.add({
      kind: 'keyword',
      value: '保姆级',
      hitCount: 2,
      createdAt: 100,
    });
    await src.stats.put({
      date: '2026-12-27',
      eatenCount: 5,
      spitCount: 1,
    });
    await src.bgmFingerprints.put({
      id: 'bgm:1',
      label: '土嗨鼓点',
      severity: 'block',
      embedder: 'dsp',
      embedding: [0.1, 0.9],
      createdAt: 300,
    });
    await src.voiceprints.put({
      id: 'vp:manual-1',
      label: '手动采样营销男声',
      severity: 'penalty',
      embedder: 'dsp',
      embedding: [0.25, -0.5, 0.75, 0.35],
      sampleCount: 2,
      sourceItemId: 'BV1test',
      createdAt: 400,
      updatedAt: 500,
    });

    const exported = await exportPetDataFromDb(src.db, {
      ...DEFAULT_FILTER_CONFIG,
      l2Threshold: 0.61,
    });
    // Simulate real JSON file serialization round-trip
    const serialized = JSON.stringify(exported);
    const parsed = JSON.parse(serialized);

    expect(parsed.voiceprints).toHaveLength(1);
    expect(parsed.voiceprints[0].id).toBe('vp:manual-1');

    const dst = createTransactionalFakeDb();
    const res = await importPetDataIntoDb(dst.db, parsed, 'replace');
    expect(res.importedVectors).toBe(1);
    expect(res.importedRules).toBe(1);
    expect(res.importedBgm).toBe(1);
    expect(res.importedVoiceprints).toBe(1);

    const restoredVp = await dst.voiceprints.toArray();
    expect(restoredVp).toHaveLength(1);
    expect(restoredVp[0]).toMatchObject({
      id: 'vp:manual-1',
      label: '手动采样营销男声',
      severity: 'penalty',
      embedder: 'dsp',
      sampleCount: 2,
      sourceItemId: 'BV1test',
      createdAt: 400,
      updatedAt: 500,
    });
    expect(restoredVp[0].embedding).toEqual([0.25, -0.5, 0.75, 0.35]);

    const restoredBgm = await dst.bgmFingerprints.toArray();
    expect(restoredBgm).toHaveLength(1);
    expect(restoredBgm[0].id).toBe('bgm:1');
  });
});
