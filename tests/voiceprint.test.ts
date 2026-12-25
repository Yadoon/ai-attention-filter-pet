import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeSpeechVsMusic,
  computeVoiceprintCentroid,
  computeVoiceprintFrom16kSegment,
  extractVoiceprintWindows,
  loadBuiltinVoiceprintPresets,
  matchVoiceprintWindows,
  mergeVoiceprintCentroid,
  VOICEPRINT_DIM,
  type VoiceprintAnchor,
} from '@/engine/voiceprint';
import { dotProduct } from '@/engine/l2-vector';
import { computeSignalAdjustment, evaluateSlopRhetoricSignal } from '@/engine/signals';
import type { NormalizedItem } from '@/types/item';

function synthesizeHarmonicVoice(f0Hz: number, durationSec: number, sr = 16000, tilt = 1.0): Float32Array {
  const len = Math.floor(durationSec * sr);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    // Slight vibrato + syllable amplitude envelope
    const f = f0Hz * (1 + 0.015 * Math.sin(2 * Math.PI * 4.5 * t));
    const env = 0.65 + 0.35 * Math.sin(2 * Math.PI * 3.2 * t);
    let s = 0;
    for (let h = 1; h <= 8; h++) {
      const amp = Math.pow(1 / h, tilt);
      s += amp * Math.sin(2 * Math.PI * f * h * t);
    }
    out[i] = 0.28 * env * s;
  }
  return out;
}

describe('Voiceprint Engine', () => {
  it('separates low-pitch male harmonic voice from high-pitch female harmonic voice', () => {
    const maleA = synthesizeHarmonicVoice(115, 3.0, 16000, 1.15);
    const maleB = synthesizeHarmonicVoice(118, 3.0, 16000, 1.12);
    const female = synthesizeHarmonicVoice(235, 3.0, 16000, 0.75);

    const vpMaleA = computeVoiceprintFrom16kSegment(maleA);
    const vpMaleB = computeVoiceprintFrom16kSegment(maleB);
    const vpFemale = computeVoiceprintFrom16kSegment(female);

    expect(vpMaleA).not.toBeNull();
    expect(vpMaleB).not.toBeNull();
    expect(vpFemale).not.toBeNull();
    expect(vpMaleA!.length).toBe(VOICEPRINT_DIM);

    const sameSpeakerSim = dotProduct(vpMaleA!, vpMaleB!);
    const diffSpeakerSim = dotProduct(vpMaleA!, vpFemale!);
    expect(sameSpeakerSim).toBeGreaterThan(0.95);
    expect(diffSpeakerSim).toBeLessThan(0.75);
    expect(sameSpeakerSim - diffSpeakerSim).toBeGreaterThan(0.25);
  });

  it('detects target speaker inside alternating dual-speaker audio via sliding windows', () => {
    const maleChunk = synthesizeHarmonicVoice(115, 2.5, 16000, 1.15);
    const femaleChunk = synthesizeHarmonicVoice(235, 2.5, 16000, 0.75);

    // Build 10s alternating: male -> female -> male -> female
    const combined = new Float32Array(maleChunk.length * 4);
    combined.set(maleChunk, 0);
    combined.set(femaleChunk, maleChunk.length);
    combined.set(maleChunk, maleChunk.length * 2);
    combined.set(femaleChunk, maleChunk.length * 3);

    const targetFemale = computeVoiceprintFrom16kSegment(femaleChunk)!;
    const bank: VoiceprintAnchor[] = [
      {
        id: 'test-female',
        label: '测试女声',
        severity: 'block',
        embedder: 'dsp',
        embedding: targetFemale,
      },
    ];

    const windows = extractVoiceprintWindows(combined, 16000);
    expect(windows.length).toBeGreaterThanOrEqual(4);
    const res = matchVoiceprintWindows(windows, bank, 0.8);
    expect(res.matched).toBe(true);
    expect(res.anchor?.id).toBe('test-female');
  });

  it('merges multi-shot centroids cleanly', () => {
    const v1 = computeVoiceprintFrom16kSegment(synthesizeHarmonicVoice(120, 2.5))!;
    const v2 = computeVoiceprintFrom16kSegment(synthesizeHarmonicVoice(124, 2.5))!;
    const merged = mergeVoiceprintCentroid(v1, 2, v2);
    expect(dotProduct(merged, v1)).toBeGreaterThan(0.95);
    expect(dotProduct(merged, v2)).toBeGreaterThan(0.95);
  });

  it('distinguishes speech-like syllable bursts from continuous steady music via Scheirer-Slaney SMD', () => {
    const sr = 16000;
    const len = sr * 6;
    // Continuous steady chord pad (smooth energy, low ZCR variance, no pauses)
    const steadyMusic = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      steadyMusic[i] =
        0.2 * Math.sin(2 * Math.PI * 261.6 * t) +
        0.18 * Math.sin(2 * Math.PI * 329.6 * t) +
        0.15 * Math.sin(2 * Math.PI * 392.0 * t);
    }

    // Speech-like signal: 4Hz syllabic bursts + sentence pauses + alternating voiced/fricative frames
    const speechLike = new Float32Array(len);
    let seed = 42;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const inPause = t % 2.0 > 1.45;
      if (inPause) continue;
      const sylEnv = Math.max(0, Math.sin(2 * Math.PI * 4.0 * t));
      const isFricative = Math.floor(t * 8) % 3 === 0;
      if (isFricative) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const noise = (seed / 0xffffffff) * 2 - 1;
        speechLike[i] = 0.25 * sylEnv * noise;
      } else {
        speechLike[i] = 0.35 * sylEnv * (Math.sin(2 * Math.PI * 160 * t) + 0.5 * Math.sin(2 * Math.PI * 320 * t));
      }
    }

    const musicRes = analyzeSpeechVsMusic(steadyMusic, sr);
    const speechRes = analyzeSpeechVsMusic(speechLike, sr);
    expect(musicRes.isSpeechDominant).toBe(false);
    expect(speechRes.isSpeechDominant).toBe(true);
    expect(speechRes.speechScore).toBeGreaterThan(musicRes.speechScore + 0.4);
  });
});

