export type PetMood =
  | 'idle'
  | 'curious'
  | 'happy'
  | 'turn'
  | 'sleeping'
  | 'eating'
  | 'spitting'
  | 'listening'
  | 'disgusted';

export interface PetPoseSet {
  idle: string;
  curious?: string;
  happy?: string;
  turn?: string;
  listening?: string;
  disgusted?: string;
  sleeping?: string;
}

export type BuiltinPetSkinId =
  | 'owl-warm'
  | 'puff-morph'
  | 'owl-stardust'
  | 'owl-dream'
  | 'owl-moss'
  | 'owl-frost'
  | 'owl-thunder'
  | 'owl-ink'
  | 'owl-hourglass'
  | 'owl-bookmark'
  | 'owl-cotton'
  | 'baku-lotus'
  | 'baku-ink'
  | 'baku-boat'
  | 'bara-leaf'
  | 'hedgehog-note'
  | 'fox-ink'
  | 'cloud-hourglass'
  | 'deepseek-shark'
  | 'claude-chan'
  | 'gemini-cat'
  | 'miku'
  | 'silver-dragon-tall'
  | 'silver-dragon-mini'
  | 'pikachu'
  | 'classic';

export type PetSkinId = BuiltinPetSkinId | `custom:${string}`;

export type CustomPalettePresetId =
  | 'warm-paper'
  | 'cream-stationery'
  | 'frost-paper'
  | 'night-study';

export interface CustomPetSkinRecord {
  id: `custom:${string}`;
  name: string;
  palette: CustomPalettePresetId;
  motionStyle: PetMotionStyle;
  imageDataUrl: string;
  /** Optional multi-pose sprites (PNG / animated GIF / animated WebP data URLs). */
  poses?: Partial<PetPoseSet>;
  createdAt: number;
}

export type PetLayoutMode = 'mascot' | 'orb';

export type PetMotionStyle = 'bouncy' | 'floaty' | 'calm';

export interface PetSkinTheme {
  orbBackground: string;
  orbBorder: string;
  orbHoverBorder: string;
  orbEatBorder: string;
  orbShadow: string;
  counterBg: string;
  counterColor: string;
  bubbleBg: string;
  bubbleColor: string;
}

/**
 * Declarative UI theme tokens carried by every PetThemePack (drawer, receipt, card masks).
 * Designed for seamless pet switching and future Creator Workshop / theme-pack imports.
 */
export interface PetUiTokens {
  mode: 'light' | 'dark';
  bg: string;
  surface: string;
  surfaceSubtle: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  positive: string;
  positiveSoft: string;
  danger: string;
  dangerSoft: string;
  maskBg: string;
  shadow: string;
}

export interface PetThemeCopy {
  eatPrefix: string;
  maskHeadline: string;
  adHeadline: string;
  receiptTitle: string;
}

export interface PetDynamicContext {
  mood: PetMood;
  recentTitles: string[];
  topKeywords: string[];
}

export interface PetMorphResolution {
  formId: string;
  formName: string;
  path: string;
}

export interface PetSkin {
  id: PetSkinId;
  name: string;
  school: string;
  layout: PetLayoutMode;
  /** Lightweight O(1) idle personality rhythm shared across all skins. */
  motionStyle?: PetMotionStyle;
  badgeIcon: string;
  eatPrefix: string;
  /** 16x16 unified 1.8px stroke synecdoche SVG motif for stamps, watermarks, and receipts. */
  synecdocheSvg: string;
  copy: PetThemeCopy;
  /** Optional multi-pose signature sprite sheet slots (idle / curious / happy / turn / sleeping). */
  poses?: PetPoseSet;
  /** Optional copy-ability morph resolver driven by live mood & recently eaten topics. */
  resolveMorph?: (ctx: PetDynamicContext) => PetMorphResolution;
  uiTokens: PetUiTokens;
  theme: PetSkinTheme;
  renderVisual: (mood: PetMood, className?: string, dynamicCtx?: PetDynamicContext) => string;
}

export function preloadSkinPoses(skin: PetSkin): void {
  if (typeof Image === 'undefined' || !skin.poses) return;
  const urls = Object.values(skin.poses).filter((u): u is string => Boolean(u));
  for (const path of urls) {
    const img = new Image();
    img.src = getAssetUrl(path);
  }
}

export const DEFAULT_PET_SKIN_ID: PetSkinId = 'owl-warm';

let currentActiveSkinId: PetSkinId = DEFAULT_PET_SKIN_ID;

export function setActivePetSkinId(skinId?: string): PetSkin {
  const resolved = getPetSkin(skinId);
  currentActiveSkinId = resolved.id;
  return resolved;
}

export function getActivePetSkin(): PetSkin {
  return getPetSkin(currentActiveSkinId);
}

/**
 * Apply the active PetThemePack's CSS custom properties onto a ShadowRoot host/container or element.
 */
export function applySkinUiTokens(target: HTMLElement, skin: PetSkin): void {
  const t = skin.uiTokens;
  target.dataset.atMode = t.mode;
  target.style.setProperty('--at-bg', t.bg);
  target.style.setProperty('--at-surface', t.surface);
  target.style.setProperty('--at-surface-subtle', t.surfaceSubtle);
  target.style.setProperty('--at-border', t.border);
  target.style.setProperty('--at-text', t.text);
  target.style.setProperty('--at-muted', t.muted);
  target.style.setProperty('--at-accent', t.accent);
  target.style.setProperty('--at-accent-soft', t.accentSoft);
  target.style.setProperty('--at-positive', t.positive);
  target.style.setProperty('--at-positive-soft', t.positiveSoft);
  target.style.setProperty('--at-danger', t.danger);
  target.style.setProperty('--at-danger-soft', t.dangerSoft);
  target.style.setProperty('--at-mask-bg', t.maskBg);
  target.style.setProperty('--at-shadow', t.shadow);
}

