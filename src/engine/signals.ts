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
  comboMinMatches?: number;
  comboDelta?: number;
  maxPlatformDelta?: number;
}

export interface SignalRulesPack {
  schemaVersion: number;
  updatedAt: string;
  source?: string;
  global?: PlatformSignalRulePack;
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
  comboMinMatches: number;
  comboDelta: number;
  maxPlatformDelta: number;
}

function compileSingleRulePack(raw: PlatformSignalRulePack): CompiledPlatformRules {
  return {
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
    comboMinMatches: raw.comboMinMatches ?? 99,
    comboDelta: raw.comboDelta ?? 0,
    maxPlatformDelta: raw.maxPlatformDelta ?? 0.14,
  };
}

function compileRulesPack(pack: SignalRulesPack): {
  global?: CompiledPlatformRules;
  platforms: Partial<Record<Platform, CompiledPlatformRules>>;
} {
  const platforms: Partial<Record<Platform, CompiledPlatformRules>> = {};
  for (const [platform, raw] of Object.entries(pack.platforms) as Array<
    [Platform, PlatformSignalRulePack | undefined]
  >) {
    if (!raw) continue;
    platforms[platform] = compileSingleRulePack(raw);
  }
  return {
    global: pack.global ? compileSingleRulePack(pack.global) : undefined,
    platforms,
  };
}

let activeRulesPack = compileRulesPack(defaultSignalRules as SignalRulesPack);

/**
 * Hot-swap external community/remote signal rules JSON at runtime without rebuilding the extension.
 */
export function setActiveSignalRulesPack(pack: SignalRulesPack): void {
  activeRulesPack = compileRulesPack(pack);
}

export interface SignalContext {
  authorFeedCount: number;
  authorPositiveCount: number;
  /** Enable cross-platform pseudo-causal / slop rhetoric rules (default true). */
  enableSlopRhetoricGuard?: boolean;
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

  // 5. Decoupled per-platform & cross-platform declarative signal rules.
  const title = item.title ?? '';
  const author = item.author_name ?? '';
  if (ctx.enableSlopRhetoricGuard !== false && activeRulesPack.global) {
    delta += applyCompiledRules(activeRulesPack.global, title, author, undefined, notes).delta;
  }
  const platformRules = activeRulesPack.platforms[item.platform];
  if (platformRules) {
    delta += applyCompiledRules(platformRules, title, author, likes, notes).delta;
  }

  const clamped = Math.max(MIN_DELTA, Math.min(MAX_DELTA, delta));
  return {
    bypass: false,
    delta: Number(clamped.toFixed(3)),
    notes,
  };
}

function applyCompiledRules(
  rules: CompiledPlatformRules,
  title: string,
  author: string,
  likes: number | undefined,
  notes: string[],
): { delta: number; matchCount: number } {
  let pDelta = 0;
  let matchCount = 0;
  let hasCommercialSignal = false;

  for (const rule of rules.titleRules) {
    if (rule.re.test(title)) {
      pDelta += rule.delta;
      matchCount += 1;
      hasCommercialSignal = true;
      notes.push(`${rule.label}(+${rule.delta.toFixed(2)})`);
    }
  }
  for (const rule of rules.authorRules) {
    if (author && rule.re.test(author)) {
      pDelta += rule.delta;
      matchCount += 1;
      hasCommercialSignal = true;
      notes.push(`${rule.label}(+${rule.delta.toFixed(2)})`);
    }
  }
  if (rules.comboDelta > 0 && matchCount >= rules.comboMinMatches) {
    pDelta += rules.comboDelta;
    notes.push(`修辞组合加权(+${rules.comboDelta.toFixed(2)})`);
  }
  if (rules.emojiDelta > 0) {
    const emojis = title.match(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu);
    if (emojis && emojis.length >= rules.minEmojiCount) {
      pDelta += rules.emojiDelta;
      notes.push(`高密Emoji(+${rules.emojiDelta.toFixed(2)})`);
    }
  }
  if (rules.exclamationDelta > 0) {
    const excls = title.match(/[!！‼️]/g);
    if (excls && excls.length >= rules.minExclamationCount) {
      pDelta += rules.exclamationDelta;
      notes.push(`强情绪标点(+${rules.exclamationDelta.toFixed(2)})`);
    }
  }
  if (pDelta > rules.maxPlatformDelta) {
    pDelta = rules.maxPlatformDelta;
  }
  if (
    !hasCommercialSignal &&
    rules.highLikeProtection &&
    typeof likes === 'number' &&
    likes >= rules.highLikeProtection.minLikes
  ) {
    pDelta += rules.highLikeProtection.delta;
    notes.push(`${rules.highLikeProtection.label}(${rules.highLikeProtection.delta.toFixed(2)})`);
  }

  return { delta: pDelta, matchCount };
}

/**
 * Evaluate cross-platform pseudo-causal / slop rhetoric signals for a title & author.
 * Used both inside L2 signal fusion and cross-modal voiceprint penalty escalation.
 */
export function evaluateSlopRhetoricSignal(
  title: string | undefined,
  author?: string,
): { matched: boolean; delta: number; matchCount: number; notes: string[] } {
  const globalRules = activeRulesPack.global;
  if (!globalRules) return { matched: false, delta: 0, matchCount: 0, notes: [] };
  const notes: string[] = [];
  const { delta, matchCount } = applyCompiledRules(
    globalRules,
    title ?? '',
    author ?? '',
    undefined,
    notes,
  );
  return {
    matched: matchCount > 0,
    delta: Number(delta.toFixed(3)),
    matchCount,
    notes,
  };
}
