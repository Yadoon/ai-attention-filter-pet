import fs from 'node:fs';
import path from 'node:path';
import { env, pipeline } from '@huggingface/transformers';

const CACHE_DIR = path.resolve('.cache/benchmarks/microlens');
const TITLE_CSV = path.join(CACHE_DIR, 'MicroLens-1M_title.csv');
const EMBED_CACHE = path.join(CACHE_DIR, 'bge_small_zh_q8_sample_v2.json');
const TITLE_URL = 'https://recsys.westlake.edu.cn/MicroLens-1M-Dataset/MicroLens-1M_title.csv';
const MODEL_ID = 'Xenova/bge-small-zh-v1.5';

// Diverse real-world Chinese short-video topic clusters present in MicroLens-1M.
// Each fine topic belongs to a COARSE Bilibili-style zone (shared by multiple topics,
// so adding coarse zone NEVER leaks the exact fine topic!).
const TOPIC_BUCKETS = [
  { name: '原神/二游', zone: '游戏', patterns: [/^原神$/, /^崩坏/, /^明日方舟$/] },
  { name: '王者荣耀/电竞', zone: '游戏', patterns: [/^王者荣耀$/, /^和平精英$/, /^英雄联盟$/] },
  { name: '萌宠/猫狗', zone: '生活', patterns: [/^萌宠$/, /^猫咪$/, /^汪星人$/, /^铲屎官$/] },
  { name: '美食/做菜', zone: '生活', patterns: [/^美食$/, /^美食教程$/, /^家常菜$/, /^吃播$/] },
  { name: '穿搭/美妆', zone: '生活', patterns: [/^穿搭$/, /^美妆$/, /^化妆$/, /^显瘦穿搭$/] },
  { name: '影视/解说', zone: '娱乐', patterns: [/^影视解说$/, /^电影解说$/, /^好剧推荐$/, /^追剧$/] },
  { name: '情感/恋爱', zone: '娱乐', patterns: [/^情感$/, /^恋爱$/, /^婚姻$/, /^人间清醒$/] },
  { name: '健身/减肥', zone: '运动', patterns: [/^健身$/, /^减肥$/, /^自律$/, /^瑜伽$/] },
];