function getAssetUrl(path: string): string {
  if (path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  try {
    if (typeof browser !== 'undefined' && browser.runtime?.getURL) {
      return browser.runtime.getURL(path as '/pets/pikachu.png');
    }
  } catch {
    // Fallback for unit test environment without extension runtime.
  }
  return path;
}

function resolvePosePath(assetOrPoses: string | PetPoseSet, mood: PetMood): string {
  if (typeof assetOrPoses === 'string') return assetOrPoses;
  if (mood === 'listening') {
    return assetOrPoses.listening ?? assetOrPoses.curious ?? assetOrPoses.idle;
  }
  if (mood === 'disgusted') {
    return assetOrPoses.disgusted ?? assetOrPoses.idle;
  }
  if (mood === 'curious') {
    return assetOrPoses.curious ?? assetOrPoses.idle;
  }
  if (mood === 'happy' || mood === 'eating') {
    return assetOrPoses.happy ?? assetOrPoses.idle;
  }
  if (mood === 'turn' || mood === 'spitting') {
    return assetOrPoses.turn ?? assetOrPoses.curious ?? assetOrPoses.idle;
  }
  if (mood === 'sleeping') {
    return assetOrPoses.sleeping ?? assetOrPoses.idle;
  }
  return assetOrPoses.idle;
}

function renderSpriteVisual(
  assetOrPoses: string | PetPoseSet,
  alt: string,
  mood: PetMood,
  className = 'pet-face',
): string {
  const src = getAssetUrl(resolvePosePath(assetOrPoses, mood));
  let overlay = '';

  if (mood === 'eating') {
    overlay = `<svg class="mood-svg mood-svg-eat" viewBox="0 0 100 100" fill="none">
      <path d="M12 42 L22 36 L18 46 L27 42" stroke="#FACC15" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M88 40 L78 35 L82 45 L73 41" stroke="#FACC15" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="20" cy="24" r="3" fill="#FEF08A"/>
      <circle cx="82" cy="22" r="2.5" fill="#FEF08A"/>
    </svg>`;
  } else if (mood === 'happy') {
    overlay = `<svg class="mood-svg mood-svg-happy" viewBox="0 0 100 100" fill="none">
      <path class="heart-1" d="M78 24c0-3.2 4.2-4.6 6-1.5 1.8-3.1 6-1.7 6 1.5 0 3.6-6 7-6 7s-6-3.4-6-7z" fill="#F28B82"/>
      <path class="heart-2" d="M16 28c0-2.2 2.8-3.2 4-1 1.2-2.2 4-1.2 4 1 0 2.5-4 4.8-4 4.8s-4-2.3-4-4.8z" fill="#F6B26B"/>
    </svg>`;
  } else if (mood === 'sleeping') {
    overlay = `<svg class="mood-svg mood-svg-sleep" viewBox="0 0 100 100" fill="none">
      <path class="zzz-1" d="M72 24h9l-9 9h9" stroke="#94A3B8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <path class="zzz-2" d="M83 12h7l-7 7h7" stroke="#CBD5E1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  } else if (mood === 'spitting') {
    overlay = `<svg class="mood-svg mood-svg-spit" viewBox="0 0 100 100" fill="none">
      <path d="M74 18 Q82 30 74 36 Q66 30 74 18 Z" fill="#38BDF8" stroke="#0284C7" stroke-width="1.8"/>
      <circle cx="72" cy="27" r="1.6" fill="#E0F2FE"/>
    </svg>`;
  } else if (mood === 'listening') {
    overlay = `<svg class="mood-svg mood-svg-listen" viewBox="0 0 100 100" fill="none">
      <path class="wave-1" d="M76 26 Q85 34 76 42" stroke="#A78BFA" stroke-width="2.6" stroke-linecap="round"/>
      <path class="wave-2" d="M83 20 Q95 34 83 48" stroke="#C4B5FD" stroke-width="2.2" stroke-linecap="round"/>
      <path class="note-float" d="M18 28 L18 14 L29 11 L29 24" stroke="#C084FC" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <circle class="note-float" cx="15" cy="29" r="3.4" fill="#C084FC"/>
      <circle class="note-float" cx="26" cy="25" r="3.4" fill="#C084FC"/>
    </svg>`;
  } else if (mood === 'disgusted') {
    overlay = `<svg class="mood-svg mood-svg-disgust" viewBox="0 0 100 100" fill="none">
      <g class="gloom-lines" stroke="#64748B" stroke-width="2.2" stroke-linecap="round" opacity="0.9">
        <line x1="36" y1="8" x2="36" y2="25"/>
        <line x1="43" y1="5" x2="43" y2="23"/>
        <line x1="50" y1="7" x2="50" y2="24"/>
        <line x1="57" y1="6" x2="57" y2="22"/>
      </g>
      <g class="anger-mark" stroke="#F43F5E" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M75 16 Q79 20 75 24"/>
        <path d="M87 16 Q83 20 87 24"/>
        <path d="M77 14 Q81 18 85 14"/>
        <path d="M77 26 Q81 22 85 26"/>
      </g>
      <path class="noise-wave" d="M6 34 L12 26 L16 38 L22 24 L26 35" stroke="#FB7185" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  return `<span class="pet-visual ${className}">
    <img class="pet-sprite" src="${src}" alt="${alt}" draggable="false" />
    ${overlay}
  </span>`;
}

function renderClassicVisual(mood: PetMood, className = 'pet-face'): string {
  const eyeStyle =
    mood === 'eating'
      ? `<path d="M28 45 L39 40 L28 35" stroke="#E2E8F0" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
         <path d="M72 45 L61 40 L72 35" stroke="#E2E8F0" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
      : mood === 'spitting'
        ? `<circle cx="34" cy="40" r="5" fill="#E2E8F0"/>
           <circle cx="66" cy="40" r="5" fill="#E2E8F0"/>`
        : mood === 'listening'
          ? `<circle cx="34" cy="40" r="6" fill="#C4B5FD"/>
             <circle cx="66" cy="40" r="6" fill="#C4B5FD"/>`
          : mood === 'disgusted'
            ? `<path d="M27 36 L41 44 M41 36 L27 44" stroke="#FB7185" stroke-width="3.4" stroke-linecap="round"/>
               <path d="M59 36 L73 44 M73 36 L59 44" stroke="#FB7185" stroke-width="3.4" stroke-linecap="round"/>`
            : `<circle cx="34" cy="41" r="5.5" fill="#E2E8F0"/>
               <circle cx="66" cy="41" r="5.5" fill="#E2E8F0"/>`;

  const mouth =
    mood === 'eating'
      ? `<ellipse cx="50" cy="63" rx="11" ry="12" fill="#D6A667"/>`
      : mood === 'spitting'
        ? `<path d="M39 66 Q50 56 61 66" stroke="#FCA5A5" stroke-width="3.8" stroke-linecap="round" fill="none"/>`
        : mood === 'listening'
          ? `<circle cx="50" cy="62" r="5" fill="#A78BFA"/>`
          : mood === 'disgusted'
            ? `<path d="M36 64 Q43 58 50 64 Q57 70 64 64" stroke="#FB7185" stroke-width="3.4" stroke-linecap="round" fill="none"/>`
            : `<path d="M40 60 Q50 69 60 60" stroke="#D6A667" stroke-width="3.6" stroke-linecap="round" fill="none"/>`;

  return `<span class="pet-visual ${className}">
    <svg class="pet-svg" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="50" cy="50" r="44" fill="#25222D" stroke="#D6A667" stroke-width="3"/>
      ${eyeStyle}
      <circle cx="24" cy="53" r="4.5" fill="#D6A667" opacity="0.28"/>
      <circle cx="76" cy="53" r="4.5" fill="#D6A667" opacity="0.28"/>
      ${mouth}
    </svg>
  </span>`;
}

function makeMascotTheme(counterBg: string, bubbleBg: string, bubbleColor: string): PetSkinTheme {
  return {
    orbBackground: 'transparent',
    orbBorder: 'transparent',
    orbHoverBorder: 'transparent',
    orbEatBorder: 'transparent',
    orbShadow: 'none',
    counterBg,
    counterColor: '#FFFFFF',
    bubbleBg,
    bubbleColor,
  };
}

const PUFF_AD_RE =
  /软广|带货|好物|种草|优惠|平替|测评|广告|推广|拼多多|淘宝|下单|链接|购物|开箱|折扣|性价比|礼盒|团购|必买/;
const PUFF_MELON_RE =
  /震惊|热搜|八卦|明星|塌房|内幕|揭秘|千万别|没想到|竟然|离谱|吃瓜|分手|出轨|吵架|吐槽|曝光|反转|疯了|破防/;
const PUFF_GAME_RE =
  /游戏|王者|原神|黑神话|steam|电竞|实况|主播|通关|抽卡|手游|网游|开黑|段位|直播|二次元|番剧|cos|崩铁|英雄联盟|lol|csgo|瓦罗兰特/i;
const PUFF_SLEEP_RE = /熬夜|失眠|焦虑|内耗|emo|深夜|情感|治愈|抑郁|崩溃|睡不着|晚安/i;
const PUFF_DJ_RE = /bgm|配乐|神曲|dj|洗脑|土嗨|音乐|电音|鼓点/i;

function resolvePuffMorph(ctx: PetDynamicContext): PetMorphResolution {
  if (ctx.mood === 'eating') {
    return { formId: 'inhale', formName: '吸入中', path: '/pets/puff-morph-inhale.png' };
  }
  if (ctx.mood === 'sleeping') {
    return { formId: 'sleep', formName: '晚安粉团', path: '/pets/puff-morph-sleep.png' };
  }
  if (ctx.mood === 'listening' || ctx.mood === 'disgusted') {
    return { formId: 'dj', formName: '音浪粉团', path: '/pets/puff-morph-dj.png' };
  }
  if (ctx.mood === 'spitting') {
    return { formId: 'base', formName: '原味粉团', path: '/pets/puff-morph-base.png' };
  }
  const probe = `${ctx.recentTitles.slice(0, 2).join(' ')} ${ctx.topKeywords.slice(0, 5).join(' ')}`;
  if (PUFF_AD_RE.test(probe)) {
    return { formId: 'ad', formName: '纸袋粉团', path: '/pets/puff-morph-ad.png' };
  }
  if (PUFF_GAME_RE.test(probe)) {
    return { formId: 'game', formName: '电玩粉团', path: '/pets/puff-morph-game.png' };
  }
  if (PUFF_MELON_RE.test(probe)) {
    return { formId: 'melon', formName: '吃瓜粉团', path: '/pets/puff-morph-melon.png' };
  }
  if (PUFF_SLEEP_RE.test(probe)) {
    return { formId: 'sleep', formName: '晚安粉团', path: '/pets/puff-morph-sleep.png' };
  }
  if (PUFF_DJ_RE.test(probe)) {
    return { formId: 'dj', formName: '音浪粉团', path: '/pets/puff-morph-dj.png' };
  }
  return { formId: 'base', formName: '原味粉团', path: '/pets/puff-morph-base.png' };
}

function makeDragonSkin(
  id: 'silver-dragon-tall' | 'silver-dragon-mini',
  name: string,
): PetSkin {
  const title = name;
  const poses = {
    idle: `/pets/${id}-idle.png`,
    curious: `/pets/${id}-curious.png`,
    happy: `/pets/${id}-happy.png`,
    turn: `/pets/${id}-curious.png`,
    listening: `/pets/${id}-listening.png`,
    disgusted: `/pets/${id}-disgusted.png`,
    sleeping: `/pets/${id}-sleeping.png`,
  };
  return {
    id,
    name,
    school: 'ai-companion',
    layout: 'mascot',
    motionStyle: 'floaty',
    badgeIcon: '✦',
    eatPrefix: '振翅收走',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18c-2-3.5-2.5-8 .5-12 0 3.2 1.2 5.4 3 6.5M17 18c2-3.5 2.5-8-.5-12 0 3.2-1.2 5.4-3 6.5M12 13l1.8 2.5L12 18l-1.8-2.5L12 13z"/></svg>',
    copy: {
      eatPrefix: '振翅收走',
      maskHeadline: 'GPT龙娘振翅收进了小窝',
      adHeadline: 'GPT龙娘顺手扫走了推广',
      receiptTitle: title + ' · 小窝藏品条',
    },
    poses,
    uiTokens: {
      mode: 'light',
      bg: '#F7F5FC',
      surface: '#FFFFFF',
      surfaceSubtle: '#EEEAF8',
      border: '#DDD5F0',
      text: '#2B253A',
      muted: '#736A8C',
      accent: '#7C62B8',
      accentSoft: 'rgba(124, 98, 184, 0.14)',
      positive: '#3D8A78',
      positiveSoft: 'rgba(61, 138, 120, 0.13)',
      danger: '#C9546A',
      dangerSoft: 'rgba(201, 84, 106, 0.12)',
      maskBg: 'rgba(247, 245, 252, 0.93)',
      shadow: '0 16px 38px rgba(43, 37, 58, 0.14)',
    },
    theme: makeMascotTheme('#7C62B8', 'rgba(245, 241, 253, 0.96)', '#2B253A'),
    renderVisual: (mood, cls) => renderSpriteVisual(poses, title, mood, cls),
  };
}

export const PET_SKINS: PetSkin[] = [
  // ─── 1. Owl Evolution Line (1 → 6) ───────────────────────────────────────────
  {
    id: 'owl-warm',
    name: '绒团鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '🦉',
    eatPrefix: '衔回小窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8.5" cy="12" r="3.5"/><circle cx="15.5" cy="12" r="3.5"/><path d="M12 14.5l-1 1.6h2l-1-1.6z"/><path d="M4 9c1.5-3 4.5-4.5 8-4.5S18.5 6 20 9"/></svg>',
    copy: {
      eatPrefix: '衔回小窝',
      maskHeadline: '绒团鸮偷偷藏进了小窝',
      adHeadline: '绒团鸮顺手藏进了小窝',
      receiptTitle: '绒团鸮 · 小窝藏品条',
    },
    poses: {
      idle: '/pets/owl-warm.png',
    },
    uiTokens: {
      mode: 'light',
      bg: '#FAF5EB',
      surface: '#FFFDF9',
      surfaceSubtle: '#F2EAE0',
      border: '#E5D9C3',
      text: '#3A2B20',
      muted: '#8A7563',
      accent: '#B07243',
      accentSoft: 'rgba(176, 114, 67, 0.13)',
      positive: '#3D8B6E',
      positiveSoft: 'rgba(61, 139, 110, 0.12)',
      danger: '#C45147',
      dangerSoft: 'rgba(196, 81, 71, 0.12)',
      maskBg: 'rgba(250, 245, 235, 0.93)',
      shadow: '0 16px 38px rgba(58, 43, 32, 0.16)',
    },
    theme: makeMascotTheme('#B07243', '#FAF5EB', '#3A2B20'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-warm.png', '绒团鸮', mood, cls),
  },
  {
    id: 'puff-morph',
    name: '百变粉团',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'bouncy',
    badgeIcon: '🌸',
    eatPrefix: '吸入变身',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M9 10.5v1.5M15 10.5v1.5"/><path d="M9.5 15c1.2 1.2 3.8 1.2 5 0"/></svg>',
    copy: {
      eatPrefix: '吸入变身',
      maskHeadline: '百变粉团一口吸进了小窝',
      adHeadline: '百变粉团戴上纸袋吸走了推广',
      receiptTitle: '百变粉团 · 变身藏品条',
    },
    poses: {
      idle: '/pets/puff-morph-base.png',
      curious: '/pets/puff-morph-inhale.png',
      happy: '/pets/puff-morph-game.png',
      turn: '/pets/puff-morph-dj.png',
      sleeping: '/pets/puff-morph-sleep.png',
    },
    resolveMorph: resolvePuffMorph,
    uiTokens: {
      mode: 'light',
      bg: '#FDF5F6',
      surface: '#FFFFFF',
      surfaceSubtle: '#F9E8EC',
      border: '#ECD2D8',
      text: '#3F2A2E',
      muted: '#94737B',
      accent: '#C95B6E',
      accentSoft: 'rgba(201, 91, 110, 0.13)',
      positive: '#3D8B6E',
      positiveSoft: 'rgba(61, 139, 110, 0.12)',
      danger: '#C94A5A',
      dangerSoft: 'rgba(201, 74, 90, 0.12)',
      maskBg: 'rgba(253, 245, 246, 0.94)',
      shadow: '0 16px 38px rgba(63, 42, 46, 0.14)',
    },
    theme: makeMascotTheme('#C95B6E', '#FDF5F6', '#3F2A2E'),
    renderVisual: (mood, cls, dynamicCtx) => {
      const morph = resolvePuffMorph(
        dynamicCtx ?? { mood, recentTitles: [], topKeywords: [] },
      );
      return renderSpriteVisual(morph.path, morph.formName, mood, cls);
    },
  },
  {
    id: 'owl-stardust',
    name: '星砂鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'floaty',
    badgeIcon: '✨',
    eatPrefix: '收进星窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10M7 20h10M8 4c0 4 4 6 4 8s-4 4-4 8M16 4c0 4-4 6-4 8s4 4 4 8"/></svg>',
    copy: {
      eatPrefix: '收进星窝',
      maskHeadline: '星砂鸮偷偷藏进了小窝',
      adHeadline: '星砂鸮顺手藏进了小窝',
      receiptTitle: '星砂鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'dark',
      bg: '#1C1A22',
      surface: '#25222D',
      surfaceSubtle: '#2F2B38',
      border: '#413B4F',
      text: '#EFEAF6',
      muted: '#9F96B0',
      accent: '#D6A667',
      accentSoft: 'rgba(214, 166, 103, 0.17)',
      positive: '#5BB092',
      positiveSoft: 'rgba(91, 176, 146, 0.15)',
      danger: '#DF6E6E',
      dangerSoft: 'rgba(223, 110, 110, 0.15)',
      maskBg: 'rgba(28, 26, 34, 0.92)',
      shadow: '0 18px 42px rgba(0, 0, 0, 0.45)',
    },
    theme: makeMascotTheme('#D6A667', '#25222D', '#EFEAF6'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-stardust.png', '星砂鸮', mood, cls),
  },
  {
    id: 'owl-dream',
    name: '梦绒鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'floaty',
    badgeIcon: '🌙',
    eatPrefix: '轻藏梦窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5z"/><circle cx="15.5" cy="7.5" r="1"/></svg>',
    copy: {
      eatPrefix: '轻藏梦窝',
      maskHeadline: '梦绒鸮悄悄藏进了小窝',
      adHeadline: '梦绒鸮顺手藏进了小窝',
      receiptTitle: '梦绒鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F7F3FA',
      surface: '#FFFFFF',
      surfaceSubtle: '#EEE6F5',
      border: '#DDD0EA',
      text: '#342842',
      muted: '#7B6B8F',
      accent: '#8B65B0',
      accentSoft: 'rgba(139, 101, 176, 0.14)',
      positive: '#3F8E7B',
      positiveSoft: 'rgba(63, 142, 123, 0.12)',
      danger: '#C95B72',
      dangerSoft: 'rgba(201, 91, 114, 0.12)',
      maskBg: 'rgba(247, 243, 250, 0.93)',
      shadow: '0 16px 38px rgba(52, 40, 66, 0.14)',
    },
    theme: makeMascotTheme('#8B65B0', '#F7F3FA', '#342842'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-dream.png', '梦绒鸮', mood, cls),
  },
  {
    id: 'owl-moss',
    name: '苔芽鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '🌿',
    eatPrefix: '藏进苔窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V11"/><path d="M12 13C12 8 16 5 20 5c0 4-3 8-8 8z"/><path d="M12 15C12 10 8 7 4 7c0 4 3 8 8 8z"/></svg>',
    copy: {
      eatPrefix: '藏进苔窝',
      maskHeadline: '苔芽鸮偷偷藏进了小窝',
      adHeadline: '苔芽鸮顺手藏进了小窝',
      receiptTitle: '苔芽鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F4F7F0',
      surface: '#FCFDF9',
      surfaceSubtle: '#E8EFE0',
      border: '#D2DEC4',
      text: '#293524',
      muted: '#697A60',
      accent: '#5E8547',
      accentSoft: 'rgba(94, 133, 71, 0.14)',
      positive: '#3B8A68',
      positiveSoft: 'rgba(59, 138, 104, 0.12)',
      danger: '#C25B4B',
      dangerSoft: 'rgba(194, 91, 75, 0.12)',
      maskBg: 'rgba(244, 247, 240, 0.93)',
      shadow: '0 16px 38px rgba(41, 53, 36, 0.14)',
    },
    theme: makeMascotTheme('#5E8547', '#F4F7F0', '#293524'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-moss.png', '苔芽鸮', mood, cls),
  },
  {
    id: 'owl-frost',
    name: '霜眠鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'calm',
    badgeIcon: '❄',
    eatPrefix: '轻埋雪窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9"/><circle cx="12" cy="12" r="2.5"/></svg>',
    copy: {
      eatPrefix: '轻埋雪窝',
      maskHeadline: '霜眠鸮轻轻藏进了小窝',
      adHeadline: '霜眠鸮顺手藏进了小窝',
      receiptTitle: '霜眠鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F2F7FA',
      surface: '#FFFFFF',
      surfaceSubtle: '#E6F0F6',
      border: '#CFDDE8',
      text: '#223342',
      muted: '#677E91',
      accent: '#4B82A8',
      accentSoft: 'rgba(75, 130, 168, 0.13)',
      positive: '#368773',
      positiveSoft: 'rgba(54, 135, 115, 0.12)',
      danger: '#BF5555',
      dangerSoft: 'rgba(191, 85, 85, 0.12)',
      maskBg: 'rgba(242, 247, 250, 0.93)',
      shadow: '0 16px 38px rgba(34, 51, 66, 0.14)',
    },
    theme: makeMascotTheme('#4B82A8', '#F2F7FA', '#223342'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-frost.png', '霜眠鸮', mood, cls),
  },
  {
    id: 'owl-thunder',
    name: '雷鸣鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '⚡',
    eatPrefix: '闪藏进窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 10l2-5 3 3M18 10l-2-5-3 3"/><circle cx="9" cy="14" r="2"/><circle cx="15" cy="14" r="2"/></svg>',
    copy: {
      eatPrefix: '闪藏进窝',
      maskHeadline: '雷鸣鸮嗖地藏进了小窝',
      adHeadline: '雷鸣鸮顺手藏进了小窝',
      receiptTitle: '雷鸣鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'dark',
      bg: '#1E1B17',
      surface: '#28231D',
      surfaceSubtle: '#322C24',
      border: '#42392E',
      text: '#F4ECE1',
      muted: '#A69886',
      accent: '#E0A33A',
      accentSoft: 'rgba(224, 163, 58, 0.17)',
      positive: '#56B08E',
      positiveSoft: 'rgba(86, 176, 142, 0.15)',
      danger: '#E06B60',
      dangerSoft: 'rgba(224, 107, 96, 0.16)',
      maskBg: 'rgba(30, 27, 23, 0.92)',
      shadow: '0 18px 42px rgba(0, 0, 0, 0.45)',
    },
    theme: makeMascotTheme('#E0A33A', '#28231D', '#F4ECE1'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-thunder.png', '雷鸣鸮', mood, cls),
  },
  {
    id: 'owl-ink',
    name: '墨镜鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'calm',
    badgeIcon: '👓',
    eatPrefix: '归档小窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="12" r="4"/><circle cx="16.5" cy="12" r="4"/><path d="M11.5 12h1"/></svg>',
    copy: {
      eatPrefix: '归档小窝',
      maskHeadline: '墨镜鸮帮你收进了小窝',
      adHeadline: '墨镜鸮顺手藏进了小窝',
      receiptTitle: '墨镜鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F6F2EA',
      surface: '#FFFDF8',
      surfaceSubtle: '#ECE5D8',
      border: '#D9CEBC',
      text: '#2B221B',
      muted: '#78685A',
      accent: '#5C4A3C',
      accentSoft: 'rgba(92, 74, 60, 0.13)',
      positive: '#3C8568',
      positiveSoft: 'rgba(60, 133, 104, 0.12)',
      danger: '#B84B42',
      dangerSoft: 'rgba(184, 75, 66, 0.12)',
      maskBg: 'rgba(246, 242, 234, 0.93)',
      shadow: '0 16px 38px rgba(43, 34, 27, 0.16)',
    },
    theme: makeMascotTheme('#5C4A3C', '#F6F2EA', '#2B221B'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-ink.png', '墨镜鸮', mood, cls),
  },
  {
    id: 'owl-hourglass',
    name: '沙漏小鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '⏳',
    eatPrefix: '倒转藏窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12M6 21h12M7 3v3a5 5 0 0 0 5 5 5 5 0 0 0 5-5V3M7 21v-3a5 5 0 0 1 5-5 5 5 0 0 1 5 5v3"/></svg>',
    copy: {
      eatPrefix: '倒转藏窝',
      maskHeadline: '沙漏小鸮偷偷藏进了小窝',
      adHeadline: '沙漏小鸮顺手藏进了小窝',
      receiptTitle: '沙漏小鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#FBF6ED',
      surface: '#FFFDF9',
      surfaceSubtle: '#F3E9D8',
      border: '#E5D5BC',
      text: '#3D2B1E',
      muted: '#8C7460',
      accent: '#C4823E',
      accentSoft: 'rgba(196, 130, 62, 0.14)',
      positive: '#3E8B6E',
      positiveSoft: 'rgba(62, 139, 110, 0.12)',
      danger: '#C65248',
      dangerSoft: 'rgba(198, 82, 72, 0.12)',
      maskBg: 'rgba(251, 246, 237, 0.93)',
      shadow: '0 16px 38px rgba(61, 43, 30, 0.15)',
    },
    theme: makeMascotTheme('#C4823E', '#FBF6ED', '#3D2B1E'),
    renderVisual: (mood, cls) =>
      renderSpriteVisual('/pets/owl-hourglass.png', '沙漏小鸮', mood, cls),
  },
  {
    id: 'owl-bookmark',
    name: '书签鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '🔖',
    eatPrefix: '夹进书窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v17l-5-3.5L7 21V4z"/><circle cx="12" cy="10" r="1.5"/></svg>',
    copy: {
      eatPrefix: '夹进书窝',
      maskHeadline: '书签鸮轻轻夹进了小窝',
      adHeadline: '书签鸮顺手夹进了小窝',
      receiptTitle: '书签鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#FCF8F0',
      surface: '#FFFFFF',
      surfaceSubtle: '#F5EDE0',
      border: '#E8D9BE',
      text: '#382B20',
      muted: '#8A7866',
      accent: '#C9963B',
      accentSoft: 'rgba(201, 150, 59, 0.15)',
      positive: '#3E8C6E',
      positiveSoft: 'rgba(62, 140, 110, 0.12)',
      danger: '#C4554D',
      dangerSoft: 'rgba(196, 85, 77, 0.12)',
      maskBg: 'rgba(252, 248, 240, 0.93)',
      shadow: '0 16px 38px rgba(56, 43, 32, 0.14)',
    },
    theme: makeMascotTheme('#C9963B', '#FCF8F0', '#382B20'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-bookmark.png', '书签鸮', mood, cls),
  },
  {
    id: 'owl-cotton',
    name: '棉羽雪鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'floaty',
    badgeIcon: '☁️',
    eatPrefix: '轻藏云窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 18h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.6 8.5 4 4 0 0 0 6.5 18z"/></svg>',
    copy: {
      eatPrefix: '轻藏云窝',
      maskHeadline: '棉羽雪鸮轻轻藏进了小窝',
      adHeadline: '棉羽雪鸮顺手藏进了小窝',
      receiptTitle: '棉羽雪鸮 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F8F6FA',
      surface: '#FFFFFF',
      surfaceSubtle: '#EFEBF4',
      border: '#DFD8E8',
      text: '#322B3A',
      muted: '#7E758A',
      accent: '#7D6FA3',
      accentSoft: 'rgba(125, 111, 163, 0.13)',
      positive: '#3D8C78',
      positiveSoft: 'rgba(61, 140, 120, 0.12)',
      danger: '#C45E6E',
      dangerSoft: 'rgba(196, 94, 110, 0.12)',
      maskBg: 'rgba(248, 246, 250, 0.94)',
      shadow: '0 16px 38px rgba(50, 43, 58, 0.13)',
    },
    theme: makeMascotTheme('#7D6FA3', '#F8F6FA', '#322B3A'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/owl-cotton.png', '棉羽雪鸮', mood, cls),
  },

  // ─── 2. Lotus-Baku Series (A / B / C) ────────────────────────────────────────
  {
    id: 'baku-lotus',
    name: '莲梦貘',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '🪷',
    eatPrefix: '含梦藏窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4c2.8 3.2 4 6.5 4 9.5a4 4 0 0 1-8 0C8 10.5 9.2 7.2 12 4z"/><path d="M8 14c-2.5-.5-4.5-2-5-4.5 2.5 0 4.5 1 5.5 2.5"/><path d="M16 14c2.5-.5 4.5-2 5-4.5-2.5 0-4.5 1-5.5 2.5"/></svg>',
    copy: {
      eatPrefix: '含梦藏窝',
      maskHeadline: '莲梦貘偷偷藏进了小窝',
      adHeadline: '莲梦貘顺手藏进了小窝',
      receiptTitle: '莲梦貘 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#FDF6F6',
      surface: '#FFFFFF',
      surfaceSubtle: '#F8EAEB',
      border: '#EBD4D6',
      text: '#3B292D',
      muted: '#8A7075',
      accent: '#C96B7E',
      accentSoft: 'rgba(201, 107, 126, 0.13)',
      positive: '#3E8E72',
      positiveSoft: 'rgba(62, 142, 114, 0.12)',
      danger: '#C95151',
      dangerSoft: 'rgba(201, 81, 81, 0.12)',
      maskBg: 'rgba(253, 246, 246, 0.93)',
      shadow: '0 16px 38px rgba(59, 41, 45, 0.14)',
    },
    theme: makeMascotTheme('#C96B7E', '#FDF6F6', '#3B292D'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/baku-lotus.png', '莲梦貘', mood, cls),
  },
  {
    id: 'baku-ink',
    name: '墨尾貘',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '🖋️',
    eatPrefix: '墨藏小窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 4a4 4 0 0 1 0 8 4 4 0 0 0 0 8"/></svg>',
    copy: {
      eatPrefix: '墨藏小窝',
      maskHeadline: '墨尾貘偷偷藏进了小窝',
      adHeadline: '墨尾貘顺手藏进了小窝',
      receiptTitle: '墨尾貘 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F8F7F4',
      surface: '#FFFFFF',
      surfaceSubtle: '#EFECE6',
      border: '#DDD8CE',
      text: '#282624',
      muted: '#736E68',
      accent: '#4E4742',
      accentSoft: 'rgba(78, 71, 66, 0.12)',
      positive: '#3E8A6E',
      positiveSoft: 'rgba(62, 138, 110, 0.12)',
      danger: '#C75864',
      dangerSoft: 'rgba(199, 88, 100, 0.12)',
      maskBg: 'rgba(248, 247, 244, 0.93)',
      shadow: '0 16px 38px rgba(40, 38, 36, 0.14)',
    },
    theme: makeMascotTheme('#4E4742', '#F8F7F4', '#282624'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/baku-ink.png', '墨尾貘', mood, cls),
  },
  {
    id: 'baku-boat',
    name: '荷舟貘',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'floaty',
    badgeIcon: '🍃',
    eatPrefix: '载回荷窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13c2.5 5 13 6 18-3-3 1-7.5 1.5-11 1.5-2.8 0-5 .5-7 1.5z"/><path d="M7 15.5c3 0 6-.8 9-2.5"/></svg>',
    copy: {
      eatPrefix: '载回荷窝',
      maskHeadline: '荷舟貘载着藏进了小窝',
      adHeadline: '荷舟貘顺手藏进了小窝',
      receiptTitle: '荷舟貘 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F4F8F4',
      surface: '#FFFFFF',
      surfaceSubtle: '#E7F0E7',
      border: '#CFE0CF',
      text: '#243429',
      muted: '#637A6A',
      accent: '#558B67',
      accentSoft: 'rgba(85, 139, 103, 0.13)',
      positive: '#38866B',
      positiveSoft: 'rgba(56, 134, 107, 0.12)',
      danger: '#C96370',
      dangerSoft: 'rgba(201, 99, 112, 0.12)',
      maskBg: 'rgba(244, 248, 244, 0.93)',
      shadow: '0 16px 38px rgba(36, 52, 41, 0.14)',
    },
    theme: makeMascotTheme('#558B67', '#F4F8F4', '#243429'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/baku-boat.png', '荷舟貘', mood, cls),
  },

  // ─── 3. Leaf-Bara Series ─────────────────────────────────────────────────────
  {
    id: 'bara-leaf',
    name: '静叶豚',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'calm',
    badgeIcon: '🎧',
    eatPrefix: '淡定藏窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14a8 8 0 0 1 16 0"/><rect x="3" y="13" width="4" height="6" rx="2"/><rect x="17" y="13" width="4" height="6" rx="2"/></svg>',
    copy: {
      eatPrefix: '淡定藏窝',
      maskHeadline: '静叶豚淡定藏进了小窝',
      adHeadline: '静叶豚顺手藏进了小窝',
      receiptTitle: '静叶豚 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F6F7F1',
      surface: '#FFFDF9',
      surfaceSubtle: '#EAEFE2',
      border: '#D5DFC8',
      text: '#332A22',
      muted: '#736C60',
      accent: '#598A49',
      accentSoft: 'rgba(89, 138, 73, 0.14)',
      positive: '#3E8A68',
      positiveSoft: 'rgba(62, 138, 104, 0.12)',
      danger: '#C45A4A',
      dangerSoft: 'rgba(196, 90, 74, 0.12)',
      maskBg: 'rgba(246, 247, 241, 0.93)',
      shadow: '0 16px 38px rgba(51, 42, 34, 0.14)',
    },
    theme: makeMascotTheme('#598A49', '#F6F7F1', '#332A22'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/bara-leaf.png', '静叶豚', mood, cls),
  },
  {
    id: 'hedgehog-note',
    name: '便签刺猬',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '📝',
    eatPrefix: '贴进小窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14v11l-5 5H5V4z"/><path d="M14 20v-5h5"/></svg>',
    copy: {
      eatPrefix: '贴进小窝',
      maskHeadline: '便签刺猬贴好藏进了小窝',
      adHeadline: '便签刺猬顺手藏进了小窝',
      receiptTitle: '便签刺猬 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F5F9FC',
      surface: '#FFFFFF',
      surfaceSubtle: '#EAF2F8',
      border: '#D0E1EE',
      text: '#29333D',
      muted: '#697B8C',
      accent: '#3B82B8',
      accentSoft: 'rgba(59, 130, 184, 0.13)',
      positive: '#3A8D6E',
      positiveSoft: 'rgba(58, 141, 110, 0.12)',
      danger: '#C8564C',
      dangerSoft: 'rgba(200, 86, 76, 0.12)',
      maskBg: 'rgba(245, 249, 252, 0.93)',
      shadow: '0 16px 38px rgba(41, 51, 61, 0.14)',
    },
    theme: makeMascotTheme('#3B82B8', '#FEF3B4', '#29333D'),
    renderVisual: (mood, cls) =>
      renderSpriteVisual('/pets/hedgehog-note.png', '便签刺猬', mood, cls),
  },
  {
    id: 'fox-ink',
    name: '钢笔狐',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    badgeIcon: '✒️',
    eatPrefix: '轻勾藏窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><circle cx="11" cy="11" r="1.5"/></svg>',
    copy: {
      eatPrefix: '轻勾藏窝',
      maskHeadline: '钢笔狐偷偷藏进了小窝',
      adHeadline: '钢笔狐顺手藏进了小窝',
      receiptTitle: '钢笔狐 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#FBF7F0',
      surface: '#FFFFFF',
      surfaceSubtle: '#F4EBDD',
      border: '#E5D5BC',
      text: '#34261B',
      muted: '#826E5C',
      accent: '#C97A2B',
      accentSoft: 'rgba(201, 122, 43, 0.14)',
      positive: '#357EA8',
      positiveSoft: 'rgba(53, 126, 168, 0.12)',
      danger: '#C65248',
      dangerSoft: 'rgba(198, 82, 72, 0.12)',
      maskBg: 'rgba(251, 247, 240, 0.93)',
      shadow: '0 16px 38px rgba(52, 38, 27, 0.15)',
    },
    theme: makeMascotTheme('#C97A2B', '#FBF7F0', '#34261B'),
    renderVisual: (mood, cls) => renderSpriteVisual('/pets/fox-ink.png', '钢笔狐', mood, cls),
  },
  {
    id: 'cloud-hourglass',
    name: '云朵沙漏',
    school: 'ecological-synesthesia',
    layout: 'mascot',
    motionStyle: 'floaty',
    badgeIcon: '🍀',
    eatPrefix: '飘藏小窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 15h10a3.5 3.5 0 0 0 .5-6.9A5 5 0 0 0 7.8 6.8 3.5 3.5 0 0 0 7 15z"/><path d="M9 19h6M10 15l2 2 2-2"/></svg>',
    copy: {
      eatPrefix: '飘藏小窝',
      maskHeadline: '云朵沙漏轻轻藏进了小窝',
      adHeadline: '云朵沙漏顺手藏进了小窝',
      receiptTitle: '云朵沙漏 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F2FAFB',
      surface: '#FFFFFF',
      surfaceSubtle: '#E4F3F5',
      border: '#C8E3E8',
      text: '#22363C',
      muted: '#638088',
      accent: '#3F96A8',
      accentSoft: 'rgba(63, 150, 168, 0.13)',
      positive: '#46936B',
      positiveSoft: 'rgba(70, 147, 107, 0.12)',
      danger: '#C65B5B',
      dangerSoft: 'rgba(198, 91, 91, 0.12)',
      maskBg: 'rgba(242, 250, 251, 0.93)',
      shadow: '0 16px 38px rgba(34, 54, 60, 0.14)',
    },
    theme: makeMascotTheme('#3F96A8', '#F2FAFB', '#22363C'),
    renderVisual: (mood, cls) =>
      renderSpriteVisual('/pets/cloud-hourglass.png', '云朵沙漏', mood, cls),
  },

  // ─── 3. AI Companion Mascot Skins (6-Pose Multi-Action Suite) ────────────────
  {
    id: 'deepseek-shark',
    name: '大肥鱼',
    school: 'ai-companion',
    layout: 'mascot',
    motionStyle: 'bouncy',
    badgeIcon: '✦',
    eatPrefix: '一口干饭',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16v-4c0-3-3-5.5-7-5.5 1 3 3.2 5 7 5.5 3.8-.5 6-2.5 7-5.5-4 0-7 2.5-7 5.5"/><path d="M4 19c2.5 1.4 5.5 1.4 8 0s5.5-1.4 8 0"/></svg>',
    copy: {
      eatPrefix: '一口干饭',
      maskHeadline: '大肥鱼一口吃进了小窝',
      adHeadline: '大肥鱼顺手吃掉了推广',
      receiptTitle: '大肥鱼 · 小窝藏品条',
    },
    poses: {
      idle: '/pets/deepseek-shark-idle.png',
      curious: '/pets/deepseek-shark-curious.png',
      happy: '/pets/deepseek-shark-happy.png',
      turn: '/pets/deepseek-shark-curious.png',
      listening: '/pets/deepseek-shark-listening.png',
      disgusted: '/pets/deepseek-shark-disgusted.png',
      sleeping: '/pets/deepseek-shark-sleeping.png',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F3F7FC',
      surface: '#FFFFFF',
      surfaceSubtle: '#E6EFFA',
      border: '#D3E1F4',
      text: '#1F2B3D',
      muted: '#61748E',
      accent: '#3662C9',
      accentSoft: 'rgba(54, 98, 201, 0.14)',
      positive: '#358C77',
      positiveSoft: 'rgba(53, 140, 119, 0.13)',
      danger: '#CE535A',
      dangerSoft: 'rgba(206, 83, 90, 0.12)',
      maskBg: 'rgba(243, 247, 252, 0.93)',
      shadow: '0 16px 38px rgba(31, 43, 61, 0.14)',
    },
    theme: makeMascotTheme('#3662C9', 'rgba(236, 243, 254, 0.96)', '#1F2B3D'),
    renderVisual: (mood, cls) =>
      renderSpriteVisual(
        {
          idle: '/pets/deepseek-shark-idle.png',
          curious: '/pets/deepseek-shark-curious.png',
          happy: '/pets/deepseek-shark-happy.png',
          turn: '/pets/deepseek-shark-curious.png',
          listening: '/pets/deepseek-shark-listening.png',
          disgusted: '/pets/deepseek-shark-disgusted.png',
          sleeping: '/pets/deepseek-shark-sleeping.png',
        },
        '大肥鱼',
        mood,
        cls,
      ),
  },
  {
    id: 'claude-chan',
    name: 'Claude大小姐',
    school: 'ai-companion',
    layout: 'mascot',
    motionStyle: 'calm',
    badgeIcon: '✦',
    eatPrefix: '优雅收好',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7Q7 4 2 5v14q5-1 10 2 5-3 10-2V5q-5-1-10 2v14M16 5v7l2-2 2 2V5"/></svg>',
    copy: {
      eatPrefix: '优雅收好',
      maskHeadline: 'Claude大小姐把噪音收进了小窝',
      adHeadline: 'Claude大小姐顺手折起了推广',
      receiptTitle: 'Claude大小姐 · 书桌藏品条',
    },
    poses: {
      idle: '/pets/claude-chan-idle.png',
      curious: '/pets/claude-chan-curious.png',
      happy: '/pets/claude-chan-happy.png',
      turn: '/pets/claude-chan-curious.png',
      listening: '/pets/claude-chan-listening.png',
      disgusted: '/pets/claude-chan-disgusted.png',
      sleeping: '/pets/claude-chan-sleeping.png',
    },
    uiTokens: {
      mode: 'light',
      bg: '#FBF6F0',
      surface: '#FFFFFF',
      surfaceSubtle: '#F4EAE0',
      border: '#EADAC8',
      text: '#36271F',
      muted: '#856F61',
      accent: '#C96B43',
      accentSoft: 'rgba(201, 107, 67, 0.14)',
      positive: '#3B8A6E',
      positiveSoft: 'rgba(59, 138, 110, 0.13)',
      danger: '#C84E4A',
      dangerSoft: 'rgba(200, 78, 74, 0.12)',
      maskBg: 'rgba(251, 246, 240, 0.93)',
      shadow: '0 16px 38px rgba(54, 39, 31, 0.14)',
    },
    theme: makeMascotTheme('#C96B43', 'rgba(251, 241, 232, 0.96)', '#36271F'),
    renderVisual: (mood, cls) =>
      renderSpriteVisual(
        {
          idle: '/pets/claude-chan-idle.png',
          curious: '/pets/claude-chan-curious.png',
          happy: '/pets/claude-chan-happy.png',
          turn: '/pets/claude-chan-curious.png',
          listening: '/pets/claude-chan-listening.png',
          disgusted: '/pets/claude-chan-disgusted.png',
          sleeping: '/pets/claude-chan-sleeping.png',
        },
        'Claude大小姐',
        mood,
        cls,
      ),
  },
  {
    id: 'gemini-cat',
    name: 'Gemini猫猫',
    school: 'ai-companion',
    layout: 'mascot',
    motionStyle: 'bouncy',
    badgeIcon: '✦',
    eatPrefix: '猫爪拍飞',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10L6.5 4.5L10.5 7.5M19 10L17.5 4.5L13.5 7.5"/><path d="M12 10l1.6 3.4L17 15l-3.4 1.6L12 20l-1.6-3.4L7 15l3.4-1.6L12 10z"/></svg>',
    copy: {
      eatPrefix: '猫爪拍飞',
      maskHeadline: 'Gemini猫猫一爪拍进了小窝',
      adHeadline: 'Gemini猫猫顺手拨走了推广',
      receiptTitle: 'Gemini猫猫 · 星穹藏品条',
    },
    poses: {
      idle: '/pets/gemini-cat-idle.png',
      curious: '/pets/gemini-cat-curious.png',
      happy: '/pets/gemini-cat-happy.png',
      turn: '/pets/gemini-cat-curious.png',
      listening: '/pets/gemini-cat-listening.png',
      disgusted: '/pets/gemini-cat-disgusted.png',
      sleeping: '/pets/gemini-cat-sleeping.png',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F5F4FC',
      surface: '#FFFFFF',
      surfaceSubtle: '#ECEAF8',
      border: '#DCD8F2',
      text: '#262238',
      muted: '#6E688A',
      accent: '#6359C9',
      accentSoft: 'rgba(99, 89, 201, 0.14)',
      positive: '#3A8E7A',
      positiveSoft: 'rgba(58, 142, 122, 0.13)',
      danger: '#D84E86',
      dangerSoft: 'rgba(216, 78, 134, 0.13)',
      maskBg: 'rgba(245, 244, 252, 0.93)',
      shadow: '0 16px 38px rgba(38, 34, 56, 0.14)',
    },
    theme: makeMascotTheme('#6359C9', 'rgba(240, 238, 253, 0.96)', '#262238'),
    renderVisual: (mood, cls) =>
      renderSpriteVisual(
        {
          idle: '/pets/gemini-cat-idle.png',
          curious: '/pets/gemini-cat-curious.png',
          happy: '/pets/gemini-cat-happy.png',
          turn: '/pets/gemini-cat-curious.png',
          listening: '/pets/gemini-cat-listening.png',
          disgusted: '/pets/gemini-cat-disgusted.png',
          sleeping: '/pets/gemini-cat-sleeping.png',
        },
        'Gemini猫猫',
        mood,
        cls,
      ),
  },
  {
    id: 'miku',
    name: '初音未来',
    school: 'classic-companion',
    layout: 'mascot',
    motionStyle: 'bouncy',
    badgeIcon: '✦',
    eatPrefix: '挥葱收走',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    copy: {
      eatPrefix: '挥葱收走',
      maskHeadline: '初音挥挥大葱把噪音收进了小窝',
      adHeadline: '初音顺手把推广切掉了',
      receiptTitle: 'Miku 01 · 小窝藏品条',
    },
    poses: {
      idle: '/pets/miku-idle.png',
      curious: '/pets/miku-curious.png',
      happy: '/pets/miku-happy.png',
      turn: '/pets/miku-curious.png',
      listening: '/pets/miku-listening.png',
      disgusted: '/pets/miku-disgusted.png',
      sleeping: '/pets/miku-sleeping.png',
    },
    uiTokens: {
      mode: 'light',
      bg: '#F2FAF9',
      surface: '#FFFFFF',
      surfaceSubtle: '#E3F4F2',
      border: '#C7E8E4',
      text: '#1E2E30',
      muted: '#5A787B',
      accent: '#239E96',
      accentSoft: 'rgba(35, 158, 150, 0.15)',
      positive: '#2F8F77',
      positiveSoft: 'rgba(47, 143, 119, 0.13)',
      danger: '#D64F7F',
      dangerSoft: 'rgba(214, 79, 127, 0.13)',
      maskBg: 'rgba(242, 250, 249, 0.93)',
      shadow: '0 16px 38px rgba(30, 46, 48, 0.14)',
    },
    theme: makeMascotTheme('#239E96', 'rgba(232, 250, 248, 0.96)', '#1E2E30'),
    renderVisual: (mood, cls) =>
      renderSpriteVisual(
        {
          idle: '/pets/miku-idle.png',
          curious: '/pets/miku-curious.png',
          happy: '/pets/miku-happy.png',
          turn: '/pets/miku-curious.png',
          listening: '/pets/miku-listening.png',
          disgusted: '/pets/miku-disgusted.png',
          sleeping: '/pets/miku-sleeping.png',
        },
        '初音未来',
        mood,
        cls,
      ),
  },
  makeDragonSkin('silver-dragon-tall', 'GPT龙娘 Ⅰ'),
  makeDragonSkin('silver-dragon-mini', 'GPT龙娘 Ⅱ'),

  // ─── 4. Legacy / Dev Companion Skins ─────────────────────────────────────────
  {
    id: 'pikachu',
    name: '皮卡丘',
    school: 'classic-companion',
    layout: 'mascot',
    motionStyle: 'bouncy',
    badgeIcon: '⚡',
    eatPrefix: '偷偷藏好',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 20.5L7.5 17L6 15.5L11 11.5L9 9.5L19 3.5L21 9.5L14 12.5L15.5 14L10 17.5L11 19L5.5 21.5Z"/></svg>',
    copy: {
      eatPrefix: '偷偷藏好',
      maskHeadline: '皮卡丘偷偷藏进了小窝',
      adHeadline: '皮卡丘顺手藏进了小窝',
      receiptTitle: 'NO.025 皮卡丘 · 小窝藏品条',
    },
    poses: {
      idle: '/pets/pikachu-idle.png',
      curious: '/pets/pikachu-curious.png',
      happy: '/pets/pikachu-happy.png',
      turn: '/pets/pikachu-curious.png',
      listening: '/pets/pikachu-listening.png',
      disgusted: '/pets/pikachu-disgusted.png',
      sleeping: '/pets/pikachu-sleeping.png',
    },
    uiTokens: {
      mode: 'light',
      bg: '#FCFBF6',
      surface: '#FFFFFF',
      surfaceSubtle: '#F7F3E3',
      border: '#EBE3C8',
      text: '#2B2823',
      muted: '#7B756A',
      accent: '#D49617',
      accentSoft: 'rgba(244, 200, 66, 0.22)',
      positive: '#3E9272',
      positiveSoft: 'rgba(62, 146, 114, 0.13)',
      danger: '#E05244',
      dangerSoft: 'rgba(224, 82, 68, 0.12)',
      maskBg: 'rgba(252, 251, 246, 0.93)',
      shadow: '0 16px 38px rgba(43, 40, 35, 0.14)',
    },
    theme: makeMascotTheme('#E05244', 'rgba(247, 217, 105, 0.96)', '#2B2823'),
    renderVisual: (mood, cls) =>
      renderSpriteVisual(
        {
          idle: '/pets/pikachu-idle.png',
          curious: '/pets/pikachu-curious.png',
          happy: '/pets/pikachu-happy.png',
          turn: '/pets/pikachu-curious.png',
          listening: '/pets/pikachu-listening.png',
          disgusted: '/pets/pikachu-disgusted.png',
          sleeping: '/pets/pikachu-sleeping.png',
        },
        '皮卡丘',
        mood,
        cls,
      ),
  },
  {
    id: 'classic',
    name: '星砂光球',
    school: 'ecological-synesthesia',
    layout: 'orb',
    badgeIcon: '⏳',
    eatPrefix: '收进书窝',
    synecdocheSvg:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10M7 20h10M8 4c0 4 4 6 4 8s-4 4-4 8M16 4c0 4-4 6-4 8s4 4 4 8"/></svg>',
    copy: {
      eatPrefix: '收进书窝',
      maskHeadline: '星砂偷偷藏进了小窝',
      adHeadline: '星砂顺手藏进了小窝',
      receiptTitle: '星砂夜读 · 小窝藏品条',
    },
    uiTokens: {
      mode: 'dark',
      bg: '#1C1A22',
      surface: '#25222D',
      surfaceSubtle: '#2F2B38',
      border: '#413B4F',
      text: '#EFEAF6',
      muted: '#9F96B0',
      accent: '#D6A667',
      accentSoft: 'rgba(214, 166, 103, 0.17)',
      positive: '#5BB092',
      positiveSoft: 'rgba(91, 176, 146, 0.15)',
      danger: '#DF6E6E',
      dangerSoft: 'rgba(223, 110, 110, 0.15)',
      maskBg: 'rgba(28, 26, 34, 0.92)',
      shadow: '0 18px 42px rgba(0, 0, 0, 0.45)',
    },
    theme: {
      orbBackground: 'linear-gradient(145deg, #25222D, #1C1A22)',
      orbBorder: '#D6A667',
      orbHoverBorder: '#E5BC84',
      orbEatBorder: '#5BB092',
      orbShadow: '0 10px 26px rgba(0, 0, 0, 0.42)',
      counterBg: '#D6A667',
      counterColor: '#1C1A22',
      bubbleBg: '#25222D',
      bubbleColor: '#EFEAF6',
    },
    renderVisual: renderClassicVisual,
  },
];

export const CUSTOM_PALETTE_PRESETS: Record<
  CustomPalettePresetId,
  { label: string; uiTokens: PetUiTokens; counterBg: string; bubbleBg: string; bubbleColor: string }
> = {
  'warm-paper': {
    label: '暖纸手账',
    uiTokens: {
      mode: 'light',
      bg: '#FAF5EB',
      surface: '#FFFDF9',
      surfaceSubtle: '#F2EAE0',
      border: '#E5D9C3',
      text: '#3A2B20',
      muted: '#8A7563',
      accent: '#B07243',
      accentSoft: 'rgba(176, 114, 67, 0.13)',
      positive: '#3D8B6E',
      positiveSoft: 'rgba(61, 139, 110, 0.12)',
      danger: '#C45147',
      dangerSoft: 'rgba(196, 81, 71, 0.12)',
      maskBg: 'rgba(250, 245, 235, 0.93)',
      shadow: '0 16px 38px rgba(58, 43, 32, 0.16)',
    },
    counterBg: '#B07243',
    bubbleBg: '#FAF5EB',
    bubbleColor: '#3A2B20',
  },
  'cream-stationery': {
    label: '奶油文具',
    uiTokens: {
      mode: 'light',
      bg: '#FCFBF6',
      surface: '#FFFFFF',
      surfaceSubtle: '#F7F3E3',
      border: '#EBE3C8',
      text: '#2B2823',
      muted: '#7B756A',
      accent: '#D49617',
      accentSoft: 'rgba(244, 200, 66, 0.22)',
      positive: '#3E9272',
      positiveSoft: 'rgba(62, 146, 114, 0.13)',
      danger: '#E05244',
      dangerSoft: 'rgba(224, 82, 68, 0.12)',
      maskBg: 'rgba(252, 251, 246, 0.93)',
      shadow: '0 16px 38px rgba(43, 40, 35, 0.14)',
    },
    counterBg: '#D49617',
    bubbleBg: '#F7D969',
    bubbleColor: '#2B2823',
  },
  'frost-paper': {
    label: '冰雾宣纸',
    uiTokens: {
      mode: 'light',
      bg: '#F2F7FA',
      surface: '#FFFFFF',
      surfaceSubtle: '#E6F0F6',
      border: '#CFDDE8',
      text: '#223342',
      muted: '#677E91',
      accent: '#4B82A8',
      accentSoft: 'rgba(75, 130, 168, 0.13)',
      positive: '#368773',
      positiveSoft: 'rgba(54, 135, 115, 0.12)',
      danger: '#BF5555',
      dangerSoft: 'rgba(191, 85, 85, 0.12)',
      maskBg: 'rgba(242, 247, 250, 0.93)',
      shadow: '0 16px 38px rgba(34, 51, 66, 0.14)',
    },
    counterBg: '#4B82A8',
    bubbleBg: '#F2F7FA',
    bubbleColor: '#223342',
  },
  'night-study': {
    label: '深夜书房',
    uiTokens: {
      mode: 'dark',
      bg: '#1C1A22',
      surface: '#25222D',
      surfaceSubtle: '#2F2B38',
      border: '#413B4F',
      text: '#EFEAF6',
      muted: '#9F96B0',
      accent: '#D6A667',
      accentSoft: 'rgba(214, 166, 103, 0.17)',
      positive: '#5BB092',
      positiveSoft: 'rgba(91, 176, 146, 0.15)',
      danger: '#DF6E6E',
      dangerSoft: 'rgba(223, 110, 110, 0.15)',
      maskBg: 'rgba(28, 26, 34, 0.92)',
      shadow: '0 18px 42px rgba(0, 0, 0, 0.45)',
    },
    counterBg: '#D6A667',
    bubbleBg: '#25222D',
    bubbleColor: '#EFEAF6',
  },
};

const CUSTOM_SYNECDOCHE_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.6 5.4 6 .9-4.3 4.2 1 6L12 16.6 6.7 19.5l1-6-4.3-4.2 6-.9L12 3z"/></svg>';

let customSkinRecords: CustomPetSkinRecord[] = [];
let customSkins: PetSkin[] = [];

export function isCustomPetSkinId(id?: string): id is `custom:${string}` {
  return typeof id === 'string' && id.startsWith('custom:');
}

export function buildCustomPetSkin(record: CustomPetSkinRecord): PetSkin {
  const preset = CUSTOM_PALETTE_PRESETS[record.palette] ?? CUSTOM_PALETTE_PRESETS['warm-paper'];
  const safeName = record.name.trim().slice(0, 12) || '我的宠物';
  const poseSet: PetPoseSet = {
    idle: record.poses?.idle || record.imageDataUrl,
    curious: record.poses?.curious,
    happy: record.poses?.happy,
    turn: record.poses?.turn,
    listening: record.poses?.listening,
    disgusted: record.poses?.disgusted,
    sleeping: record.poses?.sleeping,
  };
  return {
    id: record.id,
    name: safeName,
    school: 'custom-workshop',
    layout: 'mascot',
    motionStyle: record.motionStyle ?? 'bouncy',
    badgeIcon: '✦',
    eatPrefix: '偷偷藏好',
    synecdocheSvg: CUSTOM_SYNECDOCHE_SVG,
    copy: {
      eatPrefix: '偷偷藏好',
      maskHeadline: `${safeName}偷偷藏进了小窝`,
      adHeadline: `${safeName}顺手藏进了小窝`,
      receiptTitle: `${safeName} · 小窝藏品条`,
    },
    poses: poseSet,
    uiTokens: preset.uiTokens,
    theme: makeMascotTheme(preset.counterBg, preset.bubbleBg, preset.bubbleColor),
    renderVisual: (mood, cls) => renderSpriteVisual(poseSet, safeName, mood, cls),
  };
}

export function registerCustomPetSkins(records: CustomPetSkinRecord[]): void {
  customSkinRecords = records.filter(
    (r) =>
      r &&
      isCustomPetSkinId(r.id) &&
      typeof r.name === 'string' &&
      typeof r.imageDataUrl === 'string' &&
      r.imageDataUrl.startsWith('data:image/'),
  );
  customSkins = customSkinRecords.map(buildCustomPetSkin);
}

export function getCustomPetSkinRecords(): CustomPetSkinRecord[] {
  return customSkinRecords;
}

export function getAllPetSkins(): PetSkin[] {
  return [...PET_SKINS, ...customSkins];
}

export function getPetSkin(skinId?: string): PetSkin {
  const all = getAllPetSkins();
  return (
    all.find((skin) => skin.id === skinId) ??
    all.find((skin) => skin.id === DEFAULT_PET_SKIN_ID) ??
    PET_SKINS[0]
  );
}