describe('Pseudo-Causal & Slop Rhetoric Signal Rules', () => {
  it('flags real-world pseudo-causal finance & chicken-soup slop titles', () => {
    const s1 = evaluateSlopRhetoricSignal('为什么成功人士的精力都非常旺盛', '微观奇妙社');
    expect(s1.matched).toBe(true);
    expect(s1.matchCount).toBeGreaterThanOrEqual(2);
    expect(s1.delta).toBeGreaterThanOrEqual(0.12);

    const s2 = evaluateSlopRhetoricSignal(
      '凡是瞧不上你却又不远离你的人，其目的只有一个。',
      '沐轩伴读',
    );
    expect(s2.matched).toBe(true);
    expect(s2.matchCount).toBeGreaterThanOrEqual(2);

    const s3 = evaluateSlopRhetoricSignal(
      '熟练才会上瘾，没兴趣就是不熟练，热爱就是很熟练，天赋就是特别的熟练。',
      '极限觉醒的黛西',
    );
    expect(s3.matched).toBe(true);
    expect(s3.matchCount).toBeGreaterThanOrEqual(2);

    const s4 = evaluateSlopRhetoricSignal(
      '美联储突然转向！彻底变天背后的底层逻辑，谁是最大赢家？',
      '宏观财经说',
    );
    expect(s4.matched).toBe(true);
    expect(s4.delta).toBeGreaterThanOrEqual(0.15);
  });

  it('does not false-positive on normal technical or macro explainer titles', () => {
    const ok1 = evaluateSlopRhetoricSignal(
      'TypeScript 5.8 新特性详解与编译器源码分析',
      '前端架构师小王',
    );
    expect(ok1.matched).toBe(false);
    expect(ok1.delta).toBe(0);

    const ok2 = evaluateSlopRhetoricSignal(
      '2026年美联储议息会议纪要逐条解读与国债收益率数据复盘',
      '数据研报笔记',
    );
    expect(ok2.matched).toBe(false);
  });

  it('respects enableSlopRhetoricGuard=false in computeSignalAdjustment', () => {
    const item: NormalizedItem = {
      platform: 'bilibili',
      item_id: 'BV1test',
      media_type: 'video',
      author_id: 'u1',
      author_name: '宏观财经说',
      title: '彻底变天背后的底层逻辑，谁是最大赢家？',
      tags: [],
      fetched_at: Date.now(),
    };
    const enabled = computeSignalAdjustment(item, {
      authorFeedCount: 0,
      authorPositiveCount: 0,
      enableSlopRhetoricGuard: true,
    });
    const disabled = computeSignalAdjustment(item, {
      authorFeedCount: 0,
      authorPositiveCount: 0,
      enableSlopRhetoricGuard: false,
    });
    expect(enabled.delta).toBeGreaterThan(0.1);
    expect(disabled.delta).toBe(0);
  });

  it('loads built-in voiceprint presets when populated', () => {
    const presets = loadBuiltinVoiceprintPresets();
    expect(Array.isArray(presets)).toBe(true);
  });
});

