import type { FilterDecision, NormalizedItem } from '@/types/item';
import { openDecisionInspector } from '@/ui/decision-inspector';
import { getActivePetSkin } from '@/ui/pet-skins';
import type { AdapterCallbacks, CardBinding, SiteAdapter } from './base';

const FEED_BTN_CLASS = 'afp-dy-feed-btn';
const MASK_CLASS = 'afp-dy-mask';
const DEBUG_BADGE_CLASS = 'afp-dy-debug-badge';

const DY_CHANNEL_ZONE_MAP: Record<string, string> = {
  游戏: '游戏',
  知识: '知识',
  科技: '科技',
  数码: '科技',
  美食: '美食',
  影视: '影视',
  二次元: '动画',
  动漫: '动画',
  音乐: '音乐',
  体育: '体育',
  时尚: '时尚',
  美妆: '时尚',
  生活: '生活',
  旅行: '生活',
  汽车: '科技',
};

function parseChineseCount(raw?: string | null): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/,/g, '').trim();
  const m = cleaned.match(/^([\d.]+)\s*([万亿kKwW]?)$/);
  if (!m) return undefined;
  const num = Number.parseFloat(m[1]);
  if (!Number.isFinite(num)) return undefined;
  const unit = m[2].toLowerCase();
  if (unit === '万' || unit === 'w') return Math.round(num * 10_000);
  if (unit === '亿') return Math.round(num * 100_000_000);
  if (unit === 'k') return Math.round(num * 1_000);
  return Math.round(num);
}

function parseDurationSec(raw?: string | null): number | undefined {
  if (!raw) return undefined;
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return undefined;
  if (m[3] !== undefined) {
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return Number(m[1]) * 60 + Number(m[2]);
}

function isPureMetricText(text: string): boolean {
  return (
    /^[\d.,]+\s*[万亿kKwW]?$/.test(text) ||
    /^\d{1,2}:\d{2}(:\d{2})?$/.test(text) ||
    /^\d+(分钟|小时|天|周|月|年)前$/.test(text) ||
    text === '精选' ||
    text === '广告' ||
    text === '藏进小窝'
  );
}

function getActiveChannelZone(): string | undefined {
  const candidates = document.querySelectorAll<HTMLElement>(
    '[data-e2e="jingxuan-tab"] [aria-selected="true"], [role="tab"][aria-selected="true"], [class*="channel"] [class*="active"]',
  );
  for (const el of candidates) {
    const label = el.textContent?.trim();
    if (label && DY_CHANNEL_ZONE_MAP[label]) {
      return DY_CHANNEL_ZONE_MAP[label];
    }
  }
  return undefined;
}

function extractVideoId(card: HTMLElement): string | null {
  const links = card.querySelectorAll<HTMLAnchorElement>('a[href*="/video/"]');
  for (const a of links) {
    const m = (a.getAttribute('href') ?? '').match(/\/video\/(\d{15,22})/);
    if (m?.[1]) return m[1];
  }
  const idAttr = card.id || card.getAttribute('data-aweme-id') || '';
  const mId = idAttr.match(/(\d{15,22})/);
  if (mId?.[1]) return mId[1];
  return null;
}

const IGNORED_ALT_WORDS = new Set([
  'download',
  'image',
  'img',
  'icon',
  'avatar',
  'cover',
  'logo',
  'play',
  'pause',
  'close',
  'share',
  'like',
  '下载',
  '封面',
  '头像',
  '图标',
  '播放',
]);

function isJunkTitle(text: string): boolean {
  const t = text.trim();
  if (t.length < 4) return true;
  if (isPureMetricText(t)) return true;
  if (IGNORED_ALT_WORDS.has(t.toLowerCase())) return true;
  // Reject pure timestamp/metric concatenations like "45:406005" or "00:12/07:41"
  if (/^[\d\s:/.·,万千亿wWkKmM+-]+$/.test(t)) return true;
  // Reject single short ASCII tokens injected by third-party extensions (e.g. "download", "save-btn")
  if (/^[a-z0-9_-]{1,14}$/i.test(t)) return true;
  return false;
}

function extractTitle(card: HTMLElement): string {
  const explicitSelectors = [
    '[data-e2e="video-desc"]',
    '[data-e2e="video-title"]',
    'h3',
    'h2',
  ];
  for (const sel of explicitSelectors) {
    const el = card.querySelector<HTMLElement>(sel);
    if (el && !el.closest(`.${MASK_CLASS}, .${FEED_BTN_CLASS}`)) {
      const t = el.textContent?.trim() ?? '';
      if (!isJunkTitle(t)) return t;
    }
  }

  // Prefer real visible title text inside the card before falling back to cover img[alt].
  let best = '';
  const nodes = card.querySelectorAll<HTMLElement>('a, p, span, div');
  for (const node of nodes) {
    if (node.closest(`.${MASK_CLASS}, .${FEED_BTN_CLASS}, .${DEBUG_BADGE_CLASS}`)) continue;
    if (node.children.length > 1) continue;
    const t = node.textContent?.trim() ?? '';
    if (t.length < 4 || t.length > 140) continue;
    if (t.startsWith('@') || isJunkTitle(t)) continue;
    if (t.length > best.length) best = t;
  }
  if (best) return best;

  // Fallback to cover img[alt] ONLY on large cover images (never tiny extension icons like "download").
  for (const img of card.querySelectorAll<HTMLImageElement>('img[alt]')) {
    const rect = img.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 80) continue;
    const alt = img.getAttribute('alt')?.trim() ?? '';
    if (!isJunkTitle(alt)) return alt;
  }
  return '';
}

