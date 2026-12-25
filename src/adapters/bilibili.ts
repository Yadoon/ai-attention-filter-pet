import type { FilterDecision, NormalizedItem } from '@/types/item';
import { openDecisionInspector } from '@/ui/decision-inspector';
import { getActivePetSkin } from '@/ui/pet-skins';
import type { AdapterCallbacks, CardBinding, SiteAdapter } from './base';

const CARD_SELECTORS = [
  '.bili-video-card',
  '.feed-card',
  '.video-page-card-small',
].join(',');

const BV_REGEX = /\/video\/(BV[0-9A-Za-z]+)/;
const FEED_BTN_CLASS = 'afp-feed-btn';
const MASK_CLASS = 'afp-card-mask';
const DEBUG_BADGE_CLASS = 'afp-debug-badge';
const LISTENING_CARD_CLASS = 'afp-card-listening';
const CARD_STYLE_ID = 'afp-card-visual-style';

const WAVEFORM_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect class="afp-w1" x="2.5" y="5" width="2" height="6" rx="1"/><rect class="afp-w2" x="7" y="2.5" width="2" height="11" rx="1"/><rect class="afp-w3" x="11.5" y="4.5" width="2" height="7" rx="1"/></svg>`;

const CHUBBY_PAW_SVG = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="10.2" r="2.4"/><circle cx="9.6" cy="6.4" r="2.5"/><circle cx="14.6" cy="6.4" r="2.5"/><circle cx="18.6" cy="10.2" r="2.4"/><path d="M12 11.5c-3.6 0-6.4 2.6-6.4 5.5 0 1.8 1.5 3.2 3.4 3.2 1.2 0 2-.6 3-.6s1.8.6 3 .6c1.9 0 3.4-1.4 3.4-3.2 0-2.9-2.8-5.5-6.4-5.5z"/></svg>`;