if (process.env.RUN_AUDIO_BENCH === '1') {
  describe('Real-World Audio Benchmark (28 samples)', () => {
    it('evaluates SMD accuracy and Voiceprint Recall/FPR across thresholds', () => {
      const benchDir = process.env.AUDIO_BENCH_DIR || path.resolve('.cache/audio-bench');
      const manifest = JSON.parse(
        fs.readFileSync(path.join(benchDir, 'manifest.json'), 'utf-8'),
      ) as Array<{
        id: string;
        category: 'tts_enrolled' | 'tts_impostor' | 'real_music' | 'real_human_speech';
        expectedPreset: string;
        label: string;
        sec: number;
      }>;

      const presets = loadBuiltinVoiceprintPresets();
      const rows = manifest.map((item) => {
        const buf = fs.readFileSync(path.join(benchDir, `${item.id}.f32`));
        const pcm = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
        const smd = analyzeSpeechVsMusic(pcm, 16000);
        const wins = extractVoiceprintWindows(pcm, 16000);
        const vp = matchVoiceprintWindows(wins, presets, 0.01); // get raw top score
        return { item, smd, wins, rawTopScore: vp.score, topAnchor: vp.anchor?.id ?? '' };
      });

      console.log('\n=== 1. SPEECH vs MUSIC DISCRIMINATOR (Scheirer-Slaney) ===');
      let smdCorrect = 0;
      for (const r of rows) {
        const expectSpeech = r.item.category !== 'real_music';
        const ok = r.smd.isSpeechDominant === expectSpeech;
        if (ok) smdCorrect++;
        console.log(
          `${ok ? 'OK  ' : 'MISS'} | ${r.item.category.padEnd(18)} | score=${r.smd.speechScore.toFixed(3)} (4Hz=${r.smd.mod4HzRatio.toFixed(2)} low=${r.smd.lowEnergyRatio.toFixed(2)} zcr=${r.smd.zcrStd.toFixed(3)}) | ${r.item.label.slice(0, 26)}`,
        );
      }
      console.log(`SMD Accuracy: ${smdCorrect}/${rows.length} (${((smdCorrect / rows.length) * 100).toFixed(1)}%)`);

      console.log('\n=== 2. VOICEPRINT RECALL vs FPR THRESHOLD SWEEP ===');
      for (const th of [0.84, 0.86, 0.88, 0.9, 0.92]) {
        let posHit = 0,
          posTotal = 0;
        let impHit = 0,
          impTotal = 0;
        let humHit = 0,
          humTotal = 0;
        let musHit = 0,
          musTotal = 0;
        const humFps: string[] = [];
        for (const r of rows) {
          const m = matchVoiceprintWindows(r.wins, presets, th);
          if (r.item.category === 'tts_enrolled') {
            posTotal++;
            if (m.matched && m.anchor?.id === r.item.expectedPreset) posHit++;
          } else if (r.item.category === 'tts_impostor') {
            impTotal++;
            if (m.matched) impHit++;
          } else if (r.item.category === 'real_human_speech') {
            humTotal++;
            if (m.matched) {
              humHit++;
              humFps.push(`${r.item.id}->${m.anchor?.id}(${m.score.toFixed(2)})`);
            }
          } else if (r.item.category === 'real_music') {
            musTotal++;
            if (m.matched) musHit++;
          }
        }
        console.log(
          `th=${th.toFixed(2)} | EnrolledRecall=${posHit}/${posTotal} | ImpostorTTS_FP=${impHit}/${impTotal} | RealHuman_FP=${humHit}/${humTotal} | Music_FP=${musHit}/${musTotal}` +
            (humFps.length ? `  [HumanFPs: ${humFps.join(', ')}]` : ''),
        );
      }

      console.log('\n=== 3. PER-ITEM TOP VOICEPRINT SCORES ===');
      for (const r of rows) {
        console.log(
          `${r.item.category.padEnd(18)} | top=${r.rawTopScore.toFixed(3)} (${r.topAnchor.padEnd(22)}) | wins=${String(r.wins.length).padStart(2)} | ${r.item.label.slice(0, 26)}`,
        );
      }
    }, 20000);
  });
}

