export type PetMood = 'idle' | 'eating' | 'spitting' | 'listening' | 'disgusted';

export type PetSkinId = 'pikachu' | 'owl-warm' | 'owl-frost' | 'classic';

export type PetLayoutMode = 'mascot' | 'orb';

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

export interface PetSkin {
  id: PetSkinId;
  name: string;
  school: string;
  layout: PetLayoutMode;
  badgeIcon: string;
  eatPrefix: string;
  /** 16x16 unified 1.8px stroke synecdoche SVG motif for stamps, watermarks, and receipts. */
  synecdocheSvg: string;
  copy: PetThemeCopy;
  uiTokens: PetUiTokens;
  theme: PetSkinTheme;
  renderVisual: (mood: PetMood, className?: string) => string;
}

export const DEFAULT_PET_SKIN_ID: PetSkinId = 'pikachu';

let currentActiveSkinId: PetSkinId = DEFAULT_PET_SKIN_ID;

export function setActivePetSkinId(id?: string): PetSkin {
  const skin = getPetSkin(id);
  currentActiveSkinId = skin.id;
  return skin;
}

export function getActivePetSkin(): PetSkin {
  return getPetSkin(currentActiveSkinId);
}

/** Apply all `--at-*` CSS variables from a PetThemePack onto a ShadowRoot host/container. */
export function applySkinUiTokens(target: HTMLElement, skin: PetSkin): void {
  const t = skin.uiTokens;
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
  try {
    if (typeof browser !== 'undefined' && browser.runtime?.getURL) {
      return browser.runtime.getURL(path as '/pets/pikachu.png');
    }
  } catch {
    // Fallback for unit test environment without extension runtime.
  }
  return path;
}

