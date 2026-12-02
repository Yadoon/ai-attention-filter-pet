import type { NormalizedItem, Platform } from '@/types/item';
import defaultSignalRules from './signal-rules.default.json';

export interface SignalRuleItem {
  id: string;
  label: string;
  pattern: string;
  delta: number;
}

export interface PlatformSignalRulePack {
  titleRules: SignalRuleItem[];
  authorRules: SignalRuleItem[];
  minEmojiCount?: number;
  emojiDelta?: number;
  minExclamationCount?: number;
  exclamationDelta?: number;
  highLikeProtection?: {
    minLikes: number;
    delta: number;
    label: string;
  };
  maxPlatformDelta?: number;
}

export interface SignalRulesPack {
  schemaVersion: number;
  updatedAt: string;
  source?: string;
  platforms: Partial<Record<Platform, PlatformSignalRulePack>>;
}

interface CompiledPlatformRules {
  titleRules: Array<{ label: string; re: RegExp; delta: number }>;
  authorRules: Array<{ label: string; re: RegExp; delta: number }>;
  minEmojiCount: number;
  emojiDelta: number;
  minExclamationCount: number;
  exclamationDelta: number;
  highLikeProtection?: { minLikes: number; delta: number; label: string };
  maxPlatformDelta: number;
}

function compileRulesPack(pack: SignalRulesPack): Partial<Record<Platform, CompiledPlatformRules>> {
  const out: Partial<Record<Platform, CompiledPlatformRules>> = {};
  for (const [platform, raw] of Object.entries(pack.platforms) as Array<
    [Platform, PlatformSignalRulePack | undefined]
  >) {
    if (!raw) continue;
    out[platform] = {
      titleRules: (raw.titleRules ?? []).map((r) => ({
        label: r.label,
        re: new RegExp(r.pattern, 'i'),
        delta: r.delta,
      })),
      authorRules: (raw.authorRules ?? []).map((r) => ({
        label: r.label,
        re: new RegExp(r.pattern, 'i'),
        delta: r.delta,
      })),
      minEmojiCount: raw.minEmojiCount ?? 99,
      emojiDelta: raw.emojiDelta ?? 0,
      minExclamationCount: raw.minExclamationCount ?? 99,
      exclamationDelta: raw.exclamationDelta ?? 0,
      highLikeProtection: raw.highLikeProtection,
      maxPlatformDelta: raw.maxPlatformDelta ?? 0.14,
    };
  }
  return out;
}

let activeRulesPack: Partial<Record<Platform, CompiledPlatformRules>> = compileRulesPack(
  defaultSignalRules as SignalRulesPack,
);

/**
 * Hot-swap external community/remote signal rules JSON at runtime without rebuilding the extension.
 */
export function setActiveSignalRulesPack(pack: SignalRulesPack): void {
  activeRulesPack = compileRulesPack(pack);
}

export interface SignalContext {
  authorFeedCount: number;
  authorPositiveCount: number;
}

export interface SignalAdjustment {
  /** If true (e.g., followed creator), bypass L2 blocking completely. */
  bypass: boolean;
  /** Additive score delta clamped to [-0.16, +0.20]. Positive = more likely spam, negative = quality protection. */
  delta: number;
  /** Human-readable breakdown for Debug Mode tooltip. */
  notes: string[];
}

const MIN_DELTA = -0.16;
const MAX_DELTA = 0.2;

/**
 * Compute observable-signal score refinement from video metadata (like rate, danmaku rate,
 * duration, followed status, and per-author feed/whitelist history).
 */
