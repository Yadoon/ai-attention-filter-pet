import type { FilterDecision, NormalizedItem } from '@/types/item';
import { openDecisionInspector } from '@/ui/decision-inspector';
import { getActivePetSkin } from '@/ui/pet-skins';
import type { AdapterCallbacks, CardBinding, SiteAdapter } from './base';

const FEED_BTN_CLASS = 'afp-xhs-feed-btn';
const MASK_CLASS = 'afp-xhs-mask';
const DEBUG_BADGE_CLASS = 'afp-xhs-debug-badge';
const LISTENING_CARD_CLASS = 'afp-xhs-card-listening';
const CARD_STYLE_ID = 'afp-xhs-card-visual-style';

const WAVEFORM_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect class="afp-w1" x="2.5" y="5" width="2" height="6" rx="1"/><rect class="afp-w2" x="7" y="2.5" width="2" height="11" rx="1"/><rect class="afp-w3" x="11.5" y="4.5" width="2" height="7" rx="1"/></svg>`;
const CHUBBY_PAW_SVG = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="10.2" r="2.4"/><circle cx="9.6" cy="6.4" r="2.5"/><circle cx="14.6" cy="6.4" r="2.5"/><circle cx="18.6" cy="10.2" r="2.4"/><path d="M12 11.5c-3.6 0-6.4 2.6-6.4 5.5 0 1.8 1.5 3.2 3.4 3.2 1.2 0 2-.6 3-.6s1.8.6 3 .6c1.9 0 3.4-1.4 3.4-3.2 0-2.9-2.8-5.5-6.4-5.5z"/></svg>`;

function ensureXhsCardStyles(): void {
  if (document.getElementById(CARD_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = CARD_STYLE_ID;
  style.textContent = `
    @keyframes afp-wave-1 { 0%, 100% { height: 5px; y: 6.5px; } 50% { height: 13px; y: 2.5px; } }
    @keyframes afp-wave-2 { 0%, 100% { height: 13px; y: 2.5px; } 50% { height: 5px; y: 6.5px; } }
    @keyframes afp-wave-3 { 0%, 100% { height: 7px; y: 5.5px; } 50% { height: 12px; y: 3px; } }
    @keyframes afp-card-breathe {
      0%, 100% { box-shadow: 0 0 0 1.5px var(--afp-skin-accent, #e06d88), 0 4px 14px rgba(0, 0, 0, 0.08); }
      50% { box-shadow: 0 0 0 2.5px var(--afp-skin-accent, #e06d88), 0 6px 20px rgba(0, 0, 0, 0.14); }
    }
    .${LISTENING_CARD_CLASS} {
      border-radius: 12px;
      animation: afp-card-breathe 1.6s ease-in-out infinite;
    }
    .${LISTENING_CARD_CLASS} .${FEED_BTN_CLASS},
    .${FEED_BTN_CLASS}.afp-capturing { opacity: 1 !important; }
    .${LISTENING_CARD_CLASS} .afp-wave-btn,
    .${FEED_BTN_CLASS}.afp-capturing .afp-wave-btn {
      border-color: var(--afp-skin-accent, #e06d88) !important;
      color: var(--afp-skin-accent, #e06d88) !important;
      background: rgba(24, 21, 20, 0.86) !important;
    }
    .${LISTENING_CARD_CLASS} .afp-w1,
    .${FEED_BTN_CLASS}.afp-capturing .afp-w1 { animation: afp-wave-1 0.85s ease-in-out infinite; }
    .${LISTENING_CARD_CLASS} .afp-w2,
    .${FEED_BTN_CLASS}.afp-capturing .afp-w2 { animation: afp-wave-2 0.72s ease-in-out infinite; }
    .${LISTENING_CARD_CLASS} .afp-w3,
    .${FEED_BTN_CLASS}.afp-capturing .afp-w3 { animation: afp-wave-3 0.95s ease-in-out infinite; }
  `;
  document.head.appendChild(style);
}

const XHS_CHANNEL_ZONE_MAP: Record<string, string> = {
  美食: '美食',
  游戏: '游戏',
  影视: '影视',
  穿搭: '时尚',
  彩妆: '时尚',
  护肤: '时尚',
  科技: '科技',
  数码: '科技',
  职场: '知识',
  学习: '知识',
  家居: '生活',
  旅行: '生活',
  情感: '生活',
  萌宠: '生活',
  健身: '体育',
  运动: '体育',
  音乐: '音乐',
};

function parseChineseCount(raw?: string | null): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned || cleaned === '赞') return 0;
  const m = cleaned.match(/^([\d.]+)\s*([万亿kKwW+]?)/);
  if (!m) return undefined;
  const num = Number.parseFloat(m[1]);
  if (!Number.isFinite(num)) return undefined;
  const unit = m[2].toLowerCase();
  if (unit === '万' || unit === 'w') return Math.round(num * 10_000);
  if (unit === '亿') return Math.round(num * 100_000_000);
  if (unit === 'k') return Math.round(num * 1_000);
  return Math.round(num);
}