function renderPikachuVisual(mood: PetMood, className = 'pet-face'): string {
  const src = getAssetUrl('/pets/pikachu.png');
  let overlay = '';

  if (mood === 'eating') {
    overlay = `<svg class="mood-svg mood-svg-eat" viewBox="0 0 100 100" fill="none">
      <path d="M12 42 L22 36 L18 46 L27 42" stroke="#FACC15" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M88 40 L78 35 L82 45 L73 41" stroke="#FACC15" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="20" cy="24" r="3" fill="#FEF08A"/>
      <circle cx="82" cy="22" r="2.5" fill="#FEF08A"/>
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
    <img class="pet-sprite" src="${src}" alt="皮卡丘" draggable="false" />
    ${overlay}
  </span>`;
}

function renderOwlVisual(
  palette: { body: string; belly: string; outline: string; blush: string; eye: string },
  mood: PetMood,
  className = 'pet-face',
): string {
  const headTransform =
    mood === 'eating'
      ? 'rotate(-14 50 42)'
      : mood === 'listening'
        ? 'rotate(12 50 42)'
        : mood === 'disgusted'
          ? 'rotate(-8 50 42)'
          : '';
  let eyes = `
    <circle cx="37" cy="43" r="8.5" fill="${palette.eye}"/>
    <circle cx="63" cy="43" r="8.5" fill="${palette.eye}"/>
    <circle cx="34.5" cy="40" r="2.7" fill="#fff"/>
    <circle cx="60.5" cy="40" r="2.7" fill="#fff"/>
    <circle cx="39" cy="45.5" r="1.2" fill="#fff" opacity="0.8"/>
    <circle cx="65" cy="45.5" r="1.2" fill="#fff" opacity="0.8"/>`;

  if (mood === 'eating') {
    eyes = `
      <path d="M30 44 Q37 37 44 44" stroke="${palette.outline}" stroke-width="3" stroke-linecap="round" fill="none"/>
      <path d="M56 44 Q63 37 70 44" stroke="${palette.outline}" stroke-width="3" stroke-linecap="round" fill="none"/>`;
  } else if (mood === 'disgusted') {
    eyes = `
      <path d="M31 40 L43 44 L31 47" stroke="${palette.outline}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <path d="M69 40 L57 44 L69 47" stroke="${palette.outline}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
  } else if (mood === 'spitting') {
    eyes = `
      <circle cx="37" cy="43" r="7" fill="${palette.eye}"/>
      <circle cx="63" cy="43" r="7" fill="${palette.eye}"/>
      <circle cx="35" cy="41" r="2.2" fill="#fff"/>
      <circle cx="61" cy="41" r="2.2" fill="#fff"/>`;
  }

  return `<span class="pet-visual ${className}">
    <svg class="pet-svg" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
      <!-- Small grounded body -->
      <ellipse cx="50" cy="76" rx="20" ry="15" fill="${palette.body}" stroke="${palette.outline}" stroke-width="2.6"/>
      <ellipse cx="50" cy="78" rx="13" ry="11" fill="${palette.belly}"/>
      <path d="M29 72 Q22 77 27 83" stroke="${palette.outline}" stroke-width="2.4" stroke-linecap="round" fill="${palette.body}"/>
      <path d="M71 72 Q78 77 73 83" stroke="${palette.outline}" stroke-width="2.4" stroke-linecap="round" fill="${palette.body}"/>
      <ellipse cx="42" cy="90" rx="5" ry="2.6" fill="${palette.outline}"/>
      <ellipse cx="58" cy="90" rx="5" ry="2.6" fill="${palette.outline}"/>
      <!-- Iconic 65% round owl head (independent head-tilt layer) -->
      <g transform="${headTransform}">
        <circle cx="50" cy="42" r="29" fill="${palette.body}" stroke="${palette.outline}" stroke-width="2.6"/>
        <path d="M25 42 C25 27 38 25 50 32 C62 25 75 27 75 42 C75 56 64 66 50 66 C36 66 25 56 25 42 Z" fill="${palette.belly}"/>
        <ellipse cx="29" cy="51" rx="4.5" ry="2.4" fill="${palette.blush}" opacity="0.7"/>
        <ellipse cx="71" cy="51" rx="4.5" ry="2.4" fill="${palette.blush}" opacity="0.7"/>
        ${eyes}
        <path d="M47 47 L53 47 L50 53 Z" fill="#C48B52" stroke="${palette.outline}" stroke-width="1.6" stroke-linejoin="round"/>
      </g>
    </svg>
  </span>`;
}

function renderClassicVisual(mood: PetMood, className = 'pet-face'): string {
  if (mood === 'eating') {
    return `<span class="pet-visual ${className}">
      <svg class="pet-svg" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M11 16 L16 19 L11 22" stroke="#D6A667" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M29 16 L24 19 L29 22" stroke="#D6A667" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        <ellipse cx="20" cy="27" rx="6.5" ry="5.5" fill="#DF6E6E"/>
        <path d="M15 26 Q20 29 25 26" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>
      </svg>
    </span>`;
  }
  if (mood === 'spitting' || mood === 'disgusted') {
    const color = mood === 'disgusted' ? '#c084fc' : '#fcd34d';
    return `<span class="pet-visual ${className}">
      <svg class="pet-svg" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M11 14 L16 17 L11 20" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M29 14 L24 17 L29 20" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M13 27 Q16.5 23 20 27 Q23.5 31 27 27" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>
      </svg>
    </span>`;
  }
  return `<span class="pet-visual ${className}">
    <svg class="pet-svg" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="14" cy="17" r="3" fill="#D6A667"/>
      <circle cx="26" cy="17" r="3" fill="#D6A667"/>
      <circle cx="15" cy="16" r="1" fill="#fff"/>
      <circle cx="27" cy="16" r="1" fill="#fff"/>
      <path d="M15 25 Q20 29 25 25" stroke="#D6A667" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
  </span>`;
}

export const PET_SKINS: readonly PetSkin[] = [
  {
    id: 'pikachu',
    name: '皮卡丘',
    school: 'classic-companion',
    layout: 'mascot',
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
    theme: {
      orbBackground: 'transparent',
      orbBorder: 'transparent',
      orbHoverBorder: 'transparent',
      orbEatBorder: 'transparent',
      orbShadow: 'none',
      counterBg: '#E05244',
      counterColor: '#FFFFFF',
      bubbleBg: 'rgba(247, 217, 105, 0.96)',
      bubbleColor: '#2B2823',
    },
    renderVisual: renderPikachuVisual,
  },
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
    theme: {
      orbBackground: 'transparent',
      orbBorder: 'transparent',
      orbHoverBorder: 'transparent',
      orbEatBorder: 'transparent',
      orbShadow: 'none',
      counterBg: '#B07243',
      counterColor: '#FFFDF9',
      bubbleBg: '#FAF5EB',
      bubbleColor: '#3A2B20',
    },
    renderVisual: (mood, cls) =>
      renderOwlVisual(
        { body: '#D9A77A', belly: '#FAF1E4', outline: '#5A3E2B', blush: '#E59888', eye: '#2C1D15' },
        mood,
        cls,
      ),
  },
  {
    id: 'owl-frost',
    name: '霜眠鸮',
    school: 'ecological-synesthesia',
    layout: 'mascot',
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
    theme: {
      orbBackground: 'transparent',
      orbBorder: 'transparent',
      orbHoverBorder: 'transparent',
      orbEatBorder: 'transparent',
      orbShadow: 'none',
      counterBg: '#4B82A8',
      counterColor: '#FFFFFF',
      bubbleBg: '#F2F7FA',
      bubbleColor: '#223342',
    },
    renderVisual: (mood, cls) =>
      renderOwlVisual(
        { body: '#EBF3F8', belly: '#FFFFFF', outline: '#3B556B', blush: '#B8D4E8', eye: '#26425A' },
        mood,
        cls,
      ),
  },
  {
    id: 'classic',
    name: '星砂夜读',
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
      accentSoft: 'rgba(214, 166, 103, 0.16)',
      positive: '#5BB092',
      positiveSoft: 'rgba(91, 176, 146, 0.15)',
      danger: '#DF6E6E',
      dangerSoft: 'rgba(223, 110, 110, 0.15)',
      maskBg: 'rgba(28, 26, 34, 0.91)',
      shadow: '0 18px 42px rgba(0, 0, 0, 0.5)',
    },
    theme: {
      orbBackground: 'radial-gradient(circle at 30% 25%, #2f2b38, #1c1a22 75%)',
      orbBorder: 'rgba(214, 166, 103, 0.5)',
      orbHoverBorder: 'rgba(214, 166, 103, 0.9)',
      orbEatBorder: '#D6A667',
      orbShadow: '0 10px 26px rgba(0, 0, 0, 0.45)',
      counterBg: '#D6A667',
      counterColor: '#1C1A22',
      bubbleBg: '#25222D',
      bubbleColor: '#EFEAF6',
    },
    renderVisual: renderClassicVisual,
  },
];

export function isPetSkinId(value: unknown): value is PetSkinId {
  return typeof value === 'string' && PET_SKINS.some((skin) => skin.id === value);
}

export function getPetSkin(id?: string): PetSkin {
  return PET_SKINS.find((skin) => skin.id === id) ?? PET_SKINS[0];
}