export function computeSignalAdjustment(
  item: NormalizedItem,
  ctx: SignalContext,
): SignalAdjustment {
  if (item.is_followed) {
    return {
      bypass: true,
      delta: -0.3,
      notes: ['已关注UP主豁免'],
    };
  }

  let delta = 0;
  const notes: string[] = [];

  // 1. Per-author local history (strongest personal signal).
  if (ctx.authorFeedCount > 0) {
    const boost = Math.min(0.16, ctx.authorFeedCount * 0.08);
    delta += boost;
    notes.push(`同UP曾投喂${ctx.authorFeedCount}次(+${boost.toFixed(2)})`);
  }
  if (ctx.authorPositiveCount > 0) {
    delta -= 0.1;
    notes.push('白库UP保护(-0.10)');
  }

  // 2. Like rate (views >= 1000; available via homepage rcmd API).
  const views = item.metrics?.views;
  const likes = item.metrics?.likes;
  const danmaku = item.metrics?.danmaku;

  if (typeof views === 'number' && views > 0 && typeof likes === 'number') {
    const likeRate = likes / views;
    const pct = (likeRate * 100).toFixed(1);
    if (views >= 5000 && likeRate < 0.012) {
      delta += 0.06;
      notes.push(`低赞率${pct}%(+0.06)`);
    } else if (views >= 1000 && likeRate > 0.05) {
      delta -= 0.06;
      notes.push(`高赞保护${pct}%(-0.06)`);
    }
  }

  // 3. Danmaku engagement rate.
  if (typeof views === 'number' && views > 0 && typeof danmaku === 'number') {
    const dmRate = danmaku / views;
    if (views >= 3000 && (danmaku === 0 || dmRate < 0.0005)) {
      delta += 0.04;
      notes.push(danmaku === 0 ? '零弹幕(+0.04)' : '极低弹幕(+0.04)');
    } else if (views >= 1000 && dmRate > 0.004) {
      delta -= 0.04;
      notes.push('高弹幕保护(-0.04)');
    }
  }

  // 4. Duration heuristic (short clickbait clips vs deep long-form videos).
  if (typeof item.duration_sec === 'number' && item.duration_sec > 0) {
    if (item.duration_sec < 90) {
      delta += 0.03;
      notes.push('超短视频(+0.03)');
    } else if (item.duration_sec >= 900) {
      delta -= 0.04;
      notes.push('深度长视频(-0.04)');
    }
  }

  // 5. Decoupled per-platform declarative signal rules (e.g., CHASM-calibrated Xiaohongshu soft-ad pack).
  const platformRules = activeRulesPack[item.platform];
  if (platformRules) {
    let pDelta = 0;
    let hasCommercialSignal = false;
    const title = item.title ?? '';
    const author = item.author_name ?? '';

    for (const rule of platformRules.titleRules) {
      if (rule.re.test(title)) {
        pDelta += rule.delta;
        hasCommercialSignal = true;
        notes.push(`${rule.label}(+${rule.delta.toFixed(2)})`);
      }
    }
    for (const rule of platformRules.authorRules) {
      if (author && rule.re.test(author)) {
        pDelta += rule.delta;
        hasCommercialSignal = true;
        notes.push(`${rule.label}(+${rule.delta.toFixed(2)})`);
      }
    }
    if (platformRules.emojiDelta > 0) {
      const emojis = title.match(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu);
      if (emojis && emojis.length >= platformRules.minEmojiCount) {
        pDelta += platformRules.emojiDelta;
        notes.push(`高密Emoji(+${platformRules.emojiDelta.toFixed(2)})`);
      }
    }
    if (platformRules.exclamationDelta > 0) {
      const excls = title.match(/[!！‼️]/g);
      if (excls && excls.length >= platformRules.minExclamationCount) {
        pDelta += platformRules.exclamationDelta;
        notes.push(`强情绪标点(+${platformRules.exclamationDelta.toFixed(2)})`);
      }
    }
    if (pDelta > platformRules.maxPlatformDelta) {
      pDelta = platformRules.maxPlatformDelta;
    }
    if (
      !hasCommercialSignal &&
      platformRules.highLikeProtection &&
      typeof likes === 'number' &&
      likes >= platformRules.highLikeProtection.minLikes
    ) {
      pDelta += platformRules.highLikeProtection.delta;
      notes.push(
        `${platformRules.highLikeProtection.label}(${platformRules.highLikeProtection.delta.toFixed(2)})`,
      );
    }
    delta += pDelta;
  }

  const clamped = Math.max(MIN_DELTA, Math.min(MAX_DELTA, delta));
  return {
    bypass: false,
    delta: Number(clamped.toFixed(3)),
    notes,
  };
}
