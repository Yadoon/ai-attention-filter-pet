import { describe, expect, it, vi } from 'vitest';
import {
  commitDirectBgmCapture,
  commitDirectVoiceprintCapture,
  commitSmartAudioCapture,
  type AudioFlowExtraAction,
  type AudioFlowHost,
} from '@/engine/audio-capture-flow';
import { selectActiveFullscreenVideo } from '@/engine/douyin-fullscreen';
import {
  convertAudioSampleAtomic,
  saveBgmFingerprintToDb,
  saveVectorRecordToDb,
  saveVoiceprintToDb,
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
import type { ExtensionMessage } from '@/types/messages';

class SerializedTable<T extends Record<string, unknown>, K extends string | number>
  implements TableLike<T, K>
{
  private store = new Map<K, string>();
  failNextPut: Error | null = null;
  failNextDelete: Error | null = null;

  constructor(private readonly keyField: keyof T) {}

  snapshot(): Map<K, string> {
    return new Map(this.store.entries());
  }

  restore(snap: Map<K, string>): void {
    this.store = snap;
  }

  /** Simulates a full page/offscreen reload by deserializing fresh objects from storage. */
  async reloadAndReadAll(): Promise<T[]> {
    return Array.from(this.store.values()).map((json) => JSON.parse(json) as T);
  }

  async toArray(): Promise<T[]> {
    return this.reloadAndReadAll();
  }

  async get(key: K): Promise<T | undefined> {
    const raw = this.store.get(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  }

  async put(item: T): Promise<unknown> {
    if (this.failNextPut) {
      const err = this.failNextPut;
      this.failNextPut = null;
      throw err;
    }
    const key = item[this.keyField] as K;
    this.store.set(key, JSON.stringify(item));
    return key;
  }

  async bulkPut(items: T[]): Promise<unknown> {
    for (const item of items) await this.put(item);
    return undefined;
  }

  async add(item: Omit<T, 'id'> | T): Promise<unknown> {
    return this.put(item as T);
  }

  async delete(key: K): Promise<unknown> {
    if (this.failNextDelete) {
      const err = this.failNextDelete;
      this.failNextDelete = null;
      throw err;
    }
    this.store.delete(key);
    return undefined;
  }

  async clear(): Promise<unknown> {
    this.store.clear();
    return undefined;
  }

  async update(key: K, changes: Partial<T>): Promise<unknown> {
    const existing = await this.get(key);
    if (!existing) return 0;
    this.store.set(key, JSON.stringify({ ...existing, ...changes }));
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

function createE2EHarness() {
  const vectors = new SerializedTable<VectorRecord & Record<string, unknown>, string>('id');
  const rules = new SerializedTable<RuleRecord & Record<string, unknown>, number>('id');
  const stats = new SerializedTable<DailyStatRecord & Record<string, unknown>, string>('date');
  const bgmFingerprints = new SerializedTable<BgmFingerprintRecord & Record<string, unknown>, string>('id');
  const voiceprints = new SerializedTable<VoiceprintRecord & Record<string, unknown>, string>('id');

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
        vectors.restore(snaps.vectors);
        rules.restore(snaps.rules);
        stats.restore(snaps.stats);
        bgmFingerprints.restore(snaps.bgm);
        voiceprints.restore(snaps.vp);
        throw err;
      }
    },
  };

  let lastUndo: (() => void) | null = null;
  let lastExtra: AudioFlowExtraAction | undefined;
  const triggerDisgust = vi.fn();
  const setDiagnostic = vi.fn();
  const refreshStatus = vi.fn();
  const showUndoToast = vi.fn(
    (_msg: string, onUndo: () => void, extraAction?: AudioFlowExtraAction) => {
      lastUndo = onUndo;
      lastExtra = extraAction;
    },
  );

  const sendMessage = async <T,>(msg: ExtensionMessage): Promise<T> => {
    switch (msg.type) {
      case 'ADD_BGM_FINGERPRINT':
        return (await saveBgmFingerprintToDb(db, {
          label: msg.label,
          severity: msg.severity ?? 'block',
          embedding: msg.embedding,
          sourceItemId: msg.sourceItemId,
        })) as T;
      case 'ADD_VOICEPRINT':
        return (await saveVoiceprintToDb(db, {
          label: msg.label,
          severity: msg.severity ?? 'block',
          embedding: msg.embedding,
          sourceItemId: msg.sourceItemId,
          appendToId: msg.appendToId,
        })) as T;
      case 'REMOVE_BGM_FINGERPRINT':
        await db.bgmFingerprints.delete(msg.id);
        return { ok: true } as T;
      case 'REMOVE_VOICEPRINT':
        await db.voiceprints.delete(msg.id);
        return { ok: true } as T;
      case 'CONVERT_AUDIO_SAMPLE':
        return (await convertAudioSampleAtomic(db, {
          direction: msg.direction,
          sourceId: msg.sourceId,
          label: msg.label,
          severity: msg.severity ?? 'block',
          embedding: msg.embedding,
          sourceItemId: msg.sourceItemId,
        })) as T;
      default:
        return { ok: false } as T;
    }
  };

  const host: AudioFlowHost = {
    sendMessage,
    triggerDisgust,
    setDiagnostic,
    refreshStatus,
    showUndoToast,
  };

  return {
    db,
    vectors,
    bgmFingerprints,
    voiceprints,
    host,
    triggerDisgust,
    setDiagnostic,
    refreshStatus,
    showUndoToast,
    getLastUndo: () => lastUndo,
    getLastExtra: () => lastExtra,
  };
}

describe('E2E audio capture flow: save, failure guard, undo, atomic convert & reload', () => {
  it('blocks false-positive UI feedback on DB write failure for both smart voiceprint and BGM', async () => {
    const h = createE2EHarness();

    h.voiceprints.failNextPut = new Error('QuotaExceededError');
    const vpRes = await commitSmartAudioCapture(h.host, {
      label: '测试口播',
      vpLabel: 'AI音色·测试',
      sourceItemId: 'dy_1',
      isLikelySpeechOnly: true,
      fingerprint: [0.1, 0.2, 0.3],
      vpCentroid: [3, 4, 0],
    });
    expect(vpRes.ok).toBe(false);
    expect(vpRes.message).toContain('保存失败');
    expect(h.triggerDisgust).not.toHaveBeenCalled();
    expect(h.showUndoToast).not.toHaveBeenCalled();
    expect(await h.voiceprints.reloadAndReadAll()).toHaveLength(0);

    h.bgmFingerprints.failNextPut = new Error('QuotaExceededError');
    const bgmRes = await commitSmartAudioCapture(h.host, {
      label: '测试配乐',
      vpLabel: 'AI音色·测试',
      sourceItemId: 'xhs_1',
      isLikelySpeechOnly: false,
      fingerprint: [0.4, 0.5, 0.6],
      vpCentroid: [3, 4, 0],
    });
    expect(bgmRes.ok).toBe(false);
    expect(bgmRes.message).toContain('保存失败');
    expect(h.triggerDisgust).not.toHaveBeenCalled();
    expect(h.showUndoToast).not.toHaveBeenCalled();
    expect(await h.bgmFingerprints.reloadAndReadAll()).toHaveLength(0);
  });

  it('persists on success, survives reload, rolls back failed convert, and succeeds on retry + undo', async () => {
    const h = createE2EHarness();

    const saved = await commitSmartAudioCapture(h.host, {
      label: '洗脑配乐',
      vpLabel: 'AI音色·营销号',
      sourceItemId: 'dy_2',
      isLikelySpeechOnly: true,
      fingerprint: [0.2, 0.4, 0.8],
      vpCentroid: [0.6, 0.8, 0],
    });
    expect(saved.ok).toBe(true);
    expect(saved.id).toMatch(/^vp:/);
    expect(h.triggerDisgust).toHaveBeenCalledTimes(1);
    expect(h.showUndoToast).toHaveBeenCalledTimes(1);
    expect(await h.voiceprints.reloadAndReadAll()).toHaveLength(1);

    // 1. Simulate failed conversion (voiceprint -> bgm): original voiceprint MUST survive reload
    h.bgmFingerprints.failNextPut = new Error('DiskFull');
    h.getLastExtra()?.onClick();
    await vi.waitFor(() => {
      expect(h.setDiagnostic).toHaveBeenCalledWith('改存失败，原 AI 音色记录已保留', true);
    });
    expect(await h.voiceprints.reloadAndReadAll()).toHaveLength(1);
    expect(await h.bgmFingerprints.reloadAndReadAll()).toHaveLength(0);

    // 2. Retry conversion: atomically moves to BGM and survives reload
    h.getLastExtra()?.onClick();
    await vi.waitFor(() => {
      expect(h.showUndoToast).toHaveBeenCalledTimes(2);
    });
    expect(await h.bgmFingerprints.reloadAndReadAll()).toHaveLength(1);
    expect(await h.voiceprints.reloadAndReadAll()).toHaveLength(0);

    // 3. Click Undo on the converted BGM toast: deletes it and reload confirms 0 records
    h.getLastUndo()?.();
    await vi.waitFor(async () => {
      expect(await h.bgmFingerprints.reloadAndReadAll()).toHaveLength(0);
    });
  });

  it('direct pet dock BGM & voiceprint captures guard DB failures and persist on success', async () => {
    const h = createE2EHarness();

    h.bgmFingerprints.failNextPut = new Error('QuotaExceededError');
    const bgmFail = await commitDirectBgmCapture(h.host, {
      label: '土嗨BGM',
      severity: 'block',
      fingerprint: [0.1, 0.9],
    });
    expect(bgmFail.ok).toBe(false);
    expect(await h.bgmFingerprints.reloadAndReadAll()).toHaveLength(0);

    h.voiceprints.failNextPut = new Error('QuotaExceededError');
    const vpFail = await commitDirectVoiceprintCapture(h.host, {
      label: 'AI音色·小红书',
      severity: 'penalty',
      centroid: [0.6, 0.8],
    });
    expect(vpFail.ok).toBe(false);
    expect(await h.voiceprints.reloadAndReadAll()).toHaveLength(0);

    const bgmOk = await commitDirectBgmCapture(h.host, {
      label: '土嗨BGM',
      severity: 'penalty',
      fingerprint: [0.1, 0.9],
    });
    expect(bgmOk.ok).toBe(true);
    expect(await h.bgmFingerprints.reloadAndReadAll()).toHaveLength(1);

    const vpOk = await commitDirectVoiceprintCapture(h.host, {
      label: 'AI音色·小红书',
      severity: 'block',
      centroid: [0.6, 0.8],
    });
    expect(vpOk.ok).toBe(true);
    expect(await h.voiceprints.reloadAndReadAll()).toHaveLength(1);
  });

  it('saveVectorRecordToDb never swallows DB write errors and persists across reload on success', async () => {
    const h = createE2EHarness();

    h.vectors.failNextPut = new Error('QuotaExceededError');
    const failed = await saveVectorRecordToDb(h.db, {
      id: 'neg:douyin:dy_99',
      polarity: 'negative',
      platform: 'douyin',
      itemId: 'dy_99',
      text: '震惊标题党',
      embedding: [0.6, 0.8],
    });
    expect(failed.ok).toBe(false);
    expect(await h.vectors.reloadAndReadAll()).toHaveLength(0);

    const ok = await saveVectorRecordToDb(h.db, {
      id: 'neg:douyin:dy_99',
      polarity: 'negative',
      platform: 'douyin',
      itemId: 'dy_99',
      text: '震惊标题党',
      embedding: [0.6, 0.8],
    });
    expect(ok).toEqual({ ok: true, id: 'neg:douyin:dy_99' });
    const reloaded = await h.vectors.reloadAndReadAll();
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0].id).toBe('neg:douyin:dy_99');
  });
});