function ensureCardVisualStyles(): void {
  if (document.getElementById(CARD_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = CARD_STYLE_ID;
  style.textContent = `
    @keyframes afp-wave-1 { 0%, 100% { height: 5px; y: 6.5px; } 50% { height: 13px; y: 2.5px; } }
    @keyframes afp-wave-2 { 0%, 100% { height: 13px; y: 2.5px; } 50% { height: 5px; y: 6.5px; } }
    @keyframes afp-wave-3 { 0%, 100% { height: 7px; y: 5.5px; } 50% { height: 12px; y: 3px; } }
    @keyframes afp-card-breathe {
      0%, 100% { box-shadow: 0 0 0 1.5px var(--afp-skin-accent, #e06d88), 0 4px 14px rgba(0, 0, 0, 0.08); }
      50% { box-shadow: 0 0 0 2px var(--afp-skin-accent, #e06d88), 0 6px 20px rgba(0, 0, 0, 0.14); }
    }
    .${FEED_BTN_CLASS} {
      opacity: 0.34;
      transform: translateY(-1px);
      transition: opacity 160ms ease, transform 160ms ease;
    }
    .bili-video-card:hover .${FEED_BTN_CLASS},
    .feed-card:hover .${FEED_BTN_CLASS},
    .video-page-card-small:hover .${FEED_BTN_CLASS},
    .${LISTENING_CARD_CLASS} .${FEED_BTN_CLASS},
    .${FEED_BTN_CLASS}.afp-capturing {
      opacity: 1 !important;
      transform: translateY(0) !important;
    }
    .${LISTENING_CARD_CLASS} {
      border-radius: 10px;
      animation: afp-card-breathe 1.6s ease-in-out infinite;
    }
    .${LISTENING_CARD_CLASS} .afp-wave-btn,
    .${FEED_BTN_CLASS}.afp-capturing .afp-wave-btn {
      border-color: var(--afp-skin-accent, #e06d88) !important;
      color: var(--afp-skin-accent, #e06d88) !important;
      background: rgba(24, 21, 20, 0.84) !important;
    }
    .${LISTENING_CARD_CLASS} .afp-w1,
    .${FEED_BTN_CLASS}.afp-capturing .afp-w1,
    .afp-playback-bar.afp-capturing .afp-w1 { animation: afp-wave-1 0.85s ease-in-out infinite; }
    .${LISTENING_CARD_CLASS} .afp-w2,
    .${FEED_BTN_CLASS}.afp-capturing .afp-w2,
    .afp-playback-bar.afp-capturing .afp-w2 { animation: afp-wave-2 0.72s ease-in-out infinite; }
    .${LISTENING_CARD_CLASS} .afp-w3,
    .${FEED_BTN_CLASS}.afp-capturing .afp-w3,
    .afp-playback-bar.afp-capturing .afp-w3 { animation: afp-wave-3 0.95s ease-in-out infinite; }
    .afp-toolbar-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-right: 12px;
      vertical-align: middle;
    }
    .afp-toolbar-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 28px;
      padding: 0 10px;
      border-radius: 999px;
      border: 1px solid #e3e5e7;
      background: #f6f7f8;
      color: #61666d;
      font-size: 12px;
      font-weight: 500;
      line-height: 1;
      cursor: pointer;
      transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
    }
    .afp-toolbar-btn:hover {
      border-color: var(--afp-skin-accent, #e06d88);
      color: var(--afp-skin-accent, #e06d88);
      background: #ffffff;
    }
    .afp-toolbar-actions.afp-capturing .afp-wave-btn {
      border-color: var(--afp-skin-accent, #e06d88);
      color: var(--afp-skin-accent, #e06d88);
      background: #ffffff;
    }
    .afp-player-overlay {
      position: absolute;
      top: 16px;
      right: 16px;
      z-index: 65;
      display: none;
      align-items: center;
      gap: 6px;
      opacity: 0;
      pointer-events: none;
      transition: opacity 180ms ease;
    }
    :fullscreen .afp-player-overlay,
    :-webkit-full-screen .afp-player-overlay,
    .bpx-player-container[data-screen="full"] .afp-player-overlay,
    .bpx-player-container[data-screen="web"] .afp-player-overlay,
    .bpx-state-full .afp-player-overlay,
    .bpx-state-web .afp-player-overlay {
      display: inline-flex;
    }
    :fullscreen .bpx-player-container:not(.bpx-state-no-cursor) .afp-player-overlay,
    :-webkit-full-screen .bpx-player-container:not(.bpx-state-no-cursor) .afp-player-overlay,
    .bpx-player-container[data-screen="full"]:not(.bpx-state-no-cursor) .afp-player-overlay,
    .bpx-player-container[data-screen="web"]:not(.bpx-state-no-cursor) .afp-player-overlay,
    .afp-player-overlay:hover,
    .afp-player-overlay.afp-capturing {
      opacity: 0.92;
      pointer-events: auto;
    }
    .afp-player-overlay.afp-capturing .afp-wave-btn {
      border-color: var(--afp-skin-accent, #e06d88) !important;
      color: var(--afp-skin-accent, #e06d88) !important;
      background: rgba(24, 21, 20, 0.86) !important;
    }
  `;
  document.head.appendChild(style);
}

type MaskHitKind = 'semantic' | 'audio' | 'rule' | 'manual';

const MASK_HIT_LABELS: Record<MaskHitKind, string> = {
  semantic: '语义命中',
  audio: '听觉命中',
  rule: '规则命中',
  manual: '手动投喂',
};

function resolveMaskHitKind(decision: FilterDecision, isAutoBlocked: boolean): MaskHitKind {
  if (decision.layer === 'L3') return 'audio';
  if (decision.layer === 'L2') return 'semantic';
  if (decision.layer === 'L1' && isAutoBlocked) return 'rule';
  return 'manual';
}

/**
 * WeakMap guarantees card metadata is garbage-collected automatically when
 * Bilibili's SPA unmounts virtualized cards.
 */
const trackedCards = new WeakMap<HTMLElement, string>();

function parseCompactCount(raw: string | null | undefined): number | undefined {
  const text = raw?.trim();
  if (!text) return undefined;
  const num = parseFloat(text.replace(/,/g, ''));
  if (!Number.isFinite(num)) return undefined;
  if (text.includes('亿')) return Math.round(num * 100_000_000);
  if (text.includes('万')) return Math.round(num * 10_000);
  return Math.round(num);
}

function parseDurationSeconds(raw: string | null | undefined): number | undefined {
  const text = raw?.trim();
  if (!text || !text.includes(':')) return undefined;
  const parts = text.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}

function extractItemFromDom(el: HTMLElement, apiCache: Map<string, NormalizedItem>): NormalizedItem | null {
  const link = el.querySelector<HTMLAnchorElement>('a[href*="/video/BV"]');
  const match = link?.getAttribute('href')?.match(BV_REGEX);
  const bvid = match?.[1];
  if (!bvid) return null;

  // Prefer richer metadata captured passively from Bilibili's native feed API.
  const cached = apiCache.get(bvid);
  if (cached) return cached;

  const titleEl =
    el.querySelector<HTMLElement>('.bili-video-card__info--tit') ??
    el.querySelector<HTMLElement>('.title') ??
    el.querySelector<HTMLElement>('h3[title], a[title][href*="/video/BV"]');
  const authorEl =
    el.querySelector<HTMLElement>('.bili-video-card__info--author') ??
    el.querySelector<HTMLElement>('.upname');
  const authorLink = el.querySelector<HTMLAnchorElement>('a[href*="space.bilibili.com/"]');
  const authorIdMatch = authorLink?.getAttribute('href')?.match(/space\.bilibili\.com\/(\d+)/);
  const imgEl = el.querySelector<HTMLImageElement>('img');

  const durationEl =
    el.querySelector<HTMLElement>('.bili-video-card__stats__duration') ??
    el.querySelector<HTMLElement>('.duration');
  const statItems = el.querySelectorAll<HTMLElement>('.bili-video-card__stats--item');
  const views = parseCompactCount(statItems[0]?.textContent);
  const danmaku = parseCompactCount(statItems[1]?.textContent);
  const duration_sec = parseDurationSeconds(durationEl?.textContent);

  // Detect Bilibili's 🚀 rocket-promoted ("创作推广 / 起飞") video cards:
  // They replace the bottom-right MM:SS duration text with an SVG/icon or carry ad/cm links.
  const hasRocketIcon =
    (durationEl !== null &&
      duration_sec === undefined &&
      durationEl.querySelector('svg, img') !== null) ||
    el.querySelector(
      '[class*="rocket"], [class*="promote"], .bili-video-card__stats--ad, a[href*="cm.bilibili.com"], a[href*="ad_extra="]',
    ) !== null;

  const rawTitle =
    titleEl?.getAttribute('title')?.trim() ||
    titleEl?.textContent?.trim() ||
    imgEl?.getAttribute('alt')?.trim() ||
    '';
  // Guard against cover-stats text (e.g. "2048200:18" or "5.1万48104:02") leaking as title.
  const title = /^[\d.,万亿:\s]+$/.test(rawTitle) ? '' : rawTitle;
  if (!title) return null;

  return {
    platform: 'bilibili',
    item_id: bvid,
    media_type: 'video',
    author_id: authorIdMatch?.[1] ?? '',
    author_name: authorEl?.textContent?.trim() ?? '',
    title,
    tags: [],
    cover_url: imgEl?.src || undefined,
    duration_sec,
    metrics: views !== undefined || danmaku !== undefined ? { views, danmaku } : undefined,
    is_promoted: hasRocketIcon || undefined,
    fetched_at: Math.floor(Date.now() / 1000),
  };
}

export class BilibiliAdapter implements SiteAdapter {
  readonly platform = 'bilibili' as const;

  scanCards(apiCache: Map<string, NormalizedItem>, forceRescan = false): CardBinding[] {
    const nodes = document.querySelectorAll<HTMLElement>(CARD_SELECTORS);
    const bindings: CardBinding[] = [];

    for (const el of nodes) {
      // Never touch elements inside Bilibili's top navigation header.
      if (el.closest('#biliMainHeader, .bili-header, header')) continue;
      // Avoid double-masking nested cards (Bilibili homepage wraps .bili-video-card inside .feed-card).
      if (el.classList.contains('feed-card') && el.querySelector('.bili-video-card')) continue;

      const item = extractItemFromDom(el, apiCache);
      if (!item) continue;

      if (forceRescan) {
        // Skip cards that are already masked so we don't double-count them.
        if (el.querySelector(`.${MASK_CLASS}`)) continue;
      } else if (trackedCards.get(el) === item.item_id) {
        continue;
      }
      trackedCards.set(el, item.item_id);
      bindings.push({ element: el, item });
    }

    return bindings;
  }

  attachFeedButton(binding: CardBinding, callbacks: AdapterCallbacks): void {
    const { element, item } = binding;
    if (element.querySelector(`.${FEED_BTN_CLASS}`)) return;
    ensureCardVisualStyles();

    const computed = window.getComputedStyle(element);
    if (computed.position === 'static') {
      element.style.position = 'relative';
    }

    const bar = document.createElement('div');
    bar.className = FEED_BTN_CLASS;
    Object.assign(bar.style, {
      position: 'absolute',
      top: '6px',
      right: '6px',
      zIndex: '5',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
    });

    const pillStyle: Partial<CSSStyleDeclaration> = {
      height: '24px',
      padding: '0 9px',
      fontSize: '11px',
      fontWeight: '600',
      lineHeight: '22px',
      borderRadius: '999px',
      border: '1px solid rgba(255,255,255,0.26)',
      background: 'rgba(24, 21, 20, 0.68)',
      color: '#FAF6F0',
      cursor: 'pointer',
      backdropFilter: 'blur(6px)',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '4px',
      transition: 'border-color 140ms ease, color 140ms ease, background 140ms ease',
    };

    if (callbacks.onCaptureCardBgm) {
      let bgmBusy = false;
      const bgmBtn = document.createElement('button');
      bgmBtn.type = 'button';
      bgmBtn.className = 'afp-wave-btn';
      bgmBtn.innerHTML = WAVEFORM_SVG;
      bgmBtn.title = `智能采音：自动识别《${item.title.slice(0, 14)}》是人声还是配乐并收入对应库`;
      Object.assign(bgmBtn.style, pillStyle, {
        width: '24px',
        padding: '0',
      });
      bgmBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (bgmBusy || !callbacks.onCaptureCardBgm) return;
        bgmBusy = true;
        bgmBtn.disabled = true;
        const accent = getActivePetSkin().uiTokens.accent;
        element.style.setProperty('--afp-skin-accent', accent);
        bar.classList.add('afp-capturing');
        void callbacks
          .onCaptureCardBgm(item, element, () => {})
          .then((res) => {
            bar.classList.remove('afp-capturing');
            bgmBtn.textContent = res.ok ? '✓' : '×';
            bgmBtn.title = res.message;
            window.setTimeout(() => {
              bgmBusy = false;
              bgmBtn.disabled = false;
              bgmBtn.innerHTML = WAVEFORM_SVG;
              bgmBtn.title = `智能采音：自动识别《${item.title.slice(0, 14)}》是人声还是配乐并收入对应库`;
            }, 2200);
          })
          .catch(() => {
            bar.classList.remove('afp-capturing');
            bgmBusy = false;
            bgmBtn.disabled = false;
            bgmBtn.innerHTML = WAVEFORM_SVG;
          });
      });
      bar.appendChild(bgmBtn);
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.innerHTML = `${CHUBBY_PAW_SVG}<span>投喂</span>`;
    btn.title = '让宠物把这类藏进小窝';
    Object.assign(btn.style, pillStyle);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onFeed(item, element);
    });
    bar.appendChild(btn);

    element.appendChild(bar);
  }

  /**
   * Toggle pure-visual auto-listening indicator (animated waveform bars + skin-tinted
   * breathing ring) directly on the card without overlaying text badges over thumbnails.
   */
  setCardListening(element: HTMLElement, active: boolean): void {
    ensureCardVisualStyles();
    if (active) {
      const accent = getActivePetSkin().uiTokens.accent;
      element.style.setProperty('--afp-skin-accent', accent);
      element.classList.add(LISTENING_CARD_CLASS);
    } else {
      element.classList.remove(LISTENING_CARD_CLASS);
    }
  }

  /**
   * Mount playback-page quick actions in two places:
   * 1. Persistent buttons in the video toolbar row (next to Like/Coin/Fav).
   * 2. Translucent top-right overlay inside the player, revealed only in
   *    fullscreen / web-fullscreen when the user moves the pointer.
   */
  attachPlaybackControls(
    bvid: string,
    actions: {
      onCaptureAudio: () => Promise<{ ok: boolean; message: string }>;
      onFeedCurrent: () => Promise<boolean>;
    },
  ): void {
    ensureCardVisualStyles();
    const accent = getActivePetSkin().uiTokens.accent;

    const buildGroup = (variant: 'toolbar' | 'overlay'): HTMLDivElement => {
      const group = document.createElement('div');
      group.className =
        variant === 'toolbar'
          ? 'afp-playback-bar afp-toolbar-actions'
          : 'afp-playback-bar afp-player-overlay';
      group.dataset.afpBvid = bvid;
      group.style.setProperty('--afp-skin-accent', accent);

      const overlayPillStyle: Partial<CSSStyleDeclaration> = {
        height: '28px',
        padding: '0 10px',
        fontSize: '12px',
        lineHeight: '28px',
        borderRadius: '999px',
        border: '1px solid rgba(255,255,255,0.26)',
        background: 'rgba(24, 21, 20, 0.72)',
        color: '#FAF6F0',
        cursor: 'pointer',
        backdropFilter: 'blur(6px)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '4px',
        transition: 'border-color 140ms ease, color 140ms ease, background 140ms ease',
      };

      // 1. Waveform audio capture button
      let audioBusy = false;
      const waveBtn = document.createElement('button');
      waveBtn.type = 'button';
      waveBtn.className =
        variant === 'toolbar' ? 'afp-toolbar-btn afp-wave-btn' : 'afp-wave-btn';
      waveBtn.innerHTML =
        variant === 'toolbar' ? `${WAVEFORM_SVG}<span>听声</span>` : WAVEFORM_SVG;
      waveBtn.title = '智能采音：自动识别当前视频是人声还是配乐并收入对应库';
      if (variant === 'overlay') {
        Object.assign(waveBtn.style, overlayPillStyle, { width: '28px', padding: '0' });
      }
      waveBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (audioBusy) return;
        audioBusy = true;
        waveBtn.disabled = true;
        group.style.setProperty('--afp-skin-accent', getActivePetSkin().uiTokens.accent);
        group.classList.add('afp-capturing');
        void actions
          .onCaptureAudio()
          .then((res) => {
            group.classList.remove('afp-capturing');
            waveBtn.textContent = res.ok
              ? variant === 'toolbar'
                ? '✓ 已收录'
                : '✓'
              : variant === 'toolbar'
                ? '× 失败'
                : '×';
            waveBtn.title = res.message;
            window.setTimeout(() => {
              audioBusy = false;
              waveBtn.disabled = false;
              waveBtn.innerHTML =
                variant === 'toolbar' ? `${WAVEFORM_SVG}<span>听声</span>` : WAVEFORM_SVG;
              waveBtn.title = '智能采音：自动识别当前视频是人声还是配乐并收入对应库';
            }, 2200);
          })
          .catch(() => {
            group.classList.remove('afp-capturing');
            audioBusy = false;
            waveBtn.disabled = false;
            waveBtn.innerHTML =
              variant === 'toolbar' ? `${WAVEFORM_SVG}<span>听声</span>` : WAVEFORM_SVG;
          });
      });

      // 2. Paw feed button
      let feedBusy = false;
      const feedBtn = document.createElement('button');
      feedBtn.type = 'button';
      feedBtn.className = variant === 'toolbar' ? 'afp-toolbar-btn' : '';
      feedBtn.innerHTML = `${CHUBBY_PAW_SVG}<span>投喂</span>`;
      feedBtn.title = '投喂给宠物：以后减少推荐这类内容';
      if (variant === 'overlay') {
        Object.assign(feedBtn.style, overlayPillStyle);
      }
      feedBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (feedBusy) return;
        feedBusy = true;
        feedBtn.disabled = true;
        void actions
          .onFeedCurrent()
          .then((ok) => {
            feedBtn.textContent = ok ? '✓ 已投喂' : '× 失败';
            window.setTimeout(() => {
              feedBusy = false;
              feedBtn.disabled = false;
              feedBtn.innerHTML = `${CHUBBY_PAW_SVG}<span>投喂</span>`;
            }, 2200);
          })
          .catch(() => {
            feedBusy = false;
            feedBtn.disabled = false;
            feedBtn.innerHTML = `${CHUBBY_PAW_SVG}<span>投喂</span>`;
          });
      });

      group.append(waveBtn, feedBtn);
      return group;
    };

    // Mount 1: Video toolbar below the player
    const toolbarRight = document.querySelector<HTMLElement>(
      '.video-toolbar-right, #arc_toolbar_report .video-toolbar-right',
    );
    if (toolbarRight) {
      const existingToolbar = toolbarRight.querySelector<HTMLElement>('.afp-toolbar-actions');
      if (existingToolbar && existingToolbar.dataset.afpBvid !== bvid) {
        existingToolbar.remove();
      }
      if (!toolbarRight.querySelector('.afp-toolbar-actions')) {
        toolbarRight.prepend(buildGroup('toolbar'));
      }
    }

    // Mount 2: Fullscreen / web-fullscreen player top-right overlay
    const playerArea = document.querySelector<HTMLElement>(
      '.bpx-player-video-area, .bpx-player-container',
    );
    if (playerArea) {
      if (window.getComputedStyle(playerArea).position === 'static') {
        playerArea.style.position = 'relative';
      }
      const existingOverlay = playerArea.querySelector<HTMLElement>('.afp-player-overlay');
      if (existingOverlay && existingOverlay.dataset.afpBvid !== bvid) {
        existingOverlay.remove();
      }
      if (!playerArea.querySelector('.afp-player-overlay')) {
        playerArea.appendChild(buildGroup('overlay'));
      }
    }
  }

  removePlaybackControls(): void {
    document
      .querySelectorAll('.afp-toolbar-actions, .afp-player-overlay')
      .forEach((el) => el.remove());
  }

  private getCollapseTarget(element: HTMLElement): HTMLElement {
    let node: HTMLElement = element;
    for (let depth = 0; depth < 5; depth++) {
      const parent = node.parentElement;
      if (!parent || parent === document.body) break;
      if (parent.closest('#biliMainHeader, .bili-header, header')) break;

      const parentDisplay = window.getComputedStyle(parent).display;
      if (parentDisplay === 'grid' || parentDisplay === 'inline-grid') {
        return node;
      }

      // Never walk up into a container that holds multiple cards or the homepage carousel.
      if (
        parent.classList.contains('recommended-swipe') ||
        parent.querySelectorAll('.bili-video-card, .video-page-card-small, .feed-card').length > 1
      ) {
        return node;
      }

      node = parent;
    }
    return node;
  }

  private collapseCard(element: HTMLElement, kind: 'blocked' | 'ad' = 'blocked'): void {
    const target = this.getCollapseTarget(element);
    target.dataset.afpCollapsed = kind;
    target.style.display = 'none';
  }

  setRemoveBlockedMode(enabled: boolean): void {
    if (enabled) {
      document.querySelectorAll<HTMLElement>(`.${MASK_CLASS}`).forEach((mask) => {
        const card = mask.parentElement;
        const kind = mask.dataset.afpAdMask === '1' ? 'ad' : 'blocked';
        mask.remove();
        if (card) {
          this.collapseCard(card, kind);
        }
      });
    } else {
      document.querySelectorAll<HTMLElement>('[data-afp-collapsed]').forEach((el) => {
        delete el.dataset.afpCollapsed;
        el.style.display = '';
      });
    }
  }

  applyMask(
    binding: CardBinding,
    decision: FilterDecision,
    callbacks: AdapterCallbacks,
    removeBlocked = false,
  ): void {
    const { element, item } = binding;
    this.restoreCard(element);

    if (removeBlocked) {
      this.collapseCard(element, 'blocked');
      return;
    }

    const computed = window.getComputedStyle(element);
    if (computed.position === 'static') {
      element.style.position = 'relative';
    }

    const isAutoBlocked =
      decision.layer === 'L2' ||
      decision.layer === 'L3' ||
      decision.reason !== '你手动投喂给了宠物';
    const hitKind = resolveMaskHitKind(decision, isAutoBlocked);
    const isCompact = element.offsetHeight > 0 && element.offsetHeight < 130;
    const skin = getActivePetSkin();
    const t = skin.uiTokens;

    // Preserve card outer box dimensions so Bilibili's grid layout never jumps.
    const mask = document.createElement('div');
    mask.className = MASK_CLASS;
    const maskBorder = isAutoBlocked ? `1.5px solid ${t.border}` : `1px solid ${t.border}`;
    Object.assign(mask.style, {
      position: 'absolute',
      inset: '0',
      zIndex: '8',
      boxSizing: 'border-box',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: isCompact ? '3px' : '6px',
      padding: isCompact ? '6px 8px' : '12px',
      textAlign: 'center',
      borderRadius: '10px',
      background: t.maskBg,
      border: maskBorder,
      backdropFilter: 'blur(8px)',
      color: t.text,
      fontSize: isCompact ? '11px' : '12px',
    });

    const watermark = document.createElement('div');
    watermark.innerHTML = skin.synecdocheSvg;
    Object.assign(watermark.style, {
      width: '26px',
      height: '26px',
      borderRadius: '999px',
      background: t.accentSoft,
      color: t.accent,
      display: isCompact ? 'none' : 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: '0',
    });

    const label = document.createElement('div');
    label.textContent = isAutoBlocked ? skin.copy.maskHeadline : '已手动投喂给宠物';
    label.style.fontWeight = '700';
    label.style.color = t.text;
    if (isCompact) {
      label.style.display = 'none';
    }

    // Show the blocked item's own title so the user can verify without peeking or polluting whitelist.
    const itemPreview = document.createElement('div');
    const authorSuffix = !isCompact && item.author_name ? ` · ${item.author_name}` : '';
    itemPreview.textContent = isCompact
      ? `${item.title}`
      : `原视频：${item.title}${authorSuffix}`;
    Object.assign(itemPreview.style, {
      color: t.muted,
      fontSize: '11px',
      fontWeight: isCompact ? '600' : '400',
      lineHeight: '1.35',
      maxWidth: '100%',
      display: '-webkit-box',
      webkitLineClamp: isCompact ? '1' : '2',
      webkitBoxOrient: 'vertical',
      overflow: 'hidden',
      background: isCompact ? 'transparent' : t.surface,
      border: isCompact ? 'none' : `1px solid ${t.border}`,
      padding: isCompact ? '0' : '4px 8px',
      borderRadius: '7px',
    });

    const reasonTag = document.createElement('button');
    reasonTag.type = 'button';
    reasonTag.dataset.afpHitKind = hitKind;
    reasonTag.textContent = MASK_HIT_LABELS[hitKind];
    reasonTag.title = `点击查看${skin.copy.receiptTitle}`;
    Object.assign(reasonTag.style, {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: isCompact ? '1px 7px' : '2px 9px',
      borderRadius: '999px',
      fontSize: isCompact ? '10px' : '11px',
      fontWeight: '600',
      lineHeight: '1.4',
      letterSpacing: '0.02em',
      background: hitKind === 'manual' ? t.surface : t.accentSoft,
      color: hitKind === 'manual' ? t.muted : t.accent,
      border: `1px solid ${t.border}`,
      cursor: 'pointer',
      transition: 'opacity 120ms ease, border-color 120ms ease',
    });
    reasonTag.addEventListener('mouseenter', () => {
      reasonTag.style.opacity = '0.84';
      reasonTag.style.borderColor = t.accent;
    });
    reasonTag.addEventListener('mouseleave', () => {
      reasonTag.style.opacity = '1';
      reasonTag.style.borderColor = t.border;
    });
    reasonTag.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openDecisionInspector(reasonTag, item, decision);
    });

    const actions = document.createElement('div');
    Object.assign(actions.style, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '6px',
      marginTop: isCompact ? '1px' : '2px',
    });

    const peekBtn = document.createElement('button');
    peekBtn.type = 'button';
    peekBtn.textContent = '翻出来看';
    Object.assign(peekBtn.style, {
      padding: isCompact ? '2px 7px' : '4px 10px',
      borderRadius: '7px',
      border: `1px solid ${t.border}`,
      background: t.surface,
      color: t.text,
      fontSize: isCompact ? '10px' : '11px',
      fontWeight: '600',
      cursor: 'pointer',
    });

    const spitBtn = document.createElement('button');
    spitBtn.type = 'button';
    spitBtn.textContent = '留在首页';
    spitBtn.title = '留在首页并记住偏好，以后不再帮我藏起同类内容';
    Object.assign(spitBtn.style, {
      padding: isCompact ? '2px 7px' : '4px 10px',
      borderRadius: '7px',
      border: `1px solid ${t.accent}`,
      background: t.accentSoft,
      color: t.accent,
      fontSize: isCompact ? '10px' : '11px',
      fontWeight: '600',
      cursor: 'pointer',
    });

    let peeking = false;
    const applyPeekState = () => {
      if (peeking) {
        watermark.style.display = 'none';
        label.style.display = 'none';
        itemPreview.style.display = 'none';
        reasonTag.style.display = 'none';
        Object.assign(mask.style, {
          background: 'transparent',
          backdropFilter: 'none',
          border: `1.5px dashed ${t.accent}`,
          justifyContent: 'flex-end',
          alignItems: 'flex-end',
          padding: '6px',
          pointerEvents: 'none',
        });
        actions.style.pointerEvents = 'auto';
        peekBtn.textContent = '放回小窝';
      } else {
        watermark.style.display = isCompact ? 'none' : 'flex';
        label.style.display = isCompact ? 'none' : '';
        itemPreview.style.display = '-webkit-box';
        reasonTag.style.display = 'inline-flex';
        Object.assign(mask.style, {
          background: t.maskBg,
          backdropFilter: 'blur(8px)',
          border: maskBorder,
          justifyContent: 'center',
          alignItems: 'center',
          padding: isCompact ? '6px 8px' : '12px',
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
    mask.append(watermark, label, itemPreview, reasonTag, actions);
    element.appendChild(mask);
  }

  restoreCard(element: HTMLElement): void {
    const existing = element.querySelector(`.${MASK_CLASS}`);
    if (existing) existing.remove();
    const target = this.getCollapseTarget(element);
    if (target.dataset.afpCollapsed) {
      delete target.dataset.afpCollapsed;
      target.style.display = '';
    }
  }

  /**
   * Render a lightweight top-left scoring badge on every evaluated card when debugMode is enabled
   * so users can see exact negative/positive similarity scores and why a card passed or got blocked.
   */
  applyDebugBadge(binding: CardBinding, decision: FilterDecision, enabled: boolean): void {
    const { element } = binding;
    const existing = element.querySelector(`.${DEBUG_BADGE_CLASS}`);
    if (!enabled) {
      if (existing) existing.remove();
      return;
    }

    const computed = window.getComputedStyle(element);
    if (computed.position === 'static') {
      element.style.position = 'relative';
    }

    const badge = (existing as HTMLDivElement | null) ?? document.createElement('div');
    badge.className = DEBUG_BADGE_CLASS;

    const d = decision.debug;
    if (decision.layer === 'L1') {
      badge.textContent = decision.blocked ? `🔴 L1拦截` : `🟢 L1放行`;
      badge.title = decision.reason ?? 'L1 规则命中';
    } else if (d) {
      const icon = decision.blocked ? '🔴' : '🟢';
      const posPart = d.effectivePos > 0 ? ` 白${d.maxPos.toFixed(2)}` : '';
      const sigDelta = d.signalDelta ?? 0;
      const sigPart =
        sigDelta !== 0 ? ` ${sigDelta > 0 ? '+' : ''}${sigDelta.toFixed(2)}` : '';
      badge.textContent = `${icon} ${decision.score.toFixed(2)} (负${d.maxNeg.toFixed(2)}${posPart}${sigPart})`;
      const negLine = d.matchedNegTitle
        ? `最像负样本：${d.matchedNegTitle} (${d.maxNeg.toFixed(3)})`
        : `负样本最高分：${d.maxNeg.toFixed(3)}`;
      const posLine = d.matchedPosTitle
        ? `最像白库：${d.matchedPosTitle} (${d.maxPos.toFixed(3)}${d.effectivePos > 0 ? ' · 已生效' : ' · 未达门槛'})`
        : `白库最高分：${d.maxPos.toFixed(3)}`;
      const sigLine =
        d.signalNotes && d.signalNotes.length > 0
          ? `\n外显修正：${d.signalNotes.join(' · ')}`
          : '';
      badge.title = `${negLine}\n${posLine}${sigLine}\n最终分 ${decision.score.toFixed(3)} vs 阈值 ${d.threshold.toFixed(2)}`;
    } else {
      badge.textContent = decision.blocked ? '🔴 拦截' : '⚪ 未评分';
      badge.title = decision.reason ?? '无负样本或降级放行';
    }

    Object.assign(badge.style, {
      position: 'absolute',
      top: '6px',
      left: '6px',
      zIndex: '9',
      padding: '2px 6px',
      borderRadius: '6px',
      background: decision.blocked ? 'rgba(127, 29, 29, 0.88)' : 'rgba(15, 23, 42, 0.82)',
      border: decision.blocked
        ? '1px solid rgba(248, 113, 113, 0.65)'
        : '1px solid rgba(148, 163, 184, 0.4)',
      color: '#f8fafc',
      fontSize: '10px',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      lineHeight: '1.3',
      pointerEvents: 'auto',
      cursor: 'pointer',
      backdropFilter: 'blur(4px)',
    });

    badge.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openDecisionInspector(badge, binding.item, decision);
    };

    if (!existing) {
      element.appendChild(badge);
    }
  }

  clearAllDebugBadges(): void {
    document.querySelectorAll(`.${DEBUG_BADGE_CLASS}`).forEach((el) => el.remove());
  }

  /**
   * Detect and hide sidebar ad containers (e.g. on /video/ pages) and standalone floor promo cards.
   * Homepage feed items (`ad`, `live`, `ogv`, `manga`, etc.) are filtered cleanly at the API layer
   * in `bilibili-feed-proxy.content.ts` so homepage grid layout and skeleton loading stay intact.
   */
  eatAdCards(hideAds: boolean, hideFloorCards = true, removeBlocked = false): number {
    if (!hideAds) {
      document.querySelectorAll<HTMLElement>('[data-afp-hidden-kind="ad"]').forEach((el) => {
        el.style.display = '';
        delete el.dataset.afpHiddenKind;
      });
    }
    if (!hideFloorCards) {
      document.querySelectorAll<HTMLElement>('[data-afp-hidden-kind="floor"]').forEach((el) => {
        el.style.display = '';
        delete el.dataset.afpHiddenKind;
      });
    }
    if (!hideAds && !hideFloorCards) return 0;

    let hiddenNow = 0;

    // On /video/ pages, hide explicit sidebar ad cards safely.
    if (hideAds) {
      const sidebarAds = document.querySelectorAll<HTMLElement>(
        '.video-card-ad-small, .ad-report, .slide-ad-exp, .ad-floor-exp',
      );
      for (const el of sidebarAds) {
        if (el.closest('#biliMainHeader, .bili-header, header')) continue;
        if (el.dataset.afpHiddenKind) continue;
        el.dataset.afpHiddenKind = 'ad';
        el.style.display = 'none';
        hiddenNow += 1;
      }

      // Catch homepage feed ad cards injected via SSR or /x/web-show/res/locs
      // (no /video/BV link, carrying "广告" badge, "人感兴趣", or cm.bilibili.com).
      // Mask in-place so Bilibili's CSS grid & skeleton loader never break.
      const feedCards = document.querySelectorAll<HTMLElement>('.bili-video-card');
      for (const card of feedCards) {
        if (card.closest('#biliMainHeader, .bili-header, header')) continue;
        if (card.dataset.afpAdDismissed === '1') continue;
        if (card.querySelector(`.${MASK_CLASS}`)) continue;
        if (this.getCollapseTarget(card).dataset.afpCollapsed) continue;
        if (card.querySelector('a[href*="/video/BV"]')) continue;

        const hasAdMarker =
          card.querySelector(
            'a[href*="cm.bilibili.com"], a[href*="ad_extra="], .bili-video-card__info--ad, .ad-tag, .bili-video-card__stats--ad',
          ) !== null;

        let hasAdText = false;
        if (!hasAdMarker) {
          const text = card.textContent ?? '';
          if (text.includes('人感兴趣')) {
            hasAdText = true;
          } else {
            const leaves = card.querySelectorAll<HTMLElement>('span, div, em, i, a');
            for (const node of leaves) {
              if (node.children.length > 0) continue;
              const t = node.textContent?.trim();
              if (t === '广告' || t === '创作推广') {
                hasAdText = true;
                break;
              }
            }
          }
        }

        if (!hasAdMarker && !hasAdText) continue;

        if (removeBlocked) {
          this.collapseCard(card, 'ad');
          hiddenNow += 1;
          continue;
        }

        const computed = window.getComputedStyle(card);
        if (computed.position === 'static') {
          card.style.position = 'relative';
        }
        const adTitle =
          card.querySelector<HTMLElement>('.bili-video-card__info--tit')?.textContent?.trim() ??
          '推广内容卡片';
        const skin = getActivePetSkin();
        const t = skin.uiTokens;
        const mask = document.createElement('div');
        mask.className = MASK_CLASS;
        mask.dataset.afpAdMask = '1';
        Object.assign(mask.style, {
          position: 'absolute',
          inset: '0',
          zIndex: '8',
          boxSizing: 'border-box',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '6px',
          padding: '12px',
          textAlign: 'center',
          borderRadius: '10px',
          background: t.maskBg,
          border: `1px solid ${t.border}`,
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          color: t.text,
          fontSize: '12px',
          fontWeight: '600',
        });
        const badge = document.createElement('div');
        badge.innerHTML = skin.synecdocheSvg;
        Object.assign(badge.style, {
          width: '28px',
          height: '28px',
          borderRadius: '50%',
          background: t.surface,
          border: `1px solid ${t.border}`,
          display: 'grid',
          placeItems: 'center',
          color: t.accent,
        });
        const badgeSvg = badge.querySelector('svg');
        if (badgeSvg) {
          badgeSvg.setAttribute('width', '15');
          badgeSvg.setAttribute('height', '15');
        }
        const heading = document.createElement('div');
        heading.textContent = skin.copy.adHeadline;
        const sub = document.createElement('div');
        sub.textContent = adTitle.slice(0, 28);
        Object.assign(sub.style, {
          color: t.muted,
          fontSize: '11px',
          fontWeight: '400',
        });
        const unfoldBtn = document.createElement('button');
        unfoldBtn.type = 'button';
        unfoldBtn.textContent = '翻出来看';
        Object.assign(unfoldBtn.style, {
          marginTop: '2px',
          padding: '3px 10px',
          borderRadius: '7px',
          border: `1px solid ${t.border}`,
          background: t.surface,
          color: t.text,
          fontSize: '11px',
          fontWeight: '600',
          cursor: 'pointer',
        });
        unfoldBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          card.dataset.afpAdDismissed = '1';
          mask.remove();
        });
        mask.append(badge, heading, sub, unfoldBtn);
        card.appendChild(mask);
        hiddenNow += 1;
      }
    } else {
      document.querySelectorAll<HTMLElement>('[data-afp-ad-mask="1"]').forEach((m) => m.remove());
      document.querySelectorAll<HTMLElement>('[data-afp-collapsed="ad"]').forEach((el) => {
        delete el.dataset.afpCollapsed;
        el.style.display = '';
      });
    }

    // Hide standalone non-video floor cards (.floor-single-card) and video-page non-video cards
    // (Cheese/Classroom, Game download, Live, Operator cards in rec-list; never touches .video-page-card-small).
    // Uses display:none (not DOM .remove()) so Vue 3 reconciliation never breaks on SPA navigation.
    if (hideFloorCards) {
      const floorCards = document.querySelectorAll<HTMLElement>(
        '.floor-single-card, .video-page-special-card-small, .video-page-game-card-small, .video-page-operator-card-small, .video-page-live-card-small',
      );
      for (const el of floorCards) {
        if (el.closest('#biliMainHeader, .bili-header, header')) continue;
        if (el.dataset.afpHiddenKind) continue;
        el.dataset.afpHiddenKind = 'floor';
        el.style.display = 'none';
        hiddenNow += 1;
      }
    }

    return hiddenNow;
  }

  /**
   * Best-effort trigger for Bilibili's native "不感兴趣" button on homepage feed cards
   * so Bilibili's own recommendation algorithm also learns to stop pushing similar videos.
   */
  async triggerNativeNotInterested(element: HTMLElement): Promise<boolean> {
    try {
      const triggerSelectors = [
        '.bili-video-card__info--no-interest',
        '[class*="no-interest"]',
        '[title*="不感兴趣"]',
        '[aria-label*="不感兴趣"]',
        '.bili-video-card__info--menu',
      ];
      let trigger: HTMLElement | null = null;
      for (const sel of triggerSelectors) {
        const candidate = element.querySelector<HTMLElement>(sel);
        if (
          candidate &&
          !candidate.classList.contains(FEED_BTN_CLASS) &&
          !candidate.closest(`.${MASK_CLASS}`)
        ) {
          trigger = candidate;
          break;
        }
      }
      if (!trigger) return false;

      const directHit =
        trigger.className.includes('no-interest') ||
        (trigger.title ?? '').includes('不感兴趣') ||
        (trigger.getAttribute('aria-label') ?? '').includes('不感兴趣');

      trigger.click();

      // Wait briefly for Bilibili's dislike popover menu to render, then pick "不感兴趣".
      await new Promise((resolve) => window.setTimeout(resolve, 90));

      const menuCandidates = document.querySelectorAll<HTMLElement>(
        '.bili-video-card__info--no-interest--panel *, .bili-popover *, [class*="dislike"] *, [class*="no-interest"] *',
      );
      for (const node of menuCandidates) {
        if (node.children.length > 0) continue;
        const txt = node.textContent?.trim() ?? '';
        if (txt.includes('不感兴趣') && !txt.includes('UP主') && !txt.includes('up主')) {
          node.click();
          return true;
        }
      }

      return directHit;
    } catch {
      return false;
    }
  }
}