if (process.env.CALIBRATE_VOICEPRINTS === '1') {
  describe('Real-Audio Calibration (opt-in)', () => {
    it('evaluates real samples and exports calibrated preset centroids', () => {
      const pcmDir = process.env.VOICEPRINT_PCM_DIR || path.resolve('.cache/voiceprint-pcm');
      const readF32 = (name: string): Float32Array => {
        const buf = fs.readFileSync(path.join(pcmDir, `${name}.f32`));
        return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
      };
      const sliceSec = (pcm: Float32Array, s0: number, s1: number) =>
        pcm.subarray(Math.floor(s0 * 16000), Math.min(pcm.length, Math.floor(s1 * 16000)));

      // Extract clean speaker segments for each preset (first half for enroll, second half for unseen test)
      const duet = readF32('bili_duet');
      // In BV1Dk1LzZEwS: female narrator speaks at 3-6s, 11-16s, 18-24s, 26-29s
      const duetFemaleEnroll = new Float32Array([
        ...sliceSec(duet, 3.0, 5.8),
        ...sliceSec(duet, 11.2, 15.8),
      ]);
      const duetFemaleTest = new Float32Array([
        ...sliceSec(duet, 18.2, 23.8),
        ...sliceSec(duet, 26.0, 28.8),
      ]);

      const deepMale = readF32('bili_deep_male');
      const softFemale = readF32('bili_soft_female');
      const perkyFemale = readF32('BV1YpUxzPEKi');

      const entries: Array<{
        id: string;
        label: string;
        group: 'edge-tts' | 'short-video';
        enrollPcm: Float32Array;
        testPcm: Float32Array;
      }> = [
        {
          id: 'preset:edge-yunjian',
          label: 'AI 男声 · 云健 (沉稳大棋解说)',
          group: 'edge-tts',
          enrollPcm: sliceSec(readF32('edge_yunjian'), 0, 5.2),
          testPcm: sliceSec(readF32('edge_yunjian'), 5.2, 10.0),
        },
        {
          id: 'preset:edge-yunxi',
          label: 'AI 男声 · 云希 (营销号默认男声)',
          group: 'edge-tts',
          enrollPcm: sliceSec(readF32('edge_yunxi'), 0, 5.0),
          testPcm: sliceSec(readF32('edge_yunxi'), 5.0, 9.8),
        },
        {
          id: 'preset:edge-yunyang',
          label: 'AI 男声 · 云扬 (新闻财经播音)',
          group: 'edge-tts',
          enrollPcm: sliceSec(readF32('edge_yunyang'), 0, 4.8),
          testPcm: sliceSec(readF32('edge_yunyang'), 4.8, 9.5),
        },
        {
          id: 'preset:edge-xiaoxiao',
          label: 'AI 女声 · 晓晓 (泛滥口播女声)',
          group: 'edge-tts',
          enrollPcm: sliceSec(readF32('edge_xiaoxiao'), 0, 5.1),
          testPcm: sliceSec(readF32('edge_xiaoxiao'), 5.1, 10.2),
        },
        {
          id: 'preset:edge-xiaoyi',
          label: 'AI 女声 · 晓伊 (清亮搬运女声)',
          group: 'edge-tts',
          enrollPcm: sliceSec(readF32('edge_xiaoyi'), 0, 5.1),
          testPcm: sliceSec(readF32('edge_xiaoyi'), 5.1, 10.2),
        },
        {
          id: 'preset:sv-deep-male',
          label: 'AI 男声 · 磁性电台大叔 (鸡汤/政经)',
          group: 'short-video',
          enrollPcm: sliceSec(deepMale, 0, 16.0),
          testPcm: sliceSec(deepMale, 16.0, 34.0),
        },
        {
          id: 'preset:sv-cold-female',
          label: 'AI 女声 · 高冷御姐说教 (双人动画)',
          group: 'short-video',
          enrollPcm: duetFemaleEnroll,
          testPcm: duetFemaleTest,
        },
        {
          id: 'preset:sv-soft-female',
          label: 'AI 女声 · 温柔知性鸡汤 (读书/心理)',
          group: 'short-video',
          enrollPcm: sliceSec(softFemale, 0, 16.0),
          testPcm: sliceSec(softFemale, 16.0, 34.0),
        },
        {
          id: 'preset:sv-perky-female',
          label: 'AI 女声 · 活泼高速科普 (元气解说)',
          group: 'short-video',
          enrollPcm: sliceSec(perkyFemale, 0, 16.0),
          testPcm: sliceSec(perkyFemale, 16.0, 34.0),
        },
      ];

      const presets: Array<{
        id: string;
        label: string;
        group: 'edge-tts' | 'short-video';
        defaultSeverity: 'penalty';
        embedder: 'dsp';
        embedding: number[];
      }> = [];

      const anchors: VoiceprintAnchor[] = [];
      for (const e of entries) {
        const wins = extractVoiceprintWindows(e.enrollPcm, 16000);
        const centroid = computeVoiceprintCentroid(wins);
        expect(centroid, `centroid for ${e.id}`).not.toBeNull();
        // Also merge test half into final exported preset for maximum robustness?
        // First evaluate unseen test against enroll-only centroid!
        anchors.push({
          id: e.id,
          label: e.label,
          severity: 'penalty',
          embedder: 'dsp',
          embedding: centroid!,
        });
        presets.push({
          id: e.id,
          label: e.label,
          group: e.group,
          defaultSeverity: 'penalty',
          embedder: 'dsp',
          embedding: Array.from(centroid!).map((v) => Number(v.toFixed(5))),
        });
      }

      console.log('\n=== UNSEEN TEST SPLIT SIMILARITY MATRIX ===');
      for (const e of entries) {
        const testWins = extractVoiceprintWindows(e.testPcm, 16000);
        const selfAnchor = anchors.find((a) => a.id === e.id)!;
        const selfRes = matchVoiceprintWindows(testWins, [selfAnchor], 0.78);
        const otherRes = matchVoiceprintWindows(
          testWins,
          anchors.filter((a) => a.id !== e.id),
          0.78,
        );
        console.log(
          `${e.id.padEnd(24)} | self=${selfRes.score.toFixed(3)} (wins=${selfRes.matchedWindowCount}/${testWins.length}) | maxOther=${otherRes.score.toFixed(3)} (${otherRes.anchor?.id ?? 'none'})`,
        );
      }

      // Also test full unedited dual-speaker video BV1Dk1LzZEwS against bank!
      const duetFullWins = extractVoiceprintWindows(sliceSec(duet, 0, 30.0), 16000, 20);
      const duetMatch = matchVoiceprintWindows(duetFullWins, anchors, 0.78);
      console.log(
        `\nFULL DUET (BV1Dk1LzZEwS) -> matched=${duetMatch.matched} score=${duetMatch.score} anchor=${duetMatch.anchor?.id} wins=${duetMatch.matchedWindowCount}/${duetFullWins.length}`,
      );

      // Write calibrated preset JSON
      const outPath = path.resolve(__dirname, '../src/engine/voiceprint-presets.default.json');
      fs.writeFileSync(
        outPath,
        JSON.stringify(
          {
            schemaVersion: 1,
            updatedAt: '2026-12-24',
            presets,
          },
          null,
          2,
        ) + '\n',
        'utf-8',
      );
      console.log(`Exported ${presets.length} presets to ${outPath}`);
    });
  });
}