function getActiveChannelZone(): string | undefined {
  const active = document.querySelector<HTMLElement>(
    '.channel-container .channel.active, #channel-container .channel.active, .feeds-tab-container .channel.active',
  );
  const label = active?.textContent?.trim();
  if (!label || label === '推荐') return undefined;
  return XHS_CHANNEL_ZONE_MAP[label] ?? undefined;
}

function extractNoteId(card: HTMLElement): string | null {
  const links = card.querySelectorAll<HTMLAnchorElement>('a[href]');
  for (const a of links) {
    const href = a.getAttribute('href') ?? '';
    const m = href.match(/\/(?:explore|discovery\/item|search_result)\/([0-9a-fA-F]{16,32})/);
    if (m?.[1]) return m[1];
  }
  const coverLink = card.querySelector<HTMLElement>('[data-note-id], [data-id]');
  const attrId = coverLink?.getAttribute('data-note-id') ?? coverLink?.getAttribute('data-id');
  if (attrId && attrId.length >= 8) return attrId;
  return null;
}

function extractTitle(card: HTMLElement): string {
  const selectors = [
    '.footer a.title span',
    'a.title span',
    '.footer .title',
    'a.title',
    '.title',
  ];
  for (const sel of selectors) {
    const el = card.querySelector<HTMLElement>(sel);
    const text = el?.textContent?.trim();
    if (text && text.length >= 2 && !/^[a-z0-9_-]{1,14}$/i.test(text)) return text;
  }
  for (const img of card.querySelectorAll<HTMLImageElement>('img[alt]')) {
    const rect = img.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 80) continue;
    const imgAlt = img.getAttribute('alt')?.trim();
    if (imgAlt && imgAlt.length >= 2 && !/^[a-z0-9_-]{1,14}$/i.test(imgAlt)) return imgAlt;
  }
  return '';
}

function extractAuthor(card: HTMLElement): { authorId: string; authorName: string } {
  const authorLink = card.querySelector<HTMLAnchorElement>('a[href*="/user/profile/"]');
  let authorId = '';
  if (authorLink) {
    const m = (authorLink.getAttribute('href') ?? '').match(/\/user\/profile\/([0-9a-fA-F]+)/);
    if (m?.[1]) authorId = m[1];
  }
  const nameEl = card.querySelector<HTMLElement>(
    '.author-wrapper .name, .author .name, a.author .name, .author-wrapper span.name',
  );
  const authorName = nameEl?.textContent?.trim() ?? authorLink?.textContent?.trim() ?? '';
  return { authorId, authorName };
}

function hashFallbackId(title: string, author: string): string {
  let h = 2166136261;
  const str = `${title}|${author}`;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `xhs_${(h >>> 0).toString(16)}`;
}

export class XiaohongshuAdapter implements SiteAdapter {
  readonly platform = 'xiaohongshu' as const;