function extractAuthor(card: HTMLElement): { authorId: string; authorName: string } {
  let authorId = '';
  const userLink = card.querySelector<HTMLAnchorElement>('a[href*="/user/"]');
  if (userLink) {
    const m = (userLink.getAttribute('href') ?? '').match(/\/user\/([^/?#]+)/);
    if (m?.[1]) authorId = m[1];
  }
  const nameEl = card.querySelector<HTMLElement>(
    '[data-e2e="video-author-name"], [data-e2e="feed-video-nickname"]',
  );
  if (nameEl?.textContent?.trim()) {
    return { authorId, authorName: nameEl.textContent.trim().replace(/^@/, '') };
  }
  if (userLink?.textContent?.trim()) {
    return { authorId, authorName: userLink.textContent.trim().replace(/^@/, '') };
  }
  const spans = card.querySelectorAll<HTMLElement>('span, p');
  for (const s of spans) {
    if (s.children.length > 0) continue;
    const t = s.textContent?.trim() ?? '';
    if (t.startsWith('@') && t.length >= 2 && t.length <= 30) {
      return { authorId, authorName: t.slice(1) };
    }
  }
  return { authorId, authorName: '' };
}

function extractMetrics(card: HTMLElement): { likes?: number; durationSec?: number } {
  let likes: number | undefined;
  let durationSec: number | undefined;
  const leaves = card.querySelectorAll<HTMLElement>('span, div');
  for (const el of leaves) {
    if (el.children.length > 0) continue;
    if (el.closest(`.${MASK_CLASS}, .${FEED_BTN_CLASS}, .${DEBUG_BADGE_CLASS}`)) continue;
    const t = el.textContent?.trim() ?? '';
    if (!t || t.length > 12) continue;
    if (durationSec === undefined) {
      const d = parseDurationSec(t);
      if (d !== undefined) {
        durationSec = d;
        continue;
      }
    }
    if (likes === undefined) {
      const c = parseChineseCount(t);
      if (c !== undefined) {
        likes = c;
      }
    }
  }
  return { likes, durationSec };
}

function hashFallbackId(title: string, author: string): string {
  let h = 2166136261;
  const str = `${title}|${author}`;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `dy_${(h >>> 0).toString(16)}`;
}

function findCardContainer(startEl: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = startEl;
  let best: HTMLElement | null = null;
  for (let depth = 0; depth < 6 && cur; depth += 1) {
    const rect = cur.getBoundingClientRect();
    if (rect.width >= 160 && rect.width <= 620 && rect.height >= 150 && rect.height <= 760) {
      best = cur;
      if (
        cur.tagName === 'LI' ||
        cur.id.startsWith('waterfall_item_') ||
        cur.getAttribute('data-e2e')?.includes('item')
      ) {
        return cur;
      }
    }
    if (rect.width > 680 || rect.height > 820) break;
    cur = cur.parentElement;
  }
  return best;
}

export class DouyinAdapter implements SiteAdapter {
  readonly platform = 'douyin' as const;

  scanCards(apiCache: Map<string, NormalizedItem>): CardBinding[] {
    const cardSet = new Set<HTMLElement>();

    // 1. Direct waterfall / scroll-list / search card containers (e.g. /jingxuan, /discover, /search)
    const directCandidates = document.querySelectorAll<HTMLElement>(
      '[id^="waterfall_item_"], [data-e2e="scroll-list"] > li, [data-e2e="scroll-list"] > div, [data-e2e="search-result-item"]',
    );
    for (const el of directCandidates) {
      if (el.closest('header, nav, [data-e2e="douyin-navigation"], [data-e2e="feed-active-video"]')) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width >= 160 && rect.width <= 620 && rect.height >= 150 && rect.height <= 760) {
        cardSet.add(el);
      }
    }

    // 2. Fallback: walk up from any /video/<id> link inside grid/waterfall layouts
    const videoLinks = document.querySelectorAll<HTMLAnchorElement>('a[href*="/video/"]');
    for (const link of videoLinks) {
      if (link.closest('header, nav, [data-e2e="douyin-navigation"], [data-e2e="feed-active-video"]')) {
        continue;
      }
      const container = findCardContainer(link);
      if (container) cardSet.add(container);
    }

    // 3. Structural detector for /jingxuan React cards (which often use onClick divs with no <a> href):
    // Find card-sized covers (<img>) and walk up to the smallest ancestor containing a title / @author
    // and exactly one large cover image (so row/grid containers are never selected).
    if (cardSet.size === 0) {
      const imgs = document.querySelectorAll<HTMLImageElement>('img');
      for (const img of imgs) {
        if (img.closest('header, nav, [data-e2e="douyin-navigation"], [data-e2e="feed-active-video"]')) {
          continue;
        }
        const imgRect = img.getBoundingClientRect();
        if (
          imgRect.width < 150 ||
          imgRect.width > 540 ||
          imgRect.height < 85 ||
          imgRect.height > 420
        ) {
          continue;
        }
        let cur: HTMLElement | null = img.parentElement;
        let matchedCard: HTMLElement | null = null;
        for (let depth = 0; depth < 6 && cur; depth += 1) {
          const rect = cur.getBoundingClientRect();
          if (rect.width > 580 || rect.height > 560) break;
          if (rect.width >= 165 && rect.height >= 145) {
            // Ensure this container only holds this single cover image (not a multi-card row)
            let bigImgCount = 0;
            for (const subImg of cur.querySelectorAll('img')) {
              const sr = subImg.getBoundingClientRect();
              if (sr.width >= 150 && sr.height >= 85) {
                bigImgCount += 1;
                if (bigImgCount > 1) break;
              }
            }
            if (bigImgCount === 1) {
              const txt = (cur.textContent ?? '').trim();
              if (txt.length >= 8 && (txt.includes('@') || extractTitle(cur).length >= 5)) {
                matchedCard = cur;
                // Keep walking 1 more level only if parent still has 1 big image and reasonable height
                if (txt.includes('@')) break;
              }
            }
          }
          cur = cur.parentElement;
        }
        if (matchedCard) {
          cardSet.add(matchedCard);
        }
      }
    }

    const activeZone = getActiveChannelZone();
    const results: CardBinding[] = [];

    for (const card of cardSet) {
      const title = extractTitle(card);
      if (!title) continue;

      const { authorId, authorName } = extractAuthor(card);
      const itemId = extractVideoId(card) ?? hashFallbackId(title, authorName);

      // Handle virtualized DOM recycling cleanly.
      if (card.dataset.afpDouyinId && card.dataset.afpDouyinId !== itemId) {
        this.restoreCard(card);
        card.querySelector(`.${DEBUG_BADGE_CLASS}`)?.remove();
        card.querySelector(`.${FEED_BTN_CLASS}`)?.remove();
      }
      card.dataset.afpDouyinId = itemId;

      const cached = apiCache.get(itemId);
      const { likes, durationSec } = extractMetrics(card);

      const item: NormalizedItem = cached ?? {
        item_id: itemId,
        platform: 'douyin',
        media_type: durationSec && durationSec >= 180 ? 'video' : 'short_video',
        title,
        author_id: authorId,
        author_name: authorName,
        tags: [],
        zone: activeZone,
        duration_sec: durationSec,
        metrics: likes !== undefined ? { likes } : undefined,
        fetched_at: Date.now(),
      };

      results.push({ element: card, item });
    }

    return results;
  }

  attachFeedButton(binding: CardBinding, callbacks: AdapterCallbacks): void {
    const { element, item } = binding;
    if (element.querySelector(`.${FEED_BTN_CLASS}`)) return;

    const computed = window.getComputedStyle(element);
    if (computed.position === 'static') {
      element.style.position = 'relative';
    }

    const bar = document.createElement('div');
    bar.className = FEED_BTN_CLASS;
    Object.assign(bar.style, {
      position: 'absolute',
      top: '8px',
      right: '8px',
      zIndex: '20',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '5px',
      opacity: '0',
      transition: 'opacity 140ms ease',
      pointerEvents: 'auto',
    });

    const pillStyle: Partial<CSSStyleDeclaration> = {
      padding: '3px 8px',
      borderRadius: '999px',
      border: '1px solid rgba(255, 255, 255, 0.55)',
      background: 'rgba(28, 25, 23, 0.76)',
      color: '#FAF5EB',
      fontSize: '11px',
      fontWeight: '600',
      cursor: 'pointer',
      backdropFilter: 'blur(6px)',
      lineHeight: '1.3',
    };

    let bgmBusy = false;

    if (callbacks.onCaptureCardBgm) {
      const bgmBtn = document.createElement('button');
      bgmBtn.type = 'button';
      bgmBtn.textContent = '🎵 BGM';
      bgmBtn.title = `收录《${item.title.slice(0, 18)}》的 4 秒 BGM 到音轨库`;
      Object.assign(bgmBtn.style, pillStyle, {
        borderColor: 'rgba(251, 191, 36, 0.72)',
        color: '#FDE68A',
      });
      bgmBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (bgmBusy || !callbacks.onCaptureCardBgm) return;
        bgmBusy = true;
        bgmBtn.disabled = true;
        bar.style.opacity = '1';
        bgmBtn.textContent = '🎵 0%';
        void callbacks
          .onCaptureCardBgm(item, element, (pct) => {
            bgmBtn.textContent = `🎵 ${pct}%`;
          })
          .then((res) => {
            bgmBtn.textContent = res.ok ? '✓ 已收录' : '× 失败';
            bgmBtn.title = res.message;
            window.setTimeout(() => {
              bgmBusy = false;
              bgmBtn.disabled = false;
              bgmBtn.textContent = '🎵 BGM';
              bgmBtn.title = `收录《${item.title.slice(0, 18)}》的 4 秒 BGM 到音轨库`;
            }, 2200);
          })
          .catch(() => {
            bgmBusy = false;
            bgmBtn.disabled = false;
            bgmBtn.textContent = '🎵 BGM';
          });
      });
      bar.appendChild(bgmBtn);
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '藏进小窝';
    btn.title = '让宠物把这类视频藏进小窝';
    Object.assign(btn.style, pillStyle);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onFeed(item, element);
    });
    bar.appendChild(btn);

    element.addEventListener('mouseenter', () => {
      bar.style.opacity = '1';
    });
    element.addEventListener('mouseleave', () => {
      if (!bgmBusy) bar.style.opacity = '0';
    });

    element.appendChild(bar);
  }

  applyMask(
    binding: CardBinding,
    decision: FilterDecision,
    callbacks: AdapterCallbacks,
  ): void {
    const { element, item } = binding;
    const existing = element.querySelector<HTMLElement>(`.${MASK_CLASS}`);
    if (existing) existing.remove();

    const computed = window.getComputedStyle(element);
    if (computed.position === 'static') {
      element.style.position = 'relative';
    }

    const skin = getActivePetSkin();
    const t = skin.uiTokens;

    const mask = document.createElement('div');
    mask.className = MASK_CLASS;
    Object.assign(mask.style, {
      position: 'absolute',
      inset: '0',
      zIndex: '25',
      boxSizing: 'border-box',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '7px',
      padding: '12px',
      textAlign: 'center',
      borderRadius: '12px',
      background: t.maskBg,
      border: `1px solid ${t.border}`,
      backdropFilter: 'blur(8px)',
      WebkitBackdropFilter: 'blur(8px)',
      color: t.text,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
    });

    const watermark = document.createElement('div');
    watermark.innerHTML = skin.synecdocheSvg;
    Object.assign(watermark.style, {
      width: '30px',
      height: '30px',
      borderRadius: '50%',
      background: t.surface,
      border: `1px solid ${t.border}`,
      display: 'grid',
      placeItems: 'center',
      color: t.accent,
      flexShrink: '0',
    });

    const label = document.createElement('div');
    label.textContent = skin.copy.maskHeadline;
    Object.assign(label.style, {
      fontSize: '12px',
      fontWeight: '700',
      color: t.text,
      lineHeight: '1.35',
    });

    const itemPreview = document.createElement('div');
    itemPreview.textContent = item.title;
    Object.assign(itemPreview.style, {
      fontSize: '11px',
      color: t.muted,
      background: t.surface,
      border: `1px solid ${t.border}`,
      borderRadius: '8px',
      padding: '4px 8px',
      maxWidth: '100%',
      display: '-webkit-box',
      WebkitLineClamp: '2',
      WebkitBoxOrient: 'vertical',
      overflow: 'hidden',
      lineHeight: '1.35',
    });

    const reason = document.createElement('button');
    reason.type = 'button';
    reason.textContent = `${decision.reason ?? '语义偏好匹配'} · 翻看藏品条`;
    Object.assign(reason.style, {
      border: 'none',
      background: 'transparent',
      padding: '0',
      color: t.muted,
      fontSize: '10px',
      textDecoration: 'underline dotted',
      cursor: 'pointer',
      maxWidth: '100%',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    });
    reason.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openDecisionInspector(reason, item, decision);
    });

    const actions = document.createElement('div');
    Object.assign(actions.style, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '6px',
      marginTop: '2px',
    });

    const peekBtn = document.createElement('button');
    peekBtn.type = 'button';
    peekBtn.textContent = '翻出来看';
    Object.assign(peekBtn.style, {
      padding: '4px 10px',
      borderRadius: '7px',
      border: `1px solid ${t.border}`,
      background: t.surface,
      color: t.text,
      fontSize: '11px',
      fontWeight: '600',
      cursor: 'pointer',
    });

    const spitBtn = document.createElement('button');
    spitBtn.type = 'button';
    spitBtn.textContent = '留在首页';
    spitBtn.title = '留在首页并记住偏好，以后不再帮我藏起同类视频';
    Object.assign(spitBtn.style, {
      padding: '4px 10px',
      borderRadius: '7px',
      border: `1px solid ${t.accent}`,
      background: t.accentSoft,
      color: t.accent,
      fontSize: '11px',
      fontWeight: '600',
      cursor: 'pointer',
    });

    let peeking = false;
    const applyPeekState = () => {
      if (peeking) {
        watermark.style.display = 'none';
        label.style.display = 'none';
        itemPreview.style.display = 'none';
        reason.style.display = 'none';
        Object.assign(mask.style, {
          background: 'transparent',
          backdropFilter: 'none',
          WebkitBackdropFilter: 'none',
          border: `1.5px dashed ${t.accent}`,
          justifyContent: 'flex-end',
          alignItems: 'flex-end',
          padding: '6px',
          pointerEvents: 'none',
        });
        actions.style.pointerEvents = 'auto';
        peekBtn.textContent = '放回小窝';
      } else {
        watermark.style.display = 'grid';
        label.style.display = '';
        itemPreview.style.display = '-webkit-box';
        reason.style.display = '';
        Object.assign(mask.style, {
          background: t.maskBg,
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          border: `1px solid ${t.border}`,
          justifyContent: 'center',
          alignItems: 'center',
          padding: '12px',
          pointerEvents: 'auto',
        });
        peekBtn.textContent = '翻出来看';
      }
    };

    peekBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      peeking = !peeking;
      applyPeekState();
    });

    spitBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.restoreCard(element);
      callbacks.onSpit(item, element, decision.matchedAnchorId, decision.matchedAnchorIds);
    });

    actions.append(peekBtn, spitBtn);
    mask.append(watermark, label, itemPreview, reason, actions);
    element.appendChild(mask);
  }

  restoreCard(element: HTMLElement): void {
    const existing = element.querySelector(`.${MASK_CLASS}`);
    if (existing) existing.remove();
  }

  applyDebugBadge(binding: CardBinding, decision: FilterDecision, enabled: boolean): void {
    const { element } = binding;
    const existing = element.querySelector<HTMLDivElement>(`.${DEBUG_BADGE_CLASS}`);
    if (!enabled) {
      existing?.remove();
      return;
    }

    const computed = window.getComputedStyle(element);
    if (computed.position === 'static') {
      element.style.position = 'relative';
    }

    const badge = existing ?? document.createElement('div');
    badge.className = DEBUG_BADGE_CLASS;
    const d = decision.debug;
    if (decision.layer === 'L1') {
      badge.textContent = decision.blocked ? '🔴 L1' : '🟢 L1';
    } else if (d) {
      const icon = decision.blocked ? '🔴' : '🟢';
      badge.textContent = `${icon} ${decision.score.toFixed(2)} (负${d.maxNeg.toFixed(2)})`;
    } else {
      badge.textContent = decision.blocked ? '🔴 收纳' : '⚪ 未评分';
    }
    Object.assign(badge.style, {
      position: 'absolute',
      top: '8px',
      left: '8px',
      zIndex: '21',
      padding: '2px 6px',
      borderRadius: '6px',
      background: 'rgba(15, 23, 42, 0.78)',
      color: '#f8fafc',
      fontSize: '10px',
      fontWeight: '700',
      pointerEvents: 'none',
    });
    if (!existing) {
      element.appendChild(badge);
    }
  }

  clearAllDebugBadges(): void {
    document.querySelectorAll(`.${DEBUG_BADGE_CLASS}`).forEach((el) => el.remove());
  }
}