describe('Douyin full-screen vertical feed active slide selection', () => {
  it('selects the actively playing full-screen slide over offscreen prev/next slides and small cards', () => {
    const selected = selectActiveFullscreenVideo(
      [
        // Offscreen previous slide
        { ref: 'prev', top: -800, bottom: 0, width: 1280, height: 800, paused: true, ended: false, readyState: 4 },
        // Small preview card
        { ref: 'card', top: 100, bottom: 320, width: 300, height: 220, paused: false, ended: false, readyState: 4 },
        // Active full-screen slide
        { ref: 'active', top: 0, bottom: 800, width: 1280, height: 800, paused: false, ended: false, readyState: 4 },
        // Offscreen next slide
        { ref: 'next', top: 800, bottom: 1600, width: 1280, height: 800, paused: true, ended: false, readyState: 4 },
      ],
      800,
    );
    expect(selected).toBe('active');
  });

  it('returns null when only grid cards are present (not a full-screen player)', () => {
    const selected = selectActiveFullscreenVideo(
      [
        { ref: 'card1', top: 80, bottom: 300, width: 320, height: 220, paused: false, ended: false, readyState: 4 },
      ],
      900,
    );
    expect(selected).toBeNull();
  });

  it('breaks ties among paused full-screen slides by proximity to viewport center', () => {
    const selected = selectActiveFullscreenVideo(
      [
        { ref: 'upper', top: -300, bottom: 500, width: 1280, height: 800, paused: true, ended: false, readyState: 4 },
        { ref: 'centered', top: 10, bottom: 810, width: 1280, height: 800, paused: true, ended: false, readyState: 4 },
      ],
      800,
    );
    expect(selected).toBe('centered');
  });
});