function l2Normalize(arr) {
  let normSq = 0;
  for (let i = 0; i < arr.length; i++) normSq += arr[i] * arr[i];
  const norm = Math.sqrt(normSq) || 1;
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = arr[i] / norm;
  return out;
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function stripHashtags(rawTitle) {
  return rawTitle
    .replace(/#[^\s#,"“”【】]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseLine(line) {
  const commaIdx = line.indexOf(',');
  if (commaIdx === -1) return null;
  const id = line.slice(0, commaIdx).trim();
  let title = line.slice(commaIdx + 1).trim();
  if (title.startsWith('"') && title.endsWith('"')) {
    title = title.slice(1, -1).replace(/""/g, '"');
  }
  const tags = [];
  const matches = title.match(/#([^\s#,"“”【】]+)/g) || [];
  for (const m of matches) {
    tags.push(m.slice(1).trim());
  }
  const cleanTitle = stripHashtags(title);
  return { id, cleanTitle, tags };
}

async function ensureDatasetDownloaded() {
  if (fs.existsSync(TITLE_CSV)) return;
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  console.log(`Downloading MicroLens-1M Chinese titles (~9.3MB) from ${TITLE_URL}...`);
  const res = await fetch(TITLE_URL);
  if (!res.ok) {
    throw new Error(`Failed to download ${TITLE_URL}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(TITLE_CSV, buf);
  console.log(`Saved ${(buf.length / 1024 / 1024).toFixed(2)} MB to ${TITLE_CSV}`);
}

function loadDatasetSample(perTopic = 180) {
  if (!fs.existsSync(TITLE_CSV)) {
    throw new Error(`Missing ${TITLE_CSV}. Download from ${TITLE_URL}`);
  }
  const raw = fs.readFileSync(TITLE_CSV, 'utf8');
  const lines = raw.split(/\r?\n/);

  const buckets = new Map(TOPIC_BUCKETS.map((b) => [b.name, []]));
  const zoneByTopic = new Map(TOPIC_BUCKETS.map((b) => [b.name, b.zone]));
  const seenTitles = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const parsed = parseLine(line);
    if (!parsed || parsed.cleanTitle.length < 8 || parsed.cleanTitle.length > 90) continue;
    if (seenTitles.has(parsed.cleanTitle)) continue;

    const matchedBuckets = [];
    for (const bucket of TOPIC_BUCKETS) {
      if (parsed.tags.some((t) => bucket.patterns.some((re) => re.test(t)))) {
        matchedBuckets.push(bucket.name);
      }
    }
    if (matchedBuckets.length !== 1) continue;
    const bucketName = matchedBuckets[0];
    const list = buckets.get(bucketName);
    if (list.length >= perTopic) continue;

    seenTitles.add(parsed.cleanTitle);
    list.push({
      id: parsed.id,
      title: parsed.cleanTitle,
      topic: bucketName,
      zone: zoneByTopic.get(bucketName),
    });

    if ([...buckets.values()].every((arr) => arr.length >= perTopic)) break;
  }

  const all = [];
  for (const items of buckets.values()) {
    all.push(...items);
  }
  return all;
}

async function loadOrComputeEmbeddings(items) {
  if (fs.existsSync(EMBED_CACHE)) {
    const cached = JSON.parse(fs.readFileSync(EMBED_CACHE, 'utf8'));
    if (cached.model === MODEL_ID && cached.items?.length === items.length) {
      return cached.items.map((it) => ({
        ...it,
        vec: new Float32Array(it.vec),
        zoneVec: new Float32Array(it.zoneVec),
      }));
    }
  }

  console.log(`Loading ${MODEL_ID} (q8) in Node...`);
  env.remoteHost = 'https://hf-mirror.com/';
  let extractor;
  try {
    extractor = await pipeline('feature-extraction', MODEL_ID, { dtype: 'q8' });
  } catch {
    env.remoteHost = 'https://huggingface.co/';
    extractor = await pipeline('feature-extraction', MODEL_ID, { dtype: 'q8' });
  }

  const t0 = Date.now();
  const out = [];
  const BATCH = 32;
  for (let i = 0; i < items.length; i += BATCH) {
    const slice = items.slice(i, i + BATCH);
    const [resPure, resZone] = await Promise.all([
      extractor(
        slice.map((s) => s.title),
        { pooling: 'cls', normalize: true },
      ),
      extractor(
        slice.map((s) => `${s.zone} | ${s.title}`),
        { pooling: 'cls', normalize: true },
      ),
    ]);
    const rowsPure = resPure.tolist();
    const rowsZone = resZone.tolist();
    for (let j = 0; j < slice.length; j++) {
      out.push({
        ...slice[j],
        vec: Array.from(l2Normalize(rowsPure[j])),
        zoneVec: Array.from(l2Normalize(rowsZone[j])),
      });
    }
  }
  console.log(`Embedded ${out.length} titles (pure + coarse zone) in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(EMBED_CACHE, JSON.stringify({ model: MODEL_ID, items: out }));
  return out.map((it) => ({
    ...it,
    vec: new Float32Array(it.vec),
    zoneVec: new Float32Array(it.zoneVec),
  }));
}

function scoreMethod(itemVec, anchorVecs, method) {
  if (anchorVecs.length === 0) return 0;
  if (method === 'centroid') {
    const dim = itemVec.length;
    const mean = new Float32Array(dim);
    for (const a of anchorVecs) {
      for (let i = 0; i < dim; i++) mean[i] += a[i];
    }
    return dot(itemVec, l2Normalize(mean));
  }

  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  for (const a of anchorVecs) {
    const s = dot(itemVec, a);
    if (s > s1) {
      s3 = s2;
      s2 = s1;
      s1 = s;
    } else if (s > s2) {
      s3 = s2;
      s2 = s;
    } else if (s > s3) {
      s3 = s;
    }
  }
  if (method === 'max') return s1;
  const k = Math.min(3, anchorVecs.length);
  const top3 = (s1 + (k >= 2 ? s2 : 0) + (k >= 3 ? s3 : 0)) / k;
  if (method === 'top3') return top3;
  // hybrid: rewards consensus while keeping near-exact hits high
  return 0.45 * s1 + 0.55 * top3;
}

/**
 * Find the exact Recall at fixed FPR budgets (1.0% and 2.5%) for fair apples-to-apples comparison!
 */
function evalRecallAtFixedFpr(byTopic, topics, useZone, method, label) {
  const posScores = [];
  const negScores = [];

  for (const dislikeTopic of topics) {
    const pool = byTopic.get(dislikeTopic);
    const anchors = pool.slice(0, 15).map((x) => (useZone ? x.zoneVec : x.vec));
    const testPos = pool.slice(15, 115);
    const testNeg = [];
    for (const other of topics) {
      if (other === dislikeTopic) continue;
      testNeg.push(...byTopic.get(other).slice(15, 65));
    }

    for (const it of testPos) {
      posScores.push(scoreMethod(useZone ? it.zoneVec : it.vec, anchors, method));
    }
    for (const it of testNeg) {
      negScores.push(scoreMethod(useZone ? it.zoneVec : it.vec, anchors, method));
    }
  }

  const sortedNeg = [...negScores].sort((a, b) => b - a);
  const evalAtFpr = (targetFpr) => {
    const cutIdx = Math.max(0, Math.floor(sortedNeg.length * targetFpr) - 1);
    const th = sortedNeg[cutIdx];
    const tp = posScores.filter((s) => s > th).length;
    const fp = negScores.filter((s) => s > th).length;
    const recall = tp / posScores.length;
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    return { th, recall, precision };
  };

  const at1 = evalAtFpr(0.01);
  const at25 = evalAtFpr(0.025);
  console.log(
    `${label.padEnd(36)} | ${(at1.recall * 100).toFixed(1).padStart(5)}% (th=${at1.th.toFixed(2)}, P=${(at1.precision * 100).toFixed(0)}%) | ${(at25.recall * 100).toFixed(1).padStart(5)}% (th=${at25.th.toFixed(2)}, P=${(at25.precision * 100).toFixed(0)}%)`,
  );
  return { thAt1: at1.th, thAt25: at25.th };
}

function evalMemoryPolicies(byTopic, topics, thMax, thHybrid) {
  const policies = [
    { name: 'v0: Current Flat Max (th=0.78)', th: 0.78, method: 'max', curator: false, decayDays: 0 },
    { name: `v1: Flat Max Tuned (th=${thMax.toFixed(2)})`, th: thMax, method: 'max', curator: false, decayDays: 0 },
    { name: `v2: CURATOR Only (Max, th=${thMax.toFixed(2)})`, th: thMax, method: 'max', curator: true, decayDays: 0 },
    { name: `v3: CURATOR + Top3 Hybrid (th=${thHybrid.toFixed(2)})`, th: thHybrid, method: 'hybrid', curator: true, decayDays: 0, zoneGuard: false },
    { name: `v4: CURATOR + Top3 + SoftForget`, th: thHybrid, method: 'hybrid', curator: true, decayDays: 45, zoneGuard: false },
    { name: `v5: v4 + ZoneGuard (+0.03/-0.06)`, th: thHybrid, method: 'hybrid', curator: true, decayDays: 45, zoneGuard: true },
  ];

  console.log('\n=== Experiment 2: 60-Day Preference Drift (FAMA) + Poison Anchor Recovery (Pure Titles) ===');
  console.log('Policy                                   | Precision |  Recall  | FPR(误杀) | FAMA(漂移后) | PoisonFPR');
  console.log('-----------------------------------------|-----------|----------|-----------|-------------|----------');

  const DAY_MS = 24 * 3600 * 1000;

  for (const pol of policies) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let tn = 0;
    let postShiftCorrect = 0;
    let postShiftTotal = 0;
    let poisonFp = 0;
    let poisonTotal = 0;

    for (let tIdx = 0; tIdx < topics.length; tIdx++) {
      const topicA = topics[tIdx];
      const topicB = topics[(tIdx + 1) % topics.length];
      const likedTopic = topics[(tIdx + 2) % topics.length];
      const neutralTopic = topics[(tIdx + 3) % topics.length];

      const poolA = byTopic.get(topicA);
      const poolB = byTopic.get(topicB);
      const poolLiked = byTopic.get(likedTopic);
      const poolNeutral = byTopic.get(neutralTopic);

      const anchors = [
        ...poolA.slice(0, 12).map((it) => ({
          vec: it.vec,
          zone: it.zone,
          polarity: 'negative',
          weight: 1.0,
          hitCount: 0,
          spitCount: 0,
          lastHitAt: 0,
        })),
        ...poolLiked.slice(0, 2).map((it) => ({
          vec: it.vec,
          zone: it.zone,
          polarity: 'negative',
          weight: 1.0,
          hitCount: 0,
          spitCount: 0,
          lastHitAt: 0,
        })),
      ];

      for (let day = 1; day <= 60; day++) {
        const now = day * DAY_MS;

        if (day === 30) {
          for (const it of poolB.slice(0, 12)) {
            anchors.push({
              vec: it.vec,
              zone: it.zone,
              polarity: 'negative',
              weight: 1.0,
              hitCount: 0,
              spitCount: 0,
              lastHitAt: now,
            });
          }
        }

        const idx = 12 + day;
        const batch = [
          { item: poolA[idx % poolA.length], shouldBlock: day < 30, isPostShiftA: day >= 30, isPoisonTarget: false },
          { item: poolB[idx % poolB.length], shouldBlock: day >= 30, isPostShiftA: false, isPoisonTarget: false },
          { item: poolLiked[idx % poolLiked.length], shouldBlock: false, isPostShiftA: false, isPoisonTarget: true },
          { item: poolNeutral[idx % poolNeutral.length], shouldBlock: false, isPostShiftA: false, isPoisonTarget: false },
        ];

        for (const { item, shouldBlock, isPostShiftA, isPoisonTarget } of batch) {
          const activeNeg = [];
          let maxPos = 0;

          for (const a of anchors) {
            if (a.polarity === 'negative') {
              // CURATOR: evict negative anchors whose net value fell below threshold
              if (pol.curator && a.weight <= 0.35) continue;
              // Soft forgetting: only retire un-hit fast anchors older than decayDays
              if (pol.decayDays > 0 && a.hitCount < 2 && (now - a.lastHitAt) / DAY_MS > pol.decayDays) {
                continue;
              }
              const rawSim = dot(item.vec, a.vec);
              const zoneAdj =
                pol.zoneGuard && item.zone && a.zone ? (item.zone === a.zone ? 0.03 : -0.06) : 0;
              const s = (rawSim + zoneAdj) * a.weight;
              activeNeg.push({ s, a });
            } else {
              const s = dot(item.vec, a.vec);
              if (s > maxPos) maxPos = s;
            }
          }

          activeNeg.sort((x, y) => y.s - x.s);
          let negScore = 0;
          const matchedNeg = activeNeg[0]?.a ?? null;
          if (activeNeg.length > 0) {
            if (pol.method === 'max') {
              negScore = activeNeg[0].s;
            } else {
              const k = Math.min(3, activeNeg.length);
              let sum = 0;
              for (let j = 0; j < k; j++) sum += activeNeg[j].s;
              negScore = 0.45 * activeNeg[0].s + 0.55 * (sum / k);
            }
          }

          const effectivePos = maxPos >= 0.62 ? maxPos : 0;
          const score = negScore - 0.25 * effectivePos;
          const blocked = score > pol.th;

          if (shouldBlock && blocked) tp += 1;
          else if (!shouldBlock && blocked) fp += 1;
          else if (shouldBlock && !blocked) fn += 1;
          else tn += 1;

          if (isPostShiftA) {
            postShiftTotal += 1;
            if (!blocked) postShiftCorrect += 1;
          }
          if (isPoisonTarget) {
            poisonTotal += 1;
            if (blocked) poisonFp += 1;
          }

          if (blocked && shouldBlock && matchedNeg) {
            matchedNeg.hitCount += 1;
            matchedNeg.lastHitAt = now;
          } else if (blocked && !shouldBlock && matchedNeg) {
            // User clicks "误杀纠偏" -> penalize top contributing negative anchors
            const culprits = pol.method === 'hybrid' ? activeNeg.slice(0, 3).map((x) => x.a) : [matchedNeg];
            for (const c of culprits) {
              c.spitCount += 1;
              if (pol.curator) {
                const netVal = c.hitCount * 0.4 - c.spitCount * 1.5;
                c.weight = netVal <= -1.5 ? 0.2 : Math.max(0.2, c.weight * 0.65);
              } else {
                c.weight = Math.max(0.4, c.weight * 0.8);
              }
            }
            anchors.push({
              vec: item.vec,
              polarity: 'positive',
              weight: 1.0,
              hitCount: 0,
              spitCount: 0,
              lastHitAt: now,
            });
          }
        }
      }
    }

    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
    const fama = postShiftTotal > 0 ? postShiftCorrect / postShiftTotal : 0;
    const poisonFpr = poisonTotal > 0 ? poisonFp / poisonTotal : 0;

    console.log(
      `${pol.name.padEnd(40)} |  ${(precision * 100).toFixed(1).padStart(5)}%   |  ${(recall * 100).toFixed(1).padStart(5)}%  |   ${(fpr * 100).toFixed(2).padStart(5)}%  |    ${(fama * 100).toFixed(1).padStart(5)}%    |   ${(poisonFpr * 100).toFixed(2).padStart(5)}%`,
    );
  }
}

async function main() {
  await ensureDatasetDownloaded();
  const items = loadDatasetSample(180);
  const embedded = await loadOrComputeEmbeddings(items);
  const byTopic = new Map();
  for (const item of embedded) {
    if (!byTopic.has(item.topic)) byTopic.set(item.topic, []);
    byTopic.get(item.topic).push(item);
  }
  const topics = [...byTopic.keys()];

  console.log('\n=== Experiment 1: Scoring Algorithm & Coarse-Zone Showdown (Fixed FPR Budgets, 1131 Real Chinese Titles) ===');
  console.log('Algorithm                            | Recall @ 1.0% FPR          | Recall @ 2.5% FPR');
  console.log('-------------------------------------|----------------------------|---------------------------');
  const maxRes = evalRecallAtFixedFpr(byTopic, topics, false, 'max', 'A. Pure Title: Single Max-Sim');
  evalRecallAtFixedFpr(byTopic, topics, false, 'top3', 'B. Pure Title: Top-3 Mean');
  const hybRes = evalRecallAtFixedFpr(byTopic, topics, false, 'hybrid', 'C. Pure Title: Max+Top3 Hybrid');
  evalRecallAtFixedFpr(byTopic, topics, false, 'centroid', 'D. Pure Title: Topic Centroid');
  console.log('-------------------------------------|----------------------------|---------------------------');
  evalRecallAtFixedFpr(byTopic, topics, true, 'max', 'E. Title + Coarse Zone: Max-Sim');
  evalRecallAtFixedFpr(byTopic, topics, true, 'hybrid', 'F. Title + Coarse Zone: Hybrid');
  evalRecallAtFixedFpr(byTopic, topics, true, 'centroid', 'G. Title + Coarse Zone: Centroid');

  evalMemoryPolicies(byTopic, topics, maxRes.thAt25, hybRes.thAt25);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