  scanCards(apiCache: Map<string, NormalizedItem>): CardBinding[] {
    const cards = document.querySelectorAll<HTMLElement>('section.note-item');
    const activeZone = getActiveChannelZone();
    const results: CardBinding[] = [];

    for (const card of cards) {
      if (card.closest('header, .header-container, .side-bar, .note-detail-mask')) continue;

      const title = extractTitle(card);
      if (!title) continue;

      const { authorId, authorName } = extractAuthor(card);
      const itemId = extractNoteId(card) ?? hashFallbackId(title, authorName);

      // Handle Xiaohongshu virtualized masonry node recycling cleanly.
      if (card.dataset.afpNoteId && card.dataset.afpNoteId !== itemId) {
        this.restoreCard(card);
        card.querySelector(`.${DEBUG_BADGE_CLASS}`)?.remove();
        card.querySelector(`.${FEED_BTN_CLASS}`)?.remove();
      }
      card.dataset.afpNoteId = itemId;

      const cached = apiCache.get(itemId);
      const likeRaw = card.querySelector<HTMLElement>(
        '.like-wrapper .count, .engage-bar .count',
      )?.textContent;
      const likeCount = parseChineseCount(likeRaw);
      const isVideo =
        card.querySelector('.play-icon, [class*="play-icon"], svg.play-icon') !== null;

      const item: NormalizedItem = cached ?? {
        item_id: itemId,
        platform: 'xiaohongshu',
        media_type: isVideo ? 'short_video' : 'image_text',
        title,
        author_id: authorId,
        author_name: authorName,
        tags: [],
        zone: activeZone,
        metrics: likeCount !== undefined ? { likes: likeCount } : undefined,
        fetched_at: Date.now(),
      };

      results.push({ element: card, item });
    }

    return results;
  }

  attachFeedButton(binding: CardBinding, callbacks: AdapterCallbacks): void {
    const { element, item } = binding;
    if (element.querySelector(`.${FEED_BTN_CLASS}`)) return;
    ensureXhsCardStyles();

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
      zIndex: '12',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      opacity: '0',
      transition: 'opacity 140ms ease',
      pointerEvents: 'auto',
    });

    const pillStyle: Partial<CSSStyleDeclaration> = {
      height: '24px',
      padding: '0 9px',
      borderRadius: '999px',
      border: '1px solid rgba(255, 255, 255, 0.28)',
      background: 'rgba(24, 21, 20, 0.72)',
      color: '#FAF6F0',
      fontSize: '11px',
      fontWeight: '600',
      cursor: 'pointer',
      backdropFilter: 'blur(6px)',
      lineHeight: '22px',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '4px',
      transition: 'border-color 140ms ease, color 140ms ease, background 140ms ease',
    };

    let bgmBusy = false;

    if (callbacks.onCaptureCardBgm && item.media_type === 'video') {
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
        element.style.setProperty('--afp-skin-accent', getActivePetSkin().uiTokens.accent);
        bar.classList.add('afp-capturing');
        bar.style.opacity = '1';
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
    btn.title = '让宠物把这类笔记藏进小窝';
    Object.assign(btn.style, pillStyle);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onFeed(item, element);
    });
    bar.appendChild(btn);

    const showBtn = () => {
      bar.style.opacity = '1';
    };
    const hideBtn = () => {
      if (!bgmBusy) bar.style.opacity = '0';
    };
    element.addEventListener('mouseenter', showBtn);
    element.addEventListener('mouseleave', hideBtn);

    element.appendChild(bar);
  }

  setCardListening(element: HTMLElement, active: boolean): void {
    ensureXhsCardStyles();
    if (active) {
      element.style.setProperty('--afp-skin-accent', getActivePetSkin().uiTokens.accent);
      element.classList.add(LISTENING_CARD_CLASS);
    } else {
      element.classList.remove(LISTENING_CARD_CLASS);
    }
  }

  /**
   * Masonry-safe soft frosted-paper overlay (never uses display:none on XHS absolute-positioned cards
   * so the waterfall layout never leaves white holes or overlapping cards).
   */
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
      zIndex: '15',
      boxSizing: 'border-box',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '7px',
      padding: '12px',
      textAlign: 'center',
      borderRadius: '14px',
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
    spitBtn.title = '留在首页并记住偏好，以后不再帮我藏起同类笔记';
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
      zIndex: '13',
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
