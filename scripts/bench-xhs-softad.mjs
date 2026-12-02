/**
 * Offline objective benchmark for Xiaohongshu Covert-Ad (Soft-Ad) detection
 * using the public NeurIPS 2025 CHASM-Covert_Advertisement_on_RedNote dataset
 * (MIT License, Jingyi77/CHASM-Covert_Advertisement_on_RedNote).
 *
 * Compares:
 *   1. Pure bge-small-zh-v1.5 (q8) semantic memory (15 fed ad seeds)
 *   2. Pure signal-rules.default.json (0ms local feature pack)
 *   3. Fused: bge-small-zh-v1.5 + signal-rules.default.json (AT Pet production pipeline)
 */
import fs from 'node:fs';
import path from 'node:path';
import { pipeline, env } from '@huggingface/transformers';

env.allowRemoteModels = true;
env.useBrowserCache = false;
env.remoteHost = 'https://hf-mirror.com/';

const DATA_PATH = path.resolve('.cache/chasm/val.jsonl');
const RULES_PATH = path.resolve('src/engine/signal-rules.default.json');

if (!fs.existsSync(DATA_PATH)) {
  console.error('Missing .cache/chasm/val.jsonl — run CHASM extractor first.');
  process.exit(1);
}

const rulesPack = JSON.parse(fs.readFileSync(RULES_PATH, 'utf-8'));
const xhsRules = rulesPack.platforms.xiaohongshu;
const compiledTitleRules = xhsRules.titleRules.map((r) => ({
  ...r,
  re: new RegExp(r.pattern, 'i'),
}));

function computeXhsSignalDelta(title) {
  let delta = 0;
  for (const r of compiledTitleRules) {
    if (r.re.test(title)) delta += r.delta;
  }
  const emojiMatches = title.match(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu);
  if (emojiMatches && emojiMatches.length >= xhsRules.minEmojiCount) {
    delta += xhsRules.emojiDelta;
  }
  const exclMatches = title.match(/[!！‼️]/g);
  if (exclMatches && exclMatches.length >= xhsRules.minExclamationCount) {
    delta += xhsRules.exclamationDelta;
  }
  return Math.min(xhsRules.maxPlatformDelta, Number(delta.toFixed(3)));
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

const rows = fs
  .readFileSync(DATA_PATH, 'utf-8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const ads = rows.filter((r) => String(r.label) === '1');
const organics = rows.filter((r) => String(r.label) === '0');

// Deterministic split: first 15 ads = user's historical fed negative anchors; remaining 42 ads + 442 organics = held-out test set
const seedAds = ads.slice(0, 15);
const evalSet = [...ads.slice(15), ...organics];

console.log(
  `CHASM Benchmark | Seeds=${seedAds.length} ads | Held-out Eval=${evalSet.length} (${ads.length - 15} ads + ${organics.length} organic)`,
);

const extractor = await pipeline('feature-extraction', 'Xenova/bge-small-zh-v1.5', {
  dtype: 'q8',
});

async function embedBatch(texts) {
  const vecs = [];
  for (let i = 0; i < texts.length; i += 32) {
    const chunk = texts.slice(i, i + 32);
    const out = await extractor(chunk, { pooling: 'cls', normalize: true });
    const dim = out.dims[out.dims.length - 1];
    for (let j = 0; j < chunk.length; j++) {
      vecs.push(out.data.slice(j * dim, (j + 1) * dim));
    }
  }
  return vecs;
}

const seedVecs = await embedBatch(seedAds.map((r) => r.title));
const evalVecs = await embedBatch(evalSet.map((r) => r.title));

function evalConfig(name, threshold, useSignals) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (let i = 0; i < evalSet.length; i++) {
    const row = evalSet[i];
    const vec = evalVecs[i];
    const sims = seedVecs.map((sv) => dot(vec, sv)).sort((a, b) => b - a);
    const top1 = sims[0] ?? 0;
    const top3 = sims.slice(0, 3);
    const top3Mean = top3.reduce((a, b) => a + b, 0) / top3.length;
    const baseScore = 0.45 * top1 + 0.55 * top3Mean;
    const sigDelta = useSignals ? computeXhsSignalDelta(row.title) : 0;
    const finalScore = baseScore + sigDelta;
    const pred = finalScore >= threshold;
    const truth = String(row.label) === '1';
    if (pred && truth) tp++;
    else if (pred && !truth) fp++;
    else if (!pred && truth) fn++;
    else tn++;
  }
  const prec = tp + fp ? tp / (tp + fp) : 0;
  const rec = tp + fn ? tp / (tp + fn) : 0;
  const f1 = prec + rec ? (2 * prec * rec) / (prec + rec) : 0;
  const fpr = fp + tn ? fp / (fp + tn) : 0;
  console.log(
    `${name.padEnd(36)} | th=${threshold.toFixed(2)} | TP=${String(tp).padStart(2)} FP=${String(fp).padStart(3)} | Prec=${(prec * 100).toFixed(1).padStart(5)}% Rec=${(rec * 100).toFixed(1).padStart(5)}% F1=${(f1 * 100).toFixed(1).padStart(5)}% FPR=${(fpr * 100).toFixed(1).padStart(4)}%`,
  );
}

console.log('\n--- Benchmark Results (Held-out 484 RedNote notes) ---');
for (const th of [0.54, 0.56, 0.58, 0.60]) {
  evalConfig('Baseline: bge-small-zh only', th, false);
  evalConfig('Fused: bge-small-zh + signal-rules', th, true);
}
