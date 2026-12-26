import { describe, expect, it } from 'vitest';
import {
  decodeQuantizedEmbedding,
  encodeQuantizedEmbedding,
  mergeConfigFieldLww,
  packSyncSnapshot,
  unpackSyncSnapshot,
  type SyncSnapshot,
} from '@/storage/sync-codec';
import { DEFAULT_FILTER_CONFIG } from '@/types/item';

describe('sync-codec', () => {
  it('round-trips vectors, rules, BGM fingerprints, voiceprints, configTs, and tombstones', () => {
    const { e, a } = encodeQuantizedEmbedding([0.6, -0.8, 0, 0.25]);
    const vpEnc = encodeQuantizedEmbedding([0.2, 0.5, -0.7, 0.4]);
    const snapshot: SyncSnapshot = {
      version: 1,
      updatedAt: 1_700_000_000_000,
      configUpdatedAt: 1_700_000_000_123,
      configTs: { l2Threshold: 1_700_000_000_100, petSkin: 1_700_000_000_123 },
      config: { l2Threshold: 0.76, enableL2: true, petSkin: 'pikachu' },
      rules: [{ k: 'keyword', v: '震惊' }],
      vectors: [
        {
          id: 'neg:bilibili:BV1xx',
          p: 'n',
          pl: 'bilibili',
          iid: 'BV1xx',
          t: '测试标题',
          w: 0.8,
          c: 1_700_000_000_000,
          l: 1_700_000_000_500,
        },
      ],
      bgmFingerprints: [
        {
          id: 'bgm:1',
          l: '罐头音效',
          s: 'b',
          m: 'c',
          e,
          a,
          c: 1_700_000_000_000,
        },
      ],
      voiceprints: [
        {
          id: 'vp:1',
          l: '手动采集音色',
          s: 'p',
          m: 'd',
          e: vpEnc.e,
          a: vpEnc.a,
          n: 3,
          c: 1_700_000_000_000,
          u: 1_700_000_000_900,
        },
      ],
      tombstones: {
        v: { 'neg:bilibili:BV_deleted': 1_700_000_001_000 },
        r: { 'keyword:已删词': 1_700_000_002_000 },
        b: { 'bgm:old': 1_700_000_003_000 },
        vp: { 'vp:old': 1_700_000_004_000 },
      },
    };

    const { items, chunkCount, bgmChunkCount, vpChunkCount } = packSyncSnapshot(snapshot);
    expect(chunkCount).toBe(1);
    expect(bgmChunkCount).toBe(1);
    expect(vpChunkCount).toBe(1);

    const unpacked = unpackSyncSnapshot(items);
    expect(unpacked).not.toBeNull();
    expect(unpacked?.configUpdatedAt).toBe(1_700_000_000_123);
    expect(unpacked?.configTs).toEqual({
      l2Threshold: 1_700_000_000_100,
      petSkin: 1_700_000_000_123,
    });
    expect(unpacked?.config.l2Threshold).toBe(0.76);
    expect(unpacked?.rules).toEqual([{ k: 'keyword', v: '震惊' }]);
    expect(unpacked?.vectors).toHaveLength(1);
    expect(unpacked?.vectors[0].w).toBe(0.8);
    expect(unpacked?.bgmFingerprints).toHaveLength(1);
    expect(unpacked?.voiceprints).toHaveLength(1);
    expect(unpacked?.voiceprints?.[0]).toMatchObject({
      id: 'vp:1',
      l: '手动采集音色',
      s: 'p',
      m: 'd',
      n: 3,
      u: 1_700_000_000_900,
    });
    expect(unpacked?.tombstones?.v?.['neg:bilibili:BV_deleted']).toBe(1_700_000_001_000);
    expect(unpacked?.tombstones?.r?.['keyword:已删词']).toBe(1_700_000_002_000);
    expect(unpacked?.tombstones?.b?.['bgm:old']).toBe(1_700_000_003_000);
    expect(unpacked?.tombstones?.vp?.['vp:old']).toBe(1_700_000_004_000);

    const decoded = decodeQuantizedEmbedding(unpacked!.bgmFingerprints![0].e, unpacked!.bgmFingerprints![0].a);
    expect(decoded.length).toBe(4);
    const decodedVp = decodeQuantizedEmbedding(unpacked!.voiceprints![0].e, unpacked!.voiceprints![0].a);
    expect(decodedVp.length).toBe(4);
  });

  it('merges config edits across devices at field level without clobbering unrelated fields', () => {
    const local = { ...DEFAULT_FILTER_CONFIG, l2Threshold: 0.72, hideAds: true };
    const localTs = { l2Threshold: 200, hideAds: 100 };
    const remote = { l2Threshold: 0.80, hideAds: false, inferenceTimeoutMs: 4000 };
    const remoteTs = { l2Threshold: 150, hideAds: 250, inferenceTimeoutMs: 300 };

    const { merged, mergedTs, changed } = mergeConfigFieldLww(
      local,
      localTs,
      remote,
      remoteTs,
      0,
      false,
    );

    expect(changed).toBe(true);
    // Local l2Threshold (t=200) beats remote (t=150)
    expect(merged.l2Threshold).toBe(0.72);
    expect(mergedTs.l2Threshold).toBe(200);
    // Remote hideAds (t=250) beats local (t=100)
    expect(merged.hideAds).toBe(false);
    expect(mergedTs.hideAds).toBe(250);
    // inferenceTimeoutMs never downgrades below DEFAULT_FILTER_CONFIG.inferenceTimeoutMs
    expect(merged.inferenceTimeoutMs).toBe(DEFAULT_FILTER_CONFIG.inferenceTimeoutMs);
  });
});
