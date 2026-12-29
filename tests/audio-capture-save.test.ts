import { describe, expect, it } from 'vitest';
import {
  formatAudioSaveFailureMessage,
  saveAudioCaptureSafely,
  verifyAudioSaveResponse,
} from '@/engine/audio-capture-save';
import {
  saveBgmFingerprintToDb,
  saveVoiceprintToDb,
  type PetDatabaseLike,
  type TableLike,
} from '@/storage/data-ops';
import type { BgmFingerprintRecord, VoiceprintRecord } from '@/storage/db';

class PersistentFakeTable<T extends Record<string, unknown>, K extends string>
  implements TableLike<T, K>
{
  private serializedRows = new Map<K, string>();
  failNextPut: Error | null = null;
  failNextUpdate: Error | null = null;

  constructor(private readonly keyField: keyof T) {}

  /** Simulate a page/offscreen reload by deserializing fresh objects from storage. */
  async reloadAndReadAll(): Promise<T[]> {
    return Array.from(this.serializedRows.values()).map((json) => JSON.parse(json) as T);
  }

  async toArray(): Promise<T[]> {
    return this.reloadAndReadAll();
  }

  async get(key: K): Promise<T | undefined> {
    const raw = this.serializedRows.get(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  }

  async put(item: T): Promise<unknown> {
    if (this.failNextPut) {
      const err = this.failNextPut;
      this.failNextPut = null;
      throw err;
    }
    const key = item[this.keyField] as K;
    this.serializedRows.set(key, JSON.stringify(item));
    return key;
  }

  async bulkPut(items: T[]): Promise<unknown> {
    for (const item of items) await this.put(item);
    return undefined;
  }

  async add(item: T): Promise<unknown> {
    return this.put(item);
  }

  async delete(key: K): Promise<unknown> {
    this.serializedRows.delete(key);
    return undefined;
  }

  async clear(): Promise<unknown> {
    this.serializedRows.clear();
    return undefined;
  }

  async update(key: K, changes: Partial<T>): Promise<unknown> {
    if (this.failNextUpdate) {
      const err = this.failNextUpdate;
      this.failNextUpdate = null;
      throw err;
    }
    const existing = await this.get(key);
    if (!existing) return 0;
    this.serializedRows.set(key, JSON.stringify({ ...existing, ...changes }));
    return 1;
  }

  where() {
    return {
      equals: () => ({
        first: async () => undefined,
      }),
    };
  }
}

function createAudioFakeDb() {
  const bgmFingerprints = new PersistentFakeTable<BgmFingerprintRecord & Record<string, unknown>, string>('id');
  const voiceprints = new PersistentFakeTable<VoiceprintRecord & Record<string, unknown>, string>('id');
  const db: Pick<PetDatabaseLike, 'bgmFingerprints' | 'voiceprints'> = {
    bgmFingerprints: bgmFingerprints as unknown as TableLike<BgmFingerprintRecord, string>,
    voiceprints: voiceprints as unknown as TableLike<VoiceprintRecord, string>,
  };
  return { db, bgmFingerprints, voiceprints };
}

describe('audio-capture-save guard & DB persistence assertions', () => {
  it('rejects any response without ok===true and a non-empty persisted id', async () => {
    expect(verifyAudioSaveResponse(undefined).ok).toBe(false);
    expect(verifyAudioSaveResponse(null).ok).toBe(false);
    expect(verifyAudioSaveResponse({ ok: false }).ok).toBe(false);
    expect(verifyAudioSaveResponse({ ok: false, id: 'bgm:1' }).ok).toBe(false);
    expect(verifyAudioSaveResponse({ ok: true }).ok).toBe(false);
    expect(verifyAudioSaveResponse({ ok: true, id: '   ' }).ok).toBe(false);

    const rejected = await saveAudioCaptureSafely(async () => {
      throw new Error('offscreen disconnected');
    });
    expect(rejected).toEqual({ ok: false, error: 'offscreen disconnected' });

    const valid = verifyAudioSaveResponse({ ok: true, id: 'bgm:123', embedder: 'dsp' });
    expect(valid).toEqual({ ok: true, id: 'bgm:123', embedder: 'dsp', sampleCount: undefined });
  });

  const cases = [
    { platform: 'douyin', kind: 'bgm' as const, label: '抖音罐头配乐', itemId: 'dy_1001' },
    { platform: 'douyin', kind: 'voiceprint' as const, label: 'AI音色·抖音营销号', itemId: 'dy_1002' },
    { platform: 'xiaohongshu', kind: 'bgm' as const, label: '小红书罐头配乐', itemId: 'xhs_2001' },
    { platform: 'xiaohongshu', kind: 'voiceprint' as const, label: 'AI音色·小红书口播', itemId: 'xhs_2002' },
  ];

  for (const c of cases) {
    it(`[${c.platform} / ${c.kind}] never reports success on DB write failure and persists nothing after reload`, async () => {
      const { db, bgmFingerprints, voiceprints } = createAudioFakeDb();

      if (c.kind === 'bgm') {
        bgmFingerprints.failNextPut = new Error('QuotaExceededError');
      } else {
        voiceprints.failNextPut = new Error('QuotaExceededError');
      }

      const saved = await saveAudioCaptureSafely(() =>
        c.kind === 'bgm'
          ? saveBgmFingerprintToDb(db, {
              label: c.label,
              severity: 'block',
              embedding: [0.25, 0.5, 0.75, 0.1],
              sourceItemId: c.itemId,
            })
          : saveVoiceprintToDb(db, {
              label: c.label,
              severity: 'block',
              embedding: [3, 4, 0, 0],
              sourceItemId: c.itemId,
            }),
      );

      expect(saved.ok).toBe(false);
      const failureMsg = formatAudioSaveFailureMessage(c.kind, c.label);
      expect(failureMsg).toContain('保存失败');
      expect(failureMsg).not.toContain('已收录');
      expect(failureMsg).not.toContain('已记住');

      // Reload persistence assertion: nothing was written to either table.
      expect(await bgmFingerprints.reloadAndReadAll()).toHaveLength(0);
      expect(await voiceprints.reloadAndReadAll()).toHaveLength(0);
    });

    it(`[${c.platform} / ${c.kind}] reports success with persisted ID and survives reload`, async () => {
      const { db, bgmFingerprints, voiceprints } = createAudioFakeDb();

      const saved = await saveAudioCaptureSafely(() =>
        c.kind === 'bgm'
          ? saveBgmFingerprintToDb(db, {
              label: c.label,
              severity: 'block',
              embedding: [0.25, 0.5, 0.75, 0.1],
              sourceItemId: c.itemId,
            })
          : saveVoiceprintToDb(db, {
              label: c.label,
              severity: 'penalty',
              embedding: [3, 4, 0, 0],
              sourceItemId: c.itemId,
            }),
      );

      expect(saved.ok).toBe(true);
      if (!saved.ok) return;
      expect(saved.id).toMatch(c.kind === 'bgm' ? /^bgm:/ : /^vp:/);

      // Reload persistence assertion: record is genuinely present in DB under returned ID.
      if (c.kind === 'bgm') {
        const reloaded = await bgmFingerprints.reloadAndReadAll();
        expect(reloaded).toHaveLength(1);
        expect(reloaded[0]).toMatchObject({
          id: saved.id,
          label: c.label,
          severity: 'block',
          sourceItemId: c.itemId,
        });
      } else {
        const reloaded = await voiceprints.reloadAndReadAll();
        expect(reloaded).toHaveLength(1);
        expect(reloaded[0]).toMatchObject({
          id: saved.id,
          label: c.label,
          severity: 'penalty',
          sourceItemId: c.itemId,
          sampleCount: 1,
        });
        // L2 normalized [3, 4, 0, 0] -> [0.6, 0.8, 0, 0]
        expect(reloaded[0].embedding[0]).toBeCloseTo(0.6, 5);
        expect(reloaded[0].embedding[1]).toBeCloseTo(0.8, 5);
      }
    });
  }
});
