import type { FilterConfig, FilterDecision, NormalizedItem } from '@/types/item';
import { evaluateL1, type L1RuleSet } from './l1-rules';
import {
  buildEmbeddingText,
  scoreAgainstAnchors,
  type AnchorVector,
  type InferenceProvider,
} from './l2-vector';
import { computeSignalAdjustment } from './signals';

export interface PipelineContext {
  rules: L1RuleSet;
  anchors: AnchorVector[];
  config: FilterConfig;
  provider: InferenceProvider | null;
  authorFeedCounts?: Record<string, number>;
  authorPositiveCounts?: Record<string, number>;
}

export interface BatchEvaluationResult {
  decisions: FilterDecision[];
  degraded: boolean;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`L2 inference timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Evaluate a batch of feed items through L1 -> L2 with strict Fail-Open degradation.
 */
export async function evaluateBatch(
  items: NormalizedItem[],
  ctx: PipelineContext,
): Promise<BatchEvaluationResult> {
  const decisionMap = new Map<string, FilterDecision>();
  const pendingForL2: NormalizedItem[] = [];

  const exactPosIds = new Set<string>();
  const exactNegMap = new Map<string, AnchorVector>();
  for (const anchor of ctx.anchors) {
    if (!anchor.itemId) continue;
    if (anchor.polarity === 'positive') {
      exactPosIds.add(anchor.itemId);
    } else if (anchor.polarity === 'negative' && anchor.weight >= 0.9) {
      exactNegMap.set(anchor.itemId, anchor);
    }
  }

  for (const item of items) {
    if (ctx.config.hideAds && item.is_promoted) {
      decisionMap.set(item.item_id, {
        item_id: item.item_id,
        blocked: true,
        layer: 'L1',
        score: 100,
        reason: '🚀 创作推广（起飞投流视频）',
      });
      continue;
    }
    const { decision } = evaluateL1(item, ctx.rules);
    if (decision) {
      decisionMap.set(item.item_id, decision);
      continue;
    }
    const exactNeg = exactNegMap.get(item.item_id);
    if (exactNeg && !exactPosIds.has(item.item_id) && !item.is_followed) {
      const matchedTitle = exactNeg.text?.split(' | ')[0]?.trim();
      decisionMap.set(item.item_id, {
        item_id: item.item_id,
        blocked: true,
        layer: 'L2',
        score: 1,
        reason: '历史投喂样本精确命中',
        matchedAnchorId: exactNeg.id,
        matchedTitle,
      });
      continue;
    }
    pendingForL2.push(item);
  }

  let degraded = false;
  const activeMode = ctx.provider?.mode ?? 'neural';
  const hasNegativeAnchors = ctx.anchors.some(
    (a) => a.polarity === 'negative' && (a.embedder ?? 'neural') === activeMode,
  );

  if (
    pendingForL2.length > 0 &&
    ctx.config.enableL2 &&
    hasNegativeAnchors &&
    ctx.provider?.isReady()
  ) {
    const CHUNK_SIZE = 4;
    for (let start = 0; start < pendingForL2.length; start += CHUNK_SIZE) {
      const chunk = pendingForL2.slice(start, start + CHUNK_SIZE);
      try {
        const texts = chunk.map(buildEmbeddingText);
        const embeddings = await withTimeout(
          ctx.provider.embedTexts(texts),
          ctx.config.inferenceTimeoutMs,
        );
        for (let i = 0; i < chunk.length; i++) {
          const item = chunk[i];
          const signal = ctx.config.enableSignalFusion
            ? computeSignalAdjustment(item, {
                authorFeedCount: item.author_id
                  ? ctx.authorFeedCounts?.[item.author_id] ?? 0
                  : 0,
                authorPositiveCount: item.author_id
                  ? ctx.authorPositiveCounts?.[item.author_id] ?? 0
                  : 0,
                enableSlopRhetoricGuard: ctx.config.enableSlopRhetoricGuard ?? true,
              })
            : undefined;
          const decision = scoreAgainstAnchors(
            item.item_id,
            embeddings[i],
            ctx.anchors,
            ctx.config,
            Date.now(),
            activeMode,
            signal,
            item.title,
            item.zone,
            item.platform,
          );
          decisionMap.set(item.item_id, decision);
        }
      } catch (err) {
        // Fail-Open: never block feed rendering when local inference fails or times out.
        console.warn('[AFP] L2 chunk inference failed/timed out:', err);
        degraded = true;
        const errMsg = err instanceof Error ? err.message : String(err);
        for (const item of chunk) {
          decisionMap.set(item.item_id, {
            item_id: item.item_id,
            blocked: false,
            layer: 'FAIL_OPEN',
            score: 0,
            reason: `本地推理降级放行 (${errMsg.slice(0, 48)})`,
          });
        }
      }
    }
  } else {
    if (pendingForL2.length > 0 && ctx.config.enableL2 && !ctx.provider?.isReady()) {
      degraded = true;
    }
    for (const item of pendingForL2) {
      decisionMap.set(item.item_id, {
        item_id: item.item_id,
        blocked: false,
        layer: degraded ? 'FAIL_OPEN' : 'L1',
        score: 0,
      });
    }
  }

  return {
    decisions: items.map((item) => decisionMap.get(item.item_id)!),
    degraded,
  };
}
