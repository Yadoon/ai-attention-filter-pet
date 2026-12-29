import { DEFAULT_FILTER_CONFIG, type FilterConfig, type Platform } from '@/types/item';
import {
  GITHUB_RELEASES_URL,
  type ActiveUpdateBanner,
} from '@/engine/update-notice';
import type {
  ExportDataResponse,
  ImportDataResponse,
  ListNegativeVectorsResponse,
  NegativeVectorSummary,
  PetDataBackup,
  PetStatus,
  RecentEatenEntry,
  SyncNowResponse,
  UpdateNoticeResponse,
} from '@/types/messages';
import {
  CUSTOM_PALETTE_PRESETS,
  DEFAULT_PET_SKIN_ID,
  PET_SKINS,
  applySkinUiTokens,
  getAllPetSkins,
  getCustomPetSkinRecords,
  getPetSkin,
  isCustomPetSkinId,
  preloadSkinPoses,
  setActivePetSkinId,
  type CustomPalettePresetId,
  type CustomPetSkinRecord,
  type PetMood,
  type PetMotionStyle,
  type PetPoseSet,
  type PetSkin,
  type PetSkinId,
} from '@/ui/pet-skins';

export interface FloatingPetOptions {
  platform?: Platform;
  hideHomeQuickCapture?: boolean;
  onConfigPatch: (patch: Partial<FilterConfig>, rescan?: boolean) => void;
  onSkinChange: (skinId: PetSkinId) => void;
  onSyncNativeDislikeChange: (enabled: boolean) => void;
  onAddRule: (kind: 'keyword' | 'author_block', value: string) => Promise<void>;
  onRemoveRule: (id: number) => Promise<void>;
  onRemoveVector: (id: string) => Promise<void>;
  onListNegativeVectors?: (params: {
    query?: string;
    sort?: 'recent' | 'hits';
    offset?: number;
    limit?: number;
  }) => Promise<ListNegativeVectorsResponse>;
  onPurgeRetiredVectors: () => Promise<void>;
  onRestoreVector: (id: string) => Promise<void>;
  onRestoreStashedItem: (entry: RecentEatenEntry) => Promise<void>;
  onSaveCustomSkin: (record: CustomPetSkinRecord) => Promise<void>;
  onDeleteCustomSkin: (id: `custom:${string}`) => Promise<void>;
  onCaptureBgm: (
    severity: 'block' | 'penalty',
    onProgress: (pct: number) => void,
  ) => Promise<{ ok: boolean; message: string }>;
  onRemoveBgm: (id: string) => Promise<void>;
  onSetBgmSeverity?: (id: string, severity: 'block' | 'penalty') => Promise<void>;
  onCaptureVoiceprint?: (
    severity: 'block' | 'penalty',
    onProgress: (pct: number) => void,
  ) => Promise<{ ok: boolean; message: string }>;
  onSetVoiceprintSeverity?: (id: string, severity: 'block' | 'penalty' | 'off') => Promise<void>;
  onRemoveVoiceprint?: (id: string) => Promise<void>;
  onRequestRefreshStatus: () => void;
  onExportData: () => Promise<ExportDataResponse>;
  onImportData: (data: PetDataBackup) => Promise<ImportDataResponse>;
  onSyncNow: (direction?: 'both' | 'pull') => Promise<SyncNowResponse>;
}

const HOST_ID = 'afp-floating-pet-host';

const STYLES = `
  :host {
    all: initial;
    position: fixed;
    right: 24px;
    bottom: 24px;
    z-index: 2147483646;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: var(--at-text, #3A2B20);
  }

  * {
    box-sizing: border-box;
  }

  .wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 12px;
  }

  /* Expandable Hand-Journal Drawer */
  .drawer {
    position: absolute;
    right: 0;
    bottom: calc(100% + 12px);
    width: 326px;
    max-width: calc(100vw - 24px);
    max-height: min(76vh, 620px);
    overflow-y: auto;
    border-radius: 18px;
    background: var(--at-bg, #FAF5EB);
    color: var(--at-text, #3A2B20);
    border: 1px solid var(--at-border, #E5D9C3);
    box-shadow: var(--at-shadow, 0 16px 38px rgba(58, 43, 32, 0.16));
    padding: 14px;
    display: none;
    flex-direction: column;
    gap: 11px;
    transform-origin: bottom right;
    animation: drawerIn 160ms ease-out;
  }

  .wrap.anchor-left .drawer {
    left: 0;
    right: auto;
    transform-origin: bottom left;
  }

  .wrap.anchor-top .drawer {
    top: calc(100% + 12px);
    bottom: auto;
    transform-origin: top right;
  }

  .wrap.anchor-left.anchor-top .drawer {
    transform-origin: top left;
  }

  .drawer.open {
    display: flex;
  }

  /* Quick hover dock right beside the pet — shown ONLY on video playback pages/modals */
  .pet-quick-dock {
    position: absolute;
    right: 0;
    bottom: calc(100% + 6px);
    display: none;
    flex-direction: column;
    gap: 5px;
    padding: 7px 9px;
    border-radius: 14px;
    background: var(--at-bg, #FAF5EB);
    border: 1px solid var(--at-border, #E5D9C3);
    box-shadow: 0 8px 22px rgba(58, 43, 32, 0.18);
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transform: translateY(4px) scale(0.96);
    transition: opacity 160ms ease, transform 160ms ease;
    z-index: 3;
  }

  .pet-quick-dock.has-target,
  .pet-quick-dock.is-listening {
    display: flex;
  }

  .pet-quick-dock:not(.has-target) .pet-dock-actions {
    display: none;
  }

  .pet-dock-target {
    font-size: 10px;
    color: var(--at-muted, #857462);
    max-width: 210px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.3;
  }

  .pet-eq {
    display: none;
    align-items: flex-end;
    gap: 3px;
    height: 22px;
    padding: 3px 6px;
    border-radius: 8px;
    background: var(--at-surface, #FFFDF8);
    border: 1px solid var(--at-border, #E5D9C3);
  }

  .pet-quick-dock.is-listening .pet-eq {
    display: flex;
  }

  .pet-eq-bar {
    flex: 1;
    min-width: 4px;
    height: 18%;
    border-radius: 999px;
    background: linear-gradient(180deg, var(--at-accent, #C27B3A), var(--at-positive, #6E8F6A));
    transition: height 85ms ease-out;
  }

  .listen-pill {
    position: absolute;
    left: 50%;
    bottom: -7px;
    transform: translateX(-50%);
    display: none;
    align-items: center;
    gap: 4px;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--at-bg, #FAF5EB);
    border: 1px solid var(--at-accent, #C27B3A);
    color: var(--at-accent, #C27B3A);
    font-size: 10px;
    font-weight: 700;
    line-height: 15px;
    white-space: nowrap;
    box-shadow: 0 2px 8px rgba(58, 43, 32, 0.2);
    pointer-events: none;
    z-index: 4;
  }

  .pet-btn.listening .listen-pill {
    display: inline-flex;
  }

  .listen-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--at-accent, #C27B3A);
    animation: listenPulse 1s ease-in-out infinite;
  }

  @keyframes listenPulse {
    0%, 100% { opacity: 0.35; transform: scale(0.8); }
    50% { opacity: 1; transform: scale(1.15); }
  }

  .pet-dock-actions {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .wrap.anchor-left .pet-quick-dock {
    left: 0;
    right: auto;
  }

  .wrap.anchor-top .pet-quick-dock {
    top: calc(100% + 4px);
    bottom: auto;
  }

  .wrap:hover .pet-quick-dock,
  .pet-quick-dock.busy,
  .pet-quick-dock.flash {
    opacity: 1;
    pointer-events: auto;
    transform: translateY(0) scale(1);
  }

  .drawer.open ~ .pet-quick-dock {
    opacity: 0 !important;
    pointer-events: none !important;
  }

  .pet-dock-btn {
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-surface, #FFFDF8);
    color: var(--at-text, #3A2B20);
    border-radius: 999px;
    padding: 4px 9px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    line-height: 1.2;
    transition: transform 120ms ease, background 120ms ease;
  }

  .pet-dock-btn:hover:not(:disabled) {
    transform: translateY(-1px);
  }

  .pet-dock-btn.danger {
    border-color: var(--at-danger, #C25343);
    color: var(--at-danger, #C25343);
  }

  .pet-dock-btn.accent {
    border-color: var(--at-accent, #C27B3A);
    color: var(--at-accent, #C27B3A);
  }

  .pet-dock-btn:disabled {
    opacity: 0.65;
    cursor: wait;
  }

  .drawer[data-platform="xiaohongshu"] [data-only-platform="bilibili"],
  .drawer[data-platform="douyin"] [data-only-platform="bilibili"] {
    display: none !important;
  }

  @keyframes drawerIn {
    from { opacity: 0; transform: translateY(8px) scale(0.96); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }

  .drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .brand-stamp {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .stamp-circle {
    width: 26px;
    height: 26px;
    border-radius: 999px;
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.13));
    border: 1px solid var(--at-accent, #B07243);
    color: var(--at-accent, #B07243);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .drawer-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--at-text, #3A2B20);
  }

  .badge {
    font-size: 10px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--at-positive, #3D8B6E);
    background: var(--at-positive-soft, rgba(61, 139, 110, 0.12));
    color: var(--at-positive, #3D8B6E);
  }

  .badge.degraded {
    border-color: var(--at-accent, #B07243);
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.13));
    color: var(--at-accent, #B07243);
  }

  .tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    background: var(--at-surface-subtle, #F2EAE0);
    border: 1px solid var(--at-border, #E5D9C3);
    border-radius: 10px;
    padding: 3px;
    gap: 3px;
  }

  .tab-btn {
    border: none;
    background: transparent;
    color: var(--at-muted, #8A7563);
    font-size: 12px;
    font-weight: 600;
    padding: 5px 0;
    border-radius: 7px;
    cursor: pointer;
    transition: all 140ms ease;
  }

  .tab-btn.active {
    background: var(--at-surface, #FFFDF9);
    color: var(--at-text, #3A2B20);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }

  .tab-pane {
    display: none;
    flex-direction: column;
    gap: 10px;
  }

  .tab-pane.active {
    display: flex;
  }

  .update-banner {
    display: none;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 11px;
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.12));
    border: 1px solid var(--at-border, #E5D9C3);
    color: var(--at-text, #3A2B20);
    font-size: 11px;
    line-height: 1.45;
  }

  .update-banner.visible {
    display: flex;
  }

  .update-banner-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }

  .update-banner-title {
    font-weight: 700;
    color: var(--at-text, #3A2B20);
  }

  .update-banner-sub {
    font-size: 10px;
    color: var(--at-muted, #8A7563);
  }

  .update-banner-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .update-banner-link {
    color: var(--at-accent, #B07243);
    font-weight: 700;
    font-size: 11px;
    text-decoration: none;
    border-bottom: 1px dashed var(--at-accent, #B07243);
    white-space: nowrap;
  }

  .update-banner-link:hover {
    opacity: 0.85;
  }

  .update-banner-close {
    border: none;
    background: transparent;
    color: var(--at-muted, #8A7563);
    font-size: 14px;
    line-height: 1;
    padding: 0 2px;
    cursor: pointer;
  }

  .update-banner-close:hover {
    color: var(--at-text, #3A2B20);
  }

  .version-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 6px;
    border-top: 1px dashed var(--at-border, #E5D9C3);
    font-size: 10px;
    color: var(--at-muted, #8A7563);
  }

  .version-footer a {
    color: var(--at-accent, #B07243);
    text-decoration: none;
  }

  .version-footer a:hover {
    text-decoration: underline;
  }

  .stats-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }

  .stat-card {
    background: var(--at-surface, #FFFDF9);
    border: 1px solid var(--at-border, #E5D9C3);
    border-radius: 11px;
    padding: 8px 6px;
    text-align: center;
  }

  .stat-num {
    font-size: 17px;
    font-weight: 800;
    line-height: 1.2;
  }

  .stat-num.sky { color: var(--at-accent, #B07243); }
  .stat-num.rose { color: var(--at-danger, #C45147); }
  .stat-num.emerald { color: var(--at-positive, #3D8B6E); }

  .stat-label {
    font-size: 11px;
    color: var(--at-muted, #8A7563);
    margin-top: 2px;
  }

  .section-title {
    font-size: 11px;
    font-weight: 700;
    color: var(--at-muted, #8A7563);
    margin-bottom: 6px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .cloud {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--at-danger-soft, rgba(196, 81, 71, 0.12));
    border: 1px solid var(--at-danger, #C45147);
    color: var(--at-danger, #C45147);
  }

  .empty-hint {
    font-size: 11px;
    color: var(--at-muted, #8A7563);
  }

  .recent-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 156px;
    overflow-y: auto;
  }

  .recent-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    background: var(--at-surface, #FFFDF9);
    border: 1px solid var(--at-border, #E5D9C3);
    border-radius: 9px;
    padding: 6px 8px;
    font-size: 11px;
  }

  .recent-main {
    min-width: 0;
    flex: 1;
  }

  .recent-title,
  .recent-link {
    display: block;
    color: var(--at-text, #3A2B20);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .recent-link:hover {
    color: var(--at-accent, #B07243);
    text-decoration: underline;
  }

  .recent-reason {
    color: var(--at-muted, #8A7563);
    font-size: 10px;
    margin-top: 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .stash-restore-btn {
    flex-shrink: 0;
    padding: 3px 7px;
    border-radius: 7px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-surface-subtle, #F2EAE0);
    color: var(--at-text, #3A2B20);
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
  }

  .stash-restore-btn:hover {
    border-color: var(--at-accent, #B07243);
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.13));
    color: var(--at-accent, #B07243);
  }

  .growth-card {
    background: var(--at-surface, #FFFDF9);
    border: 1px solid var(--at-border, #E5D9C3);
    border-radius: 12px;
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .growth-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
  }

  .growth-lv {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-weight: 700;
    color: var(--at-text, #3A2B20);
  }

  .growth-lv-pill {
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.14));
    border: 1px solid var(--at-accent, #B07243);
    color: var(--at-accent, #B07243);
    font-size: 10px;
    font-weight: 800;
  }

  .growth-meta {
    font-size: 10px;
    color: var(--at-muted, #8A7563);
  }

  .growth-bar {
    height: 5px;
    border-radius: 999px;
    background: var(--at-surface-subtle, #F2EAE0);
    overflow: hidden;
  }

  .growth-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--at-accent, #B07243);
    transition: width 320ms ease;
  }

  .evo-grid {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
  }

  .evo-badge {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 4px 2px;
    border-radius: 9px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-surface-subtle, #F2EAE0);
    color: var(--at-muted, #8A7563);
    font-size: 9px;
    font-weight: 600;
    cursor: pointer;
    transition: transform 120ms ease, border-color 140ms ease, opacity 140ms ease;
  }

  .evo-badge:hover {
    transform: translateY(-1px);
    border-color: var(--at-accent, #B07243);
  }

  .evo-badge.unlocked {
    background: var(--at-surface, #FFFDF9);
    border-color: var(--at-accent, #B07243);
    color: var(--at-text, #3A2B20);
  }

  .evo-badge:not(.unlocked) .evo-thumb {
    filter: grayscale(0.8) opacity(0.52);
  }

  .evo-thumb {
    width: 24px;
    height: 24px;
    flex-shrink: 0;
  }
    margin-top: 2px;
  }

  .slider-box {
    background: var(--at-surface, #FFFDF9);
    border: 1px solid var(--at-border, #E5D9C3);
    border-radius: 11px;
    padding: 9px 11px;
  }

  .slider-box input[type="range"] {
    width: 100%;
    accent-color: var(--at-accent, #B07243);
    cursor: pointer;
  }

  .skin-picker {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    max-height: 218px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .skin-btn {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 7px 4px;
    border-radius: 10px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-surface, #FFFDF9);
    color: var(--at-text, #3A2B20);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 140ms ease, background 140ms ease, transform 120ms ease;
  }

  .skin-del-btn {
    position: absolute;
    top: 2px;
    right: 3px;
    width: 15px;
    height: 15px;
    border-radius: 999px;
    border: none;
    background: var(--at-danger-soft, rgba(196, 81, 71, 0.14));
    color: var(--at-danger, #C45147);
    font-size: 10px;
    line-height: 15px;
    padding: 0;
    cursor: pointer;
    display: grid;
    place-items: center;
  }

  .custom-pet-bar {
    display: flex;
    gap: 6px;
    margin-top: 7px;
  }

  .custom-pet-editor {
    margin-top: 7px;
    padding: 9px;
    border-radius: 10px;
    border: 1px dashed var(--at-accent, #B07243);
    background: var(--at-surface, #FFFDF9);
    display: none;
    flex-direction: column;
    gap: 7px;
  }

  .custom-pet-editor.open {
    display: flex;
  }

  .custom-pet-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .custom-pet-preview {
    width: 46px;
    height: 46px;
    border-radius: 10px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-surface-subtle, #F2EAE0);
    object-fit: contain;
    flex-shrink: 0;
  }

  .custom-pet-select {
    flex: 1;
    padding: 4px 6px;
    border-radius: 7px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-surface, #FFFDF9);
    color: var(--at-text, #3A2B20);
    font-size: 11px;
  }

  .skin-btn:hover {
    border-color: var(--at-accent, #B07243);
    transform: translateY(-1px);
  }

  .skin-btn.active {
    border-color: var(--at-accent, #B07243);
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.13));
    color: var(--at-accent, #B07243);
  }

  .skin-thumb {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
  }

  .backup-row {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }

  .backup-btn {
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-surface, #FFFDF9);
    color: var(--at-text, #3A2B20);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 140ms ease, background 140ms ease;
  }

  .backup-btn:hover {
    border-color: var(--at-accent, #B07243);
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.13));
  }

  .backup-msg {
    font-size: 11px;
    color: var(--at-positive, #3D8B6E);
    margin-top: 5px;
    min-height: 15px;
  }

  .backup-msg.error {
    color: var(--at-danger, #C45147);
  }

  .rule-form {
    display: flex;
    gap: 6px;
    margin-bottom: 6px;
  }

  .rule-input {
    flex: 1;
    min-width: 0;
    padding: 5px 8px;
    border-radius: 8px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-surface, #FFFDF9);
    color: var(--at-text, #3A2B20);
    font-size: 11px;
    outline: none;
  }

  .rule-input:focus {
    border-color: var(--at-accent, #B07243);
  }

  .rule-add-btn {
    padding: 5px 10px;
    border-radius: 8px;
    border: 1px solid var(--at-accent, #B07243);
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.13));
    color: var(--at-accent, #B07243);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }

  .rule-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.13));
    border: 1px solid var(--at-accent, #B07243);
    color: var(--at-accent, #B07243);
  }

  .pos-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--at-positive-soft, rgba(61, 139, 110, 0.12));
    border: 1px solid var(--at-positive, #3D8B6E);
    color: var(--at-positive, #3D8B6E);
    max-width: 100%;
  }

  .pos-chip span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rule-del {
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
    padding: 0 2px;
    font-size: 12px;
    line-height: 1;
    opacity: 0.8;
  }

  .rule-del:hover {
    opacity: 1;
    color: #fff;
  }

  .toggle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    background: var(--at-surface, #FFFDF9);
    border: 1px solid var(--at-border, #E5D9C3);
    border-radius: 10px;
    padding: 7px 10px;
    font-size: 11px;
    color: var(--at-text, #3A2B20);
    cursor: pointer;
  }

  .toggle-row input[type="checkbox"] {
    accent-color: var(--at-accent, #B07243);
    width: 14px;
    height: 14px;
    cursor: pointer;
    flex-shrink: 0;
  }

  /* Floating Pet Button (Orb or Free-standing Mascot) */
  .pet-btn {
    position: relative;
    width: calc(58px * var(--pet-scale, 1.2));
    height: calc(58px * var(--pet-scale, 1.2));
    border-radius: 50%;
    border: 1.5px solid var(--orb-border, rgba(56, 189, 248, 0.45));
    background: var(--orb-bg, radial-gradient(circle at 30% 25%, #1e293b, #0f172a 75%));
    box-shadow: var(--orb-shadow, 0 10px 26px rgba(2, 6, 23, 0.5));
    cursor: grab;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    user-select: none;
    touch-action: none;
    transition: transform 160ms ease, border-color 160ms ease, background 200ms ease;
    animation: petFloat 3.4s ease-in-out infinite;
  }

  .pet-btn.dragging {
    cursor: grabbing;
    animation: none;
  }

  .pet-btn:hover {
    transform: scale(1.07);
    border-color: var(--orb-hover-border, rgba(125, 211, 252, 0.85));
  }

  .pet-btn.layout-mascot {
    width: calc(96px * var(--pet-scale, 1.2));
    height: calc(100px * var(--pet-scale, 1.2));
    border-radius: 0;
    border: none;
    background: transparent;
    box-shadow: none;
    overflow: visible;
    animation: mascotIdle 3.2s ease-in-out infinite;
    filter: drop-shadow(0 6px 10px rgba(15, 23, 42, 0.35));
  }

  .pet-btn.layout-mascot:hover {
    transform: translateY(-3px) scale(1.06);
  }

  .pet-btn.eating {
    animation: petChomp 520ms cubic-bezier(0.34, 1.56, 0.64, 1);
    border-color: var(--orb-eat-border, #38bdf8);
  }

  .pet-btn.layout-mascot.eating {
    animation: mascotHop 560ms cubic-bezier(0.34, 1.56, 0.64, 1);
  }

  .pet-btn.spitting {
    animation: petSpit 420ms ease-in-out;
    border-color: #fbbf24;
  }

  .pet-btn.listening {
    animation: mascotListen 900ms ease-in-out infinite;
    filter: drop-shadow(0 0 10px rgba(168, 85, 247, 0.55));
  }

  .pet-btn.disgusted {
    animation: mascotCringe 460ms ease-in-out infinite;
    filter: drop-shadow(0 0 12px rgba(100, 116, 139, 0.75)) saturate(0.45) hue-rotate(-16deg) brightness(0.92);
  }

  .pet-btn.layout-mascot.motion-floaty {
    animation: mascotFloaty 3.2s ease-in-out infinite;
  }

  .pet-btn.layout-mascot.motion-calm {
    animation: mascotCalm 4.6s ease-in-out infinite;
  }

  .pet-btn.curious {
    animation: mascotCurious 360ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
  }

  .pet-btn.happy {
    animation: mascotHappy 620ms cubic-bezier(0.34, 1.56, 0.64, 1);
  }

  .pet-btn.turn {
    animation: mascotTurn 420ms cubic-bezier(0.34, 1.4, 0.64, 1);
  }

  .pet-btn.sleeping {
    animation: mascotSleep 3.4s ease-in-out infinite;
    filter: brightness(0.96);
  }

  .pet-btn.dragging {
    animation: none !important;
    transform: rotate(var(--drag-tilt, 0deg)) scale(1.06) !important;
    transition: transform 80ms ease-out;
  }

  @keyframes mascotFloaty {
    0%, 100% { transform: translateY(0) rotate(-1deg); }
    50% { transform: translateY(-6px) rotate(1.5deg); }
  }

  @keyframes mascotCalm {
    0%, 100% { transform: scale(1, 1); }
    50% { transform: scale(1.02, 0.985); }
  }

  @keyframes mascotCurious {
    0% { transform: scale(0.96, 1.04) rotate(0deg); }
    60% { transform: translateY(-3px) scale(1.04, 0.98) rotate(-5deg); }
    100% { transform: translateY(-2px) scale(1.02, 1.02) rotate(-3deg); }
  }

  @keyframes mascotHappy {
    0% { transform: scale(1, 1); }
    24% { transform: translateY(3px) scale(1.12, 0.88); }
    52% { transform: translateY(-10px) scale(0.95, 1.08); }
    78% { transform: translateY(1px) scale(1.04, 0.96); }
    100% { transform: translateY(0) scale(1, 1); }
  }

  @keyframes mascotTurn {
    0% { transform: scale(0.95, 1.04); }
    50% { transform: translateY(-2px) scale(1.03, 0.98); }
    100% { transform: translateY(0) scale(1, 1); }
  }

  @keyframes mascotSleep {
    0%, 100% { transform: translateY(2px) scale(1.04, 0.94); }
    50% { transform: translateY(3px) scale(1.07, 0.91); }
  }

  .mood-svg-happy .heart-1 {
    animation: heartRise 1.3s ease-out forwards;
  }

  .mood-svg-happy .heart-2 {
    animation: heartRise 1.3s ease-out 160ms forwards;
  }

  .mood-svg-sleep .zzz-1 {
    animation: zzzDrift 2.4s ease-in-out infinite;
  }

  .mood-svg-sleep .zzz-2 {
    animation: zzzDrift 2.4s ease-in-out 700ms infinite;
  }

  @keyframes heartRise {
    0% { opacity: 0; transform: translateY(8px) scale(0.6); }
    25% { opacity: 1; transform: translateY(0) scale(1.08); }
    100% { opacity: 0; transform: translateY(-16px) scale(0.92); }
  }

  @keyframes zzzDrift {
    0%, 100% { opacity: 0.25; transform: translate(0, 4px) scale(0.9); }
    50% { opacity: 0.95; transform: translate(3px, -5px) scale(1.05); }
  }

  @keyframes mascotListen {
    0%, 100% { transform: translateY(0) rotate(-3deg); }
    50% { transform: translateY(-4px) rotate(4deg); }
  }

  @keyframes mascotCringe {
    0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1); }
    20% { transform: translate(-5px, 3px) rotate(-11deg) scale(0.93, 1.05); }
    45% { transform: translate(5px, 2px) rotate(9deg) scale(1.04, 0.92); }
    70% { transform: translate(-4px, 3px) rotate(-8deg) scale(0.95, 1.03); }
  }

  @keyframes petFloat {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(-4px); }
  }

  @keyframes mascotIdle {
    0%, 100% { transform: translateY(0) scale(1, 1); }
    50% { transform: translateY(-3px) scale(1.02, 0.985); }
  }

  @keyframes mascotHop {
    0% { transform: translateY(0) scale(1, 1); }
    24% { transform: translateY(3px) scale(1.12, 0.88); }
    52% { transform: translateY(-14px) scale(0.95, 1.08); }
    78% { transform: translateY(1px) scale(1.05, 0.96); }
    100% { transform: translateY(0) scale(1, 1); }
  }

  @keyframes pikaTailWag {
    0%, 100% { transform: rotate(0deg); }
    35% { transform: rotate(9deg); }
    70% { transform: rotate(-6deg); }
  }

  @keyframes pikaEarTwitch {
    0%, 86%, 100% { transform: rotate(0deg); }
    91% { transform: rotate(-7deg); }
    95% { transform: rotate(4deg); }
  }

  .pika-tail {
    transform-origin: 70px 86px;
    animation: pikaTailWag 2.1s ease-in-out infinite;
  }

  .pika-ear-l {
    transform-origin: 34px 33px;
    animation: pikaEarTwitch 5.2s ease-in-out infinite;
  }

  .pika-ear-r {
    transform-origin: 62px 33px;
    animation: pikaEarTwitch 5.2s ease-in-out 0.35s infinite;
  }

  @keyframes petChomp {
    0% { transform: scale(1); }
    28% { transform: scale(1.24, 0.86); }
    55% { transform: scale(0.92, 1.15); }
    78% { transform: scale(1.08, 0.96); }
    100% { transform: scale(1); }
  }

  @keyframes petSpit {
    0%, 100% { transform: translateX(0); }
    25% { transform: translateX(-5px) rotate(-6deg); }
    65% { transform: translateX(5px) rotate(6deg); }
  }

  .pet-visual {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .pet-sprite,
  .pet-svg {
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
    user-select: none;
  }

  .mood-svg {
    position: absolute;
    inset: -8px;
    width: calc(100% + 16px);
    height: calc(100% + 16px);
    pointer-events: none;
    overflow: visible;
  }

  .mood-svg-eat {
    animation: sparkFlash 520ms ease-out forwards;
  }

  .mood-svg-spit {
    animation: sweatDrop 600ms ease-out forwards;
  }

  .mood-svg-listen .wave-1 {
    animation: wavePulse 900ms ease-in-out infinite;
  }

  .mood-svg-listen .wave-2 {
    animation: wavePulse 900ms ease-in-out 220ms infinite;
  }

  .neg-bank-box {
    background: var(--at-surface, #FFFDF8);
    border: 1px solid var(--at-border, #E5D9C3);
    border-radius: 10px;
    padding: 7px 10px;
  }

  .neg-bank-head {
    width: 100%;
    border: none;
    background: transparent;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 600;
    color: var(--at-text, #3A2F26);
    cursor: pointer;
  }

  .neg-bank-head-sub {
    font-size: 11px;
    font-weight: 400;
    color: var(--at-muted, #857462);
  }

  .neg-bank-body {
    margin-top: 8px;
    display: none;
    flex-direction: column;
    gap: 6px;
  }

  .neg-bank-body.open {
    display: flex;
  }

  .neg-bank-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .neg-bank-search {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-bg, #FAF5EB);
    color: var(--at-text, #3A2F26);
    font-size: 11px;
    outline: none;
  }

  .neg-bank-search:focus {
    border-color: var(--at-accent, #C27B3A);
  }

  .neg-bank-sort {
    display: inline-flex;
    gap: 2px;
    flex-shrink: 0;
  }

  .neg-bank-sort-btn {
    border: 1px solid transparent;
    background: transparent;
    color: var(--at-muted, #857462);
    font-size: 10px;
    padding: 3px 6px;
    border-radius: 6px;
    cursor: pointer;
  }

  .neg-bank-sort-btn.active {
    border-color: var(--at-border, #E5D9C3);
    background: var(--at-accent-soft, rgba(194, 123, 58, 0.14));
    color: var(--at-accent, #C27B3A);
    font-weight: 600;
  }

  .neg-bank-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 200px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .neg-bank-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 4px 8px;
    border-radius: 7px;
    border: 1px solid var(--at-border, #E5D9C3);
    background: var(--at-bg, #FAF5EB);
    font-size: 11px;
    color: var(--at-text, #3A2F26);
  }

  .neg-bank-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .neg-bank-meta {
    flex-shrink: 0;
    font-size: 10px;
    color: var(--at-muted, #857462);
  }

  .neg-bank-del {
    flex-shrink: 0;
    border: none;
    background: transparent;
    color: var(--at-muted, #857462);
    font-size: 13px;
    line-height: 1;
    padding: 0 3px;
    cursor: pointer;
  }

  .neg-bank-del:hover {
    color: var(--at-danger, #C85A54);
  }

  .neg-bank-more {
    border: 1px dashed var(--at-border, #E5D9C3);
    background: transparent;
    color: var(--at-muted, #857462);
    font-size: 11px;
    padding: 4px 8px;
    border-radius: 7px;
    cursor: pointer;
  }

  .neg-bank-more:hover {
    border-color: var(--at-accent, #C27B3A);
    color: var(--at-accent, #C27B3A);
  }

  .mood-svg-listen .note-float {
    animation: noteBob 900ms ease-in-out infinite;
  }

  .mood-svg-disgust .gloom-lines {
    animation: gloomSlide 600ms ease-in-out infinite alternate;
  }

  .mood-svg-disgust .anger-mark {
    transform-origin: 81px 20px;
    animation: angerThrob 420ms ease-in-out infinite;
  }

  .mood-svg-disgust .noise-wave {
    animation: noiseJitter 260ms linear infinite;
  }

  @keyframes sparkFlash {
    0% { opacity: 0; transform: scale(0.75); }
    30% { opacity: 1; transform: scale(1.12); }
    100% { opacity: 0; transform: scale(1.22); }
  }

  @keyframes sweatDrop {
    0% { opacity: 0; transform: translateY(-4px); }
    35% { opacity: 1; transform: translateY(2px); }
    100% { opacity: 0; transform: translateY(10px); }
  }

  @keyframes wavePulse {
    0%, 100% { opacity: 0.35; transform: scale(0.94); }
    50% { opacity: 1; transform: scale(1.06); }
  }

  @keyframes noteBob {
    0%, 100% { transform: translateY(0) rotate(-4deg); }
    50% { transform: translateY(-5px) rotate(5deg); }
  }

  @keyframes gloomSlide {
    0% { opacity: 0.6; transform: translateY(-2px); }
    100% { opacity: 1; transform: translateY(4px); }
  }

  @keyframes angerThrob {
    0%, 100% { transform: scale(0.9); }
    50% { transform: scale(1.18); }
  }

  @keyframes noiseJitter {
    0%, 100% { transform: translate(0, 0); }
    33% { transform: translate(-2px, 1px); }
    66% { transform: translate(2px, -1px); }
  }

  .pet-face {
    width: calc(36px * var(--pet-scale, 1.2));
    height: calc(36px * var(--pet-scale, 1.2));
    pointer-events: none;
  }

  .pet-btn.layout-mascot .pet-face {
    width: 100%;
    height: 100%;
  }

  .pet-btn.layout-mascot .pet-sprite {
    filter: drop-shadow(0 5px 9px rgba(42, 28, 18, 0.24));
    transition: transform 120ms ease;
  }

  /* Anchor each torso independently of its tail. The close-up stays centered. */
  .pet-btn.skin-pikachu .pet-sprite[src$="/pikachu-listening.png"] {
    translate: -8% 0;
  }

  /* Keep the button and spectrum still while the listening sprite sways. */
  .pet-btn.skin-pikachu.listening {
    animation: none;
  }

  @media (prefers-reduced-motion: no-preference) {
    .pet-btn.skin-pikachu.listening:not(.dragging) .pet-sprite {
      transform-origin: 37% 93%;
      animation: pikaListenSway 1.4s ease-in-out infinite;
      transform: translateY(var(--pika-beat, 0%));
    }
  }

  @keyframes pikaListenSway {
    0%, 100% { rotate: -4deg; }
    50% { rotate: 4deg; }
  }

  .pet-btn.skin-pikachu .pet-sprite:is([src$="/pikachu-idle.png"], [src$="/pikachu-curious.png"]) {
    translate: 8% 0;
  }

  .pet-btn.skin-pikachu .pet-sprite[src$="/pikachu-disgusted.png"] {
    translate: 4% 0;
  }

  .pet-btn.skin-pikachu .pet-sprite[src$="/pikachu-sleeping.png"] {
    translate: 0 10%;
  }

  .pet-btn.inhale-left .pet-visual {
    transform: scaleX(-1);
  }

  .pet-btn.skin-puff-morph.eating .pet-sprite {
    animation: puffInhaleShake 460ms ease-in-out !important;
  }

  @keyframes puffInhaleShake {
    0% { transform: scale(1, 1); }
    20% { transform: scale(1.09, 0.92) translateX(-3px); }
    45% { transform: scale(1.12, 0.90) translateX(-4px); }
    72% { transform: scale(1.06, 0.94) translateX(-2px); }
    88% { transform: scale(0.92, 1.12) translateY(-4px); }
    100% { transform: scale(1, 1); }
  }

  .counter-pill {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--counter-bg, #0284c7);
    color: var(--counter-color, #fff);
    font-size: 10px;
    font-weight: 700;
    line-height: 18px;
    text-align: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
  }

  .pet-btn.layout-mascot .counter-pill {
    top: -3px;
    right: -3px;
  }

  .status-dot {
    position: absolute;
    bottom: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: #34d399;
    border: 2px solid #0f172a;
  }

  .pet-btn.layout-mascot .status-dot {
    bottom: 6px;
    left: 10px;
  }

  .status-dot.degraded {
    background: #fbbf24;
  }

  .pop-bubble {
    position: absolute;
    bottom: 102px;
    right: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--bubble-bg, rgba(14, 165, 233, 0.95));
    color: var(--bubble-color, #082f49);
    font-size: 12px;
    font-weight: 700;
    white-space: nowrap;
    pointer-events: none;
    animation: popRise 1100ms ease-out forwards;
  }

  @keyframes popRise {
    0% { opacity: 0; transform: translateY(6px) scale(0.9); }
    18% { opacity: 1; transform: translateY(0) scale(1); }
    80% { opacity: 1; transform: translateY(-10px); }
    100% { opacity: 0; transform: translateY(-18px); }
  }
`;

/**
 * Lightweight Shadow DOM companion pet with swallow/spit micro-animations, skin switcher, and stats drawer.
 */
export class FloatingPetController {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private wrapEl: HTMLDivElement | null = null;
  private drawerEl: HTMLDivElement | null = null;
  private drawerStampEl: HTMLSpanElement | null = null;
  private drawerTitleEl: HTMLSpanElement | null = null;
  private petBtnEl: HTMLButtonElement | null = null;
  private counterEl: HTMLSpanElement | null = null;
  private dotEl: HTMLSpanElement | null = null;
  private badgeEl: HTMLSpanElement | null = null;
  private statEatenEl: HTMLDivElement | null = null;
  private statNegEl: HTMLDivElement | null = null;
  private statPosEl: HTMLDivElement | null = null;
  private growthLvEl: HTMLSpanElement | null = null;
  private growthMetaEl: HTMLSpanElement | null = null;
  private growthFillEl: HTMLDivElement | null = null;
  private evoGridEl: HTMLDivElement | null = null;
  private memHealthSummaryEl: HTMLDivElement | null = null;
  private memEvictedListEl: HTMLDivElement | null = null;
  private memPurgeBtn: HTMLButtonElement | null = null;
  private cloudEl: HTMLDivElement | null = null;
  private recentEl: HTMLDivElement | null = null;
  private thresholdInput: HTMLInputElement | null = null;
  private thresholdValEl: HTMLSpanElement | null = null;
  private alphaInput: HTMLInputElement | null = null;
  private alphaValEl: HTMLSpanElement | null = null;
  private posMinSimInput: HTMLInputElement | null = null;
  private posMinSimValEl: HTMLSpanElement | null = null;
  private skinPickerEl: HTMLDivElement | null = null;
  private customPetFileInput: HTMLInputElement | null = null;
  private customPetEditorEl: HTMLDivElement | null = null;
  private customPetPreviewEl: HTMLImageElement | null = null;
  private customPetNameInput: HTMLInputElement | null = null;
  private customPetPaletteSelect: HTMLSelectElement | null = null;
  private customPetMotionSelect: HTMLSelectElement | null = null;
  private petScaleInput: HTMLInputElement | null = null;
  private petScaleValEl: HTMLSpanElement | null = null;
  private petScale = 1.2;
  private customPetExportBtn: HTMLButtonElement | null = null;
  private customPetMsgEl: HTMLDivElement | null = null;
  private pendingCustomImageUrl = '';
  private pendingCustomPoses: Partial<PetPoseSet> | undefined = undefined;
  private rulesListEl: HTMLDivElement | null = null;
  private posSectionEl: HTMLDivElement | null = null;
  private posListEl: HTMLDivElement | null = null;
  private bgmListEl: HTMLDivElement | null = null;
  private bgmMsgEl: HTMLDivElement | null = null;
  private bgmQuickMsgEl: HTMLDivElement | null = null;
  private audioDiagEl: HTMLDivElement | null = null;
  private bgmCaptureBtn: HTMLButtonElement | null = null;
  private bgmPenaltyBtn: HTMLButtonElement | null = null;
  private bgmQuickBlockBtn: HTMLButtonElement | null = null;
  private bgmQuickPenaltyBtn: HTMLButtonElement | null = null;
  private petQuickDockEl: HTMLDivElement | null = null;
  private petDockTargetEl: HTMLDivElement | null = null;
  private petEqBarEls: HTMLSpanElement[] = [];
  private petDockBlockBtn: HTMLButtonElement | null = null;
  private petDockPenaltyBtn: HTMLButtonElement | null = null;
  private activeVideoTitle: string | null = null;
  private listeningTitle: string | null = null;
  private pikaBassLevel = 0;
  private pikaLastBeat = 0;
  private listeningWatchdog: number | null = null;
  private manualMorphContext: string[] = [];
  private ruleInputEl: HTMLInputElement | null = null;
  private syncDislikeInput: HTMLInputElement | null = null;
  private hideAdsInput: HTMLInputElement | null = null;
  private hideFloorInput: HTMLInputElement | null = null;
  private removeBlockedInput: HTMLInputElement | null = null;
  private signalFusionInput: HTMLInputElement | null = null;
  private sponsorBlockInput: HTMLInputElement | null = null;
  private audioGuardInput: HTMLInputElement | null = null;
  private audioClapInput: HTMLInputElement | null = null;
  private hoverAudioInput: HTMLInputElement | null = null;
  private clapStatusEl: HTMLSpanElement | null = null;
  private debugModeInput: HTMLInputElement | null = null;
  private isolatePlatformInput: HTMLInputElement | null = null;
  private backupMsgEl: HTMLDivElement | null = null;
  private importInputEl: HTMLInputElement | null = null;
  private updateBannerEl: HTMLDivElement | null = null;
  private versionFooterEl: HTMLDivElement | null = null;
  private activeUpdateBanner: ActiveUpdateBanner | null = null;
  private negBankCountEl: HTMLSpanElement | null = null;
  private negBankToggleSubEl: HTMLSpanElement | null = null;
  private negBankBodyEl: HTMLDivElement | null = null;
  private negBankListEl: HTMLDivElement | null = null;
  private negBankSearchEl: HTMLInputElement | null = null;
  private negBankMoreBtn: HTMLButtonElement | null = null;
  private negBankOpen = false;
  private negBankQuery = '';
  private negBankSort: 'recent' | 'hits' = 'recent';
  private negBankItems: NegativeVectorSummary[] = [];
  private negBankTotal = 0;
  private negBankHasMore = false;
  private negBankSearchTimer: number | null = null;

  private activeSkin: PetSkin = getPetSkin(DEFAULT_PET_SKIN_ID);
  private moodValue: PetMood = 'idle';
  /**
   * Mood changes (eating, listening, disgusted, happy, curious, waking up...) restart the
   * sleep countdown, so the owl only dozes off after 60s in the *same* resting state. The
   * autonomous idle<->turn patrol and falling asleep itself must not reset it.
   */
  private get currentMood(): PetMood {
    return this.moodValue;
  }
  private set currentMood(next: PetMood) {
    const prev = this.moodValue;
    if (prev !== next) {
      const patrol = (prev === 'idle' && next === 'turn') || (prev === 'turn' && next === 'idle');
      if (next !== 'sleeping' && !patrol) {
        this.lastInteractAt = Date.now();
      }
    }
    this.moodValue = next;
  }
  private isOpen = false;
  private todayEaten = 0;
  private animTimer: number | null = null;
  private lifeTimer: number | null = null;
  private lastInteractAt = Date.now();
  private isHovered = false;
  private isDraggingPet = false;
  private suppressNextClick = false;

  constructor(private readonly options: FloatingPetOptions) {}

  mount(): void {
    if (document.getElementById(HOST_ID)) return;

    const host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = STYLES;

    const skinButtonsHtml = PET_SKINS.map(
      (skin) => `
        <button type="button" class="skin-btn ${skin.id === this.activeSkin.id ? 'active' : ''}" data-skin="${skin.id}">
          ${skin.renderVisual('idle', 'skin-thumb')}
          <span>${skin.name}</span>
        </button>`,
    ).join('');

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML = `
      <div class="drawer" role="dialog" aria-label="AT Pet 护时手账" data-platform="${this.options.platform ?? 'bilibili'}">
        <div class="drawer-header">
          <div class="brand-stamp">
            <span class="stamp-circle" data-role="stamp">${this.activeSkin.synecdocheSvg}</span>
            <span class="drawer-title" data-role="title">AT Pet · ${this.activeSkin.name}</span>
          </div>
          <span class="badge degraded" data-role="badge">轻装规则模式</span>
        </div>

        <div class="tabs" role="tablist">
          <button type="button" class="tab-btn active" data-tab="home">小窝</button>
          <button type="button" class="tab-btn" data-tab="memory">记忆</button>
          <button type="button" class="tab-btn" data-tab="settings">设置</button>
        </div>

        <!-- Tab 1: 小窝（高频状态与守护） -->
        <div class="tab-pane active" data-pane="home">
          <div class="update-banner" data-role="update-banner" role="status">
            <div class="update-banner-body">
              <span class="update-banner-title" data-role="update-banner-title"></span>
              <span class="update-banner-sub" data-role="update-banner-sub"></span>
            </div>
            <div class="update-banner-actions">
              <a class="update-banner-link" data-role="update-banner-link" href="${GITHUB_RELEASES_URL}" target="_blank" rel="noopener noreferrer">查看更新</a>
              <button type="button" class="update-banner-close" data-role="update-banner-close" aria-label="关闭提示">×</button>
            </div>
          </div>

          <div class="stats-grid">
            <div class="stat-card">
              <div class="stat-num sky" data-role="eaten">0</div>
              <div class="stat-label">今日藏进小窝</div>
            </div>
            <div class="stat-card" data-role="neg-stat-card" style="cursor:pointer" title="点击展开管理已投喂样本">
              <div class="stat-num rose" data-role="neg">0</div>
              <div class="stat-label">偏好样本库</div>
            </div>
            <div class="stat-card">
              <div class="stat-num emerald" data-role="pos">0</div>
              <div class="stat-label">常驻首页库</div>
            </div>
          </div>

          ${
            this.options.onListNegativeVectors
              ? `<div class="neg-bank-box" data-role="neg-bank-box">
            <button type="button" class="neg-bank-head" data-role="neg-bank-toggle">
              <span>已投喂样本（<span data-role="neg-bank-count">0</span>）</span>
              <span class="neg-bank-head-sub" data-role="neg-bank-sub">搜索 / 管理 ▾</span>
            </button>
            <div class="neg-bank-body" data-role="neg-bank-body">
              <div class="neg-bank-controls">
                <input type="text" class="neg-bank-search" data-role="neg-bank-search" placeholder="搜索标题 / UP主…" />
                <div class="neg-bank-sort">
                  <button type="button" class="neg-bank-sort-btn active" data-neg-sort="recent">最近</button>
                  <button type="button" class="neg-bank-sort-btn" data-neg-sort="hits">常拦</button>
                </div>
              </div>
              <div class="neg-bank-list" data-role="neg-bank-list">
                <span class="empty-hint">暂无已投喂样本</span>
              </div>
              <button type="button" class="neg-bank-more" data-role="neg-bank-more" style="display:none">加载更多</button>
            </div>
          </div>`
              : ''
          }

          ${
            this.options.hideHomeQuickCapture || this.options.platform === 'xiaohongshu'
              ? ''
              : `<div class="slider-box" style="padding:8px 10px">
            <div class="section-title" style="margin-bottom:6px">
              <span>当前视频快捷采样</span>
              <span style="font-weight:400;font-size:10px">采样 4 秒 · 记入记忆库</span>
            </div>
            <div class="backup-row">
              <button type="button" class="backup-btn" data-role="bgm-quick-block" style="border-color:var(--at-danger);color:var(--at-danger)" title="采样 4 秒把这段配乐收进小窝，以后听到会捂耳提醒">记 BGM · 强拦</button>
              <button type="button" class="backup-btn" data-role="bgm-quick-penalty" style="border-color:var(--at-accent);color:var(--at-accent)" title="给这段高频配乐记一笔，结合标题或强鼓点温和提醒">记 BGM · 降权</button>
            </div>
            <div class="backup-row" style="margin-top:6px">
              <button type="button" class="backup-btn" data-role="voice-quick-block" style="border-color:var(--at-danger);color:var(--at-danger)" title="采样 4.5 秒记住当前 AI 解说音色（见声就杀）">记 AI 音色 · 强拦</button>
              <button type="button" class="backup-btn" data-role="voice-quick-penalty" style="border-color:var(--at-accent);color:var(--at-accent)" title="采样 4.5 秒记住当前 AI 音色（配合伪因果话术联合屏蔽）">记 AI 音色 · 联合</button>
            </div>
            <div class="backup-msg" data-role="bgm-quick-msg"></div>
          </div>`
          }

          <div>
            <div class="section-title">
              <span>小窝藏品箱</span>
              <span style="font-weight:400;font-size:10px">点标题可看 · 随时放回首页</span>
            </div>
            <div class="recent-list" data-role="recent">
              <span class="empty-hint">小窝里还没藏东西</span>
            </div>
          </div>

          <div>
            <div class="section-title"><span>小窝里的常见主题</span></div>
            <div class="cloud" data-role="cloud">
              <span class="empty-hint">投喂几条内容后自动生成词云</span>
            </div>
          </div>
        </div>

        <!-- Tab 2: 记忆（体检、AI 音色声纹库、BGM 音轨库、黑名单、白库） -->
        <div class="tab-pane" data-pane="memory">
          <div class="slider-box" style="padding:8px 10px">
            <div class="section-title" style="margin-bottom:4px">
              <span>记忆体检（v4 净价值治理）</span>
              <button type="button" data-role="mem-purge-btn" style="display:none;border:1px solid var(--at-danger);background:var(--at-danger-soft);color:var(--at-danger);border-radius:6px;padding:2px 7px;font-size:10px;cursor:pointer">清理已退役</button>
            </div>
            <div class="empty-hint" data-role="mem-health-summary" style="color:var(--at-text);line-height:1.5">长期慢记忆 0 · 短期快记忆 0 · 软遗忘 0 · 已退役 0</div>
            <div class="cloud" data-role="mem-evicted-list" style="margin-top:4px;display:none"></div>
          </div>

          <div>
            <div class="section-title">
              <span>AI 音色声纹库</span>
              <span style="font-weight:400;font-size:10px">联合=配话术拦 · 强拦=见声就杀</span>
            </div>
            <div data-role="voiceprint-list" style="display:flex;flex-direction:column;gap:5px;max-height:165px;overflow-y:auto;padding-right:2px"></div>
          </div>

          <div>
            <div class="section-title">
              <span>小窝配乐集（BGM 指纹）</span>
              <span style="font-weight:400;font-size:10px">联合=配标题/鼓点拦 · 强拦=直接拦</span>
            </div>
            <div data-role="bgm-list" style="display:flex;flex-direction:column;gap:5px;max-height:140px;overflow-y:auto;padding-right:2px">
              <span class="empty-hint">暂无已收录 BGM（已内置 Sold Out 等常见滥用歌名）</span>
            </div>
            <div class="backup-msg" data-role="bgm-msg"></div>
            <div class="empty-hint" data-role="audio-diag" style="margin-top:4px;line-height:1.4;font-family:ui-monospace,monospace"></div>
          </div>

          <div data-role="pos-section" style="display:none">
            <div class="section-title"><span>白库纠偏保护（点 × 取消保护）</span></div>
            <div class="cloud" data-role="pos-list"></div>
          </div>

          <div>
            <div class="section-title"><span>关键词 / UP 主黑名单（L1 秒拦）</span></div>
            <form class="rule-form" data-role="rule-form">
              <input type="text" class="rule-input" placeholder="屏蔽词（逗号分隔，如 保姆级,王炸）" data-role="rule-input" />
              <button type="submit" class="rule-add-btn">添加</button>
            </form>
            <div class="cloud" data-role="rules-list">
              <span class="empty-hint">暂无自定义屏蔽词</span>
            </div>
          </div>
        </div>

        <!-- Tab 3: 设置（外观与图鉴、守卫开关、灵敏度滑块、云同步） -->
        <div class="tab-pane" data-pane="settings">
          <div class="growth-card">
            <div class="growth-head">
              <span class="growth-lv">
                <span class="growth-lv-pill" data-role="growth-lv">Lv.1</span>
                <span>绒团鸮 1→6 图鉴</span>
              </span>
              <span class="growth-meta" data-role="growth-meta">已点亮 0/6 · 点头像可换肤</span>
            </div>
            <div class="growth-bar">
              <div class="growth-fill" data-role="growth-fill" style="width: 8%"></div>
            </div>
            <div class="evo-grid" data-role="evo-grid"></div>
          </div>

          <div>
            <div class="section-title"><span>宠物主题包</span></div>
            <div class="skin-picker" data-role="skin-picker">
              ${skinButtonsHtml}
            </div>
            <div class="slider-box" style="margin-top:8px">
              <div class="section-title" style="margin-bottom:4px">
                <span>桌宠缩放大小</span>
                <span data-role="pet-scale-val" style="color:var(--at-accent);font-family:monospace">120%</span>
              </div>
              <input type="range" min="0.75" max="2.2" step="0.05" value="1.2" data-role="pet-scale" />
              <div class="empty-hint" style="margin-top:4px;font-size:10px">75%–220% 高清缩放 · 悬停桌宠按住 Alt + 滚轮微调</div>
            </div>

            <div class="custom-pet-bar">
              <button type="button" class="backup-btn" style="flex:1" data-role="custom-pet-pick">+ 导入宠物（多图 / GIF / JSON）</button>
              <button type="button" class="backup-btn" style="display:none" data-role="custom-pet-export">导出主题包</button>
              <input type="file" multiple accept="image/png,image/webp,image/gif,image/jpeg,application/json,.json" style="display:none" data-role="custom-pet-file" />
            </div>
            <div class="custom-pet-editor" data-role="custom-pet-editor">
              <div class="custom-pet-row">
                <img class="custom-pet-preview" data-role="custom-pet-preview" alt="预览" />
                <input type="text" class="rule-input" maxlength="12" placeholder="给你的宠物起个名字…" data-role="custom-pet-name" />
              </div>
              <div class="custom-pet-row">
                <select class="custom-pet-select" data-role="custom-pet-palette">
                  <option value="warm-paper">暖纸手账（亮色）</option>
                  <option value="cream-stationery">奶油文具（亮色）</option>
                  <option value="frost-paper">冰雾宣纸（亮色）</option>
                  <option value="night-study">深夜书房（暗色）</option>
                </select>
                <select class="custom-pet-select" data-role="custom-pet-motion">
                  <option value="bouncy">活泼弹跳</option>
                  <option value="floaty">轻盈漂浮</option>
                  <option value="calm">淡定慢呼吸</option>
                </select>
              </div>
              <div class="backup-row">
                <button type="button" class="backup-btn" style="border-color:var(--at-accent);color:var(--at-accent)" data-role="custom-pet-save">保存并启用</button>
                <button type="button" class="backup-btn" data-role="custom-pet-cancel">取消</button>
              </div>
            </div>
            <div class="backup-msg" data-role="custom-pet-msg"></div>
          </div>

          <div style="display:flex;flex-direction:column;gap:6px">
            <div class="section-title" style="margin-bottom:0"><span>卡片净化</span></div>
            <label class="toggle-row" data-only-platform="bilibili">
              <span>顺手藏起推广卡片</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.hideAds ? 'checked' : ''} data-role="hide-ads" />
            </label>
            <label class="toggle-row" data-only-platform="bilibili">
              <span>顺手藏起直播 / 番剧 / 课堂 / 游戏卡片</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.hideFloorCards ? 'checked' : ''} data-role="hide-floor" />
            </label>
            <label class="toggle-row" data-only-platform="bilibili">
              <span>直接收走已藏卡片（无遮罩补位）</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.removeBlockedCards ? 'checked' : ''} data-role="remove-blocked" />
            </label>
            <label class="toggle-row" data-only-platform="bilibili">
              <span>投喂时同步点 B 站「不感兴趣」</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.syncNativeDislike ? 'checked' : ''} data-role="sync-dislike" />
            </label>
            <label class="toggle-row" data-only-platform="bilibili">
              <span>自动跳过恰饭片段（SponsorBlock）</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.enableSponsorBlock ? 'checked' : ''} data-role="sponsor-block" />
            </label>
          </div>

          <div style="display:flex;flex-direction:column;gap:6px">
            <div class="section-title" style="margin-bottom:0"><span>听觉与话术守卫</span></div>
            <label class="toggle-row">
              <span>AI 合成音色声纹守卫（含 9 个预置）</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.enableVoiceprintGuard ? 'checked' : ''} data-role="voiceprint-guard" />
            </label>
            <label class="toggle-row">
              <span>伪因果 / 鸡汤车轱辘话修辞规则</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.enableSlopRhetoricGuard ? 'checked' : ''} data-role="slop-rhetoric-guard" />
            </label>
            <label class="toggle-row">
              <span>音轨防洗脑守卫（鼓点 / 循环 / 滥用BGM）</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.enableAudioStyleGuard ? 'checked' : ''} data-role="audio-guard" />
            </label>
            <label class="toggle-row" data-only-platform="bilibili">
              <span>悬停卡片静默试听预警</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.enableHoverAudioPreview ? 'checked' : ''} data-role="hover-audio" />
            </label>
            <label class="toggle-row">
              <span>音频大模型 CLAP（风格泛化 · <span data-role="clap-status" style="color:var(--at-muted)">未开启</span>）</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.enableAudioClap ? 'checked' : ''} data-role="audio-clap" />
            </label>
            <label class="toggle-row">
              <span>外显特征融合（软广话术 / 互动率 / 博主信号）</span>
              <input type="checkbox" ${DEFAULT_FILTER_CONFIG.enableSignalFusion ? 'checked' : ''} data-role="signal-fusion" />
            </label>
          </div>

          <div class="slider-box">
            <div class="section-title" style="margin-bottom:4px">
              <span>语义收纳灵敏度（越低越容易收进小窝）</span>
              <span data-role="threshold-val" style="color:var(--at-accent);font-family:monospace">${DEFAULT_FILTER_CONFIG.l2Threshold.toFixed(2)}</span>
            </div>
            <input type="range" min="0.45" max="0.85" step="0.01" value="${DEFAULT_FILTER_CONFIG.l2Threshold}" data-role="threshold" />

            <div class="section-title" style="margin-top:8px;margin-bottom:4px">
              <span>白库排斥系数 α（越小保护越柔和）</span>
              <span data-role="alpha-val" style="color:var(--at-positive);font-family:monospace">${DEFAULT_FILTER_CONFIG.positiveAlpha.toFixed(2)}</span>
            </div>
            <input type="range" min="0" max="0.50" step="0.01" value="${DEFAULT_FILTER_CONFIG.positiveAlpha}" data-role="alpha" />

            <div class="section-title" style="margin-top:8px;margin-bottom:4px">
              <span>白库触发门槛（高于此相似度才保护）</span>
              <span data-role="pos-min-val" style="color:var(--at-positive);font-family:monospace">${DEFAULT_FILTER_CONFIG.positiveMinSim.toFixed(2)}</span>
            </div>
            <input type="range" min="0.45" max="0.90" step="0.01" value="${DEFAULT_FILTER_CONFIG.positiveMinSim}" data-role="pos-min" />
          </div>

          <label class="toggle-row">
            <span>各平台独立记忆（关闭则跨平台 -0.04 柔和共享）</span>
            <input type="checkbox" ${DEFAULT_FILTER_CONFIG.isolatePlatformMemory ? 'checked' : ''} data-role="isolate-platform" />
          </label>

          <label class="toggle-row">
            <span>调试模式（卡片左上角显示打分）</span>
            <input type="checkbox" ${DEFAULT_FILTER_CONFIG.debugMode ? 'checked' : ''} data-role="debug-mode" />
          </label>

          <div>
            <div class="section-title"><span>云同步与备份</span></div>
            <div class="backup-row" style="margin-bottom:6px">
              <button type="button" class="backup-btn" data-role="sync-pull-btn" title="只从 Chrome 云端拉取并智能合并到本地，不会覆盖云端" style="border-color:var(--at-positive);color:var(--at-positive)">从云端拉取</button>
              <button type="button" class="backup-btn" data-role="sync-now-btn" title="先拉取云端合并，再把本地最新数据同步到 Chrome 账号" style="border-color:var(--at-accent);color:var(--at-accent)">双向同步</button>
            </div>
            <div class="backup-row">
              <button type="button" class="backup-btn" data-role="export-btn">导出 JSON</button>
              <button type="button" class="backup-btn" data-role="import-btn">导入 JSON</button>
            </div>
            <div class="empty-hint" style="margin-top:4px;line-height:1.4">需登录同一 Chrome 账号并开启扩展同步；无外网请用 JSON 备份</div>
            <input type="file" accept="application/json,.json" data-role="import-file" style="display:none" />
            <div class="backup-msg" data-role="backup-msg"></div>
          </div>

          <div class="version-footer" data-role="version-footer">
            <span data-role="version-label">AT Pet</span>
            <a href="${GITHUB_RELEASES_URL}" target="_blank" rel="noopener noreferrer">更新日志</a>
          </div>
        </div>
      </div>

      <div class="pet-quick-dock" data-role="pet-quick-dock">
        <div class="pet-dock-target" data-role="pet-dock-target">🎧 正在听当前视频</div>
        <div class="pet-eq" data-role="pet-eq" aria-hidden="true">
          ${Array.from({ length: 12 }, () => '<span class="pet-eq-bar"></span>').join('')}
        </div>
        <div class="pet-dock-actions">
          <button type="button" class="pet-dock-btn danger" data-role="pet-dock-block" title="采样 4 秒把这段配乐收进小窝，以后听到会捂耳提醒">🎵 收进小窝</button>
          <button type="button" class="pet-dock-btn accent" data-role="pet-dock-penalty" title="给这段高频配乐记一笔，温和提醒">🔖 记一笔</button>
          <button type="button" class="pet-dock-btn danger" data-role="pet-dock-voice" title="采样 4.5 秒记住当前 AI 解说音色，以后听到直接提醒">记 AI 音色</button>
        </div>
      </div>

      <button type="button" class="pet-btn" title="点击展开面板，按住可拖动桌宠">
        ${this.activeSkin.renderVisual('idle')}
        <span class="counter-pill" data-role="counter">0</span>
        <span class="status-dot degraded" data-role="dot"></span>
        <span class="listen-pill" data-role="listen-pill"><span class="listen-dot"></span>偷听中</span>
      </button>
    `;

    shadow.append(style, wrap);
    document.body.appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.wrapEl = wrap;
    this.drawerEl = shadow.querySelector('.drawer');
    this.drawerStampEl = shadow.querySelector('[data-role="stamp"]');
    this.drawerTitleEl = shadow.querySelector('[data-role="title"]');

    const tabBtns = shadow.querySelectorAll<HTMLButtonElement>('[data-tab]');
    const tabPanes = shadow.querySelectorAll<HTMLDivElement>('[data-pane]');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
        tabPanes.forEach((p) => p.classList.toggle('active', p.dataset.pane === target));
      });
    });
    this.petBtnEl = shadow.querySelector('.pet-btn');
    this.counterEl = shadow.querySelector('[data-role="counter"]');
    this.dotEl = shadow.querySelector('[data-role="dot"]');
    this.badgeEl = shadow.querySelector('[data-role="badge"]');
    this.statEatenEl = shadow.querySelector('[data-role="eaten"]');
    this.statNegEl = shadow.querySelector('[data-role="neg"]');
    this.statPosEl = shadow.querySelector('[data-role="pos"]');
    this.negBankCountEl = shadow.querySelector('[data-role="neg-bank-count"]');
    this.negBankToggleSubEl = shadow.querySelector('[data-role="neg-bank-sub"]');
    this.negBankBodyEl = shadow.querySelector('[data-role="neg-bank-body"]');
    this.negBankListEl = shadow.querySelector('[data-role="neg-bank-list"]');
    this.negBankSearchEl = shadow.querySelector('[data-role="neg-bank-search"]');
    this.negBankMoreBtn = shadow.querySelector('[data-role="neg-bank-more"]');

    const toggleNegBank = () => {
      if (!this.negBankBodyEl || !this.options.onListNegativeVectors) return;
      this.negBankOpen = !this.negBankOpen;
      this.negBankBodyEl.classList.toggle('open', this.negBankOpen);
      if (this.negBankToggleSubEl) {
        this.negBankToggleSubEl.textContent = this.negBankOpen ? '收起 ▴' : '搜索 / 管理 ▾';
      }
      if (this.negBankOpen) {
        void this.loadNegativeBank(true);
      }
    };
    shadow
      .querySelector<HTMLButtonElement>('[data-role="neg-bank-toggle"]')
      ?.addEventListener('click', toggleNegBank);
    shadow
      .querySelector<HTMLElement>('[data-role="neg-stat-card"]')
      ?.addEventListener('click', () => {
        if (!this.negBankOpen) toggleNegBank();
        this.negBankSearchEl?.focus();
      });
    this.negBankSearchEl?.addEventListener('input', () => {
      this.negBankQuery = this.negBankSearchEl?.value.trim() ?? '';
      if (this.negBankSearchTimer !== null) window.clearTimeout(this.negBankSearchTimer);
      this.negBankSearchTimer = window.setTimeout(() => {
        this.negBankSearchTimer = null;
        void this.loadNegativeBank(true);
      }, 180);
    });
    const sortBtns = shadow.querySelectorAll<HTMLButtonElement>('[data-neg-sort]');
    sortBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSort = btn.dataset.negSort === 'hits' ? 'hits' : 'recent';
        if (nextSort === this.negBankSort) return;
        this.negBankSort = nextSort;
        sortBtns.forEach((b) => b.classList.toggle('active', b === btn));
        void this.loadNegativeBank(true);
      });
    });
    this.negBankMoreBtn?.addEventListener('click', () => {
      void this.loadNegativeBank(false);
    });
    this.negBankListEl?.addEventListener('click', (event) => {
      const delBtn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        '[data-del-neg-vec]',
      );
      const id = delBtn?.dataset.delNegVec;
      if (!id) return;
      delBtn.disabled = true;
      void this.options.onRemoveVector(id).then(() => {
        this.negBankItems = this.negBankItems.filter((item) => item.id !== id);
        this.negBankTotal = Math.max(0, this.negBankTotal - 1);
        this.renderNegativeBank();
      });
    });
    this.growthLvEl = shadow.querySelector('[data-role="growth-lv"]');
    this.growthMetaEl = shadow.querySelector('[data-role="growth-meta"]');
    this.growthFillEl = shadow.querySelector('[data-role="growth-fill"]');
    this.evoGridEl = shadow.querySelector('[data-role="evo-grid"]');
    this.memHealthSummaryEl = shadow.querySelector('[data-role="mem-health-summary"]');
    this.memEvictedListEl = shadow.querySelector('[data-role="mem-evicted-list"]');
    this.memPurgeBtn = shadow.querySelector('[data-role="mem-purge-btn"]');
    this.cloudEl = shadow.querySelector('[data-role="cloud"]');
    this.recentEl = shadow.querySelector('[data-role="recent"]');
    this.thresholdInput = shadow.querySelector('[data-role="threshold"]');
    this.thresholdValEl = shadow.querySelector('[data-role="threshold-val"]');
    this.alphaInput = shadow.querySelector('[data-role="alpha"]');
    this.alphaValEl = shadow.querySelector('[data-role="alpha-val"]');
    this.posMinSimInput = shadow.querySelector('[data-role="pos-min"]');
    this.posMinSimValEl = shadow.querySelector('[data-role="pos-min-val"]');
    this.skinPickerEl = shadow.querySelector('[data-role="skin-picker"]');
    this.petScaleInput = shadow.querySelector('[data-role="pet-scale"]');
    this.petScaleValEl = shadow.querySelector('[data-role="pet-scale-val"]');
    this.customPetFileInput = shadow.querySelector('[data-role="custom-pet-file"]');
    this.customPetEditorEl = shadow.querySelector('[data-role="custom-pet-editor"]');
    this.customPetPreviewEl = shadow.querySelector('[data-role="custom-pet-preview"]');
    this.customPetNameInput = shadow.querySelector('[data-role="custom-pet-name"]');
    this.customPetPaletteSelect = shadow.querySelector('[data-role="custom-pet-palette"]');
    this.customPetMotionSelect = shadow.querySelector('[data-role="custom-pet-motion"]');
    this.customPetExportBtn = shadow.querySelector('[data-role="custom-pet-export"]');
    this.customPetMsgEl = shadow.querySelector('[data-role="custom-pet-msg"]');
    this.rulesListEl = shadow.querySelector('[data-role="rules-list"]');
    this.posSectionEl = shadow.querySelector('[data-role="pos-section"]');
    this.posListEl = shadow.querySelector('[data-role="pos-list"]');
    this.bgmListEl = shadow.querySelector('[data-role="bgm-list"]');
    this.bgmMsgEl = shadow.querySelector('[data-role="bgm-msg"]');
    this.bgmQuickMsgEl = shadow.querySelector('[data-role="bgm-quick-msg"]');
    this.audioDiagEl = shadow.querySelector('[data-role="audio-diag"]');
    this.bgmCaptureBtn = shadow.querySelector('[data-role="bgm-capture-btn"]');
    this.bgmPenaltyBtn = shadow.querySelector('[data-role="bgm-penalty-btn"]');
    this.bgmQuickBlockBtn = shadow.querySelector('[data-role="bgm-quick-block"]');
    this.bgmQuickPenaltyBtn = shadow.querySelector('[data-role="bgm-quick-penalty"]');
    this.petQuickDockEl = shadow.querySelector('[data-role="pet-quick-dock"]');
    this.petDockTargetEl = shadow.querySelector('[data-role="pet-dock-target"]');
    this.petEqBarEls = Array.from(shadow.querySelectorAll<HTMLSpanElement>('.pet-eq-bar'));
    this.petDockBlockBtn = shadow.querySelector('[data-role="pet-dock-block"]');
    this.petDockPenaltyBtn = shadow.querySelector('[data-role="pet-dock-penalty"]');
    this.ruleInputEl = shadow.querySelector('[data-role="rule-input"]');
    this.syncDislikeInput = shadow.querySelector('[data-role="sync-dislike"]');
    this.hideAdsInput = shadow.querySelector('[data-role="hide-ads"]');
    this.hideFloorInput = shadow.querySelector('[data-role="hide-floor"]');
    this.removeBlockedInput = shadow.querySelector('[data-role="remove-blocked"]');
    this.signalFusionInput = shadow.querySelector('[data-role="signal-fusion"]');
    this.sponsorBlockInput = shadow.querySelector('[data-role="sponsor-block"]');
    this.audioGuardInput = shadow.querySelector('[data-role="audio-guard"]');
    this.audioClapInput = shadow.querySelector('[data-role="audio-clap"]');
    this.hoverAudioInput = shadow.querySelector('[data-role="hover-audio"]');
    this.clapStatusEl = shadow.querySelector('[data-role="clap-status"]');
    this.debugModeInput = shadow.querySelector('[data-role="debug-mode"]');
    this.isolatePlatformInput = shadow.querySelector('[data-role="isolate-platform"]');
    this.backupMsgEl = shadow.querySelector('[data-role="backup-msg"]');
    this.importInputEl = shadow.querySelector('[data-role="import-file"]');
    this.updateBannerEl = shadow.querySelector('[data-role="update-banner"]');
    this.versionFooterEl = shadow.querySelector('[data-role="version-footer"]');

    shadow
      .querySelector<HTMLButtonElement>('[data-role="update-banner-close"]')
      ?.addEventListener('click', () => {
        this.dismissUpdateBanner();
      });

    this.applySkin(this.activeSkin.id);
    this.setupDrag();
    this.setupPetLife();
    void this.refreshUpdateNotice();

    const ruleForm = shadow.querySelector<HTMLFormElement>('[data-role="rule-form"]');
    ruleForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = this.ruleInputEl?.value.trim() ?? '';
      if (!val) return;
      if (this.ruleInputEl) this.ruleInputEl.value = '';
      void this.options.onAddRule('keyword', val);
    });

    this.rulesListEl?.addEventListener('click', (event) => {
      const delBtn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-del-rule]');
      const id = Number(delBtn?.dataset.delRule);
      if (!Number.isFinite(id)) return;
      void this.options.onRemoveRule(id);
    });

    this.posListEl?.addEventListener('click', (event) => {
      const delBtn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-del-vec]');
      const id = delBtn?.dataset.delVec;
      if (!id) return;
      void this.options.onRemoveVector(id);
    });

    this.memPurgeBtn?.addEventListener('click', () => {
      void this.options.onPurgeRetiredVectors();
    });

    this.memEvictedListEl?.addEventListener('click', (event) => {
      const restoreBtn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-restore-vec]');
      const id = restoreBtn?.dataset.restoreVec;
      if (!id) return;
      void this.options.onRestoreVector(id);
    });

    this.bgmListEl?.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      const delBtn = target?.closest<HTMLButtonElement>('[data-del-bgm]');
      const delId = delBtn?.dataset.delBgm;
      if (delId) {
        void this.options.onRemoveBgm(delId);
        return;
      }
      const setBtn = target?.closest<HTMLButtonElement>('[data-set-bgm]');
      const bgmId = setBtn?.dataset.setBgm;
      const next = setBtn?.dataset.bgmNext as 'block' | 'penalty' | undefined;
      if (bgmId && next && this.options.onSetBgmSeverity) {
        void this.options.onSetBgmSeverity(bgmId, next);
      }
    });

    const bgmButtons = () =>
      [
        this.bgmCaptureBtn,
        this.bgmPenaltyBtn,
        this.bgmQuickBlockBtn,
        this.bgmQuickPenaltyBtn,
        this.petDockBlockBtn,
        this.petDockPenaltyBtn,
      ].filter((b): b is HTMLButtonElement => Boolean(b));

    const setBgmStatusMsg = (text: string, isError = false) => {
      for (const el of [this.bgmMsgEl, this.bgmQuickMsgEl]) {
        if (!el) continue;
        el.classList.toggle('error', isError);
        el.textContent = text;
      }
    };

    const runBgmCapture = (severity: 'block' | 'penalty') => {
      const btns = bgmButtons();
      if (btns.some((b) => b.disabled)) return;
      for (const b of btns) b.disabled = true;
      this.petQuickDockEl?.classList.add('busy');
      if (this.petDockBlockBtn) {
        this.petDockBlockBtn.textContent = severity === 'block' ? '听歌中 0%' : '🎵 收进小窝';
      }
      if (this.petDockPenaltyBtn) {
        this.petDockPenaltyBtn.textContent = severity === 'penalty' ? '听歌中 0%' : '🔖 记一笔';
      }
      setBgmStatusMsg('正在聆听当前视频音轨 0%…', false);
      void this.options
        .onCaptureBgm(severity, (pct) => {
          setBgmStatusMsg(`正在聆听当前视频音轨 ${pct}%…`, false);
          if (severity === 'block' && this.petDockBlockBtn) {
            this.petDockBlockBtn.textContent = `听歌中 ${pct}%`;
          } else if (severity === 'penalty' && this.petDockPenaltyBtn) {
            this.petDockPenaltyBtn.textContent = `听歌中 ${pct}%`;
          }
        })
        .then((res) => {
          setBgmStatusMsg(res.message, !res.ok);
          const targetDockBtn =
            severity === 'block' ? this.petDockBlockBtn : this.petDockPenaltyBtn;
          if (targetDockBtn) {
            targetDockBtn.textContent = res.ok ? '✓ 已收录' : '× 采集失败';
          }
          this.petQuickDockEl?.classList.add('flash');
          window.setTimeout(() => {
            this.petQuickDockEl?.classList.remove('flash');
            if (this.petDockBlockBtn) this.petDockBlockBtn.textContent = '🎵 收进小窝';
            if (this.petDockPenaltyBtn) this.petDockPenaltyBtn.textContent = '🔖 记一笔';
          }, 2200);
        })
        .finally(() => {
          this.petQuickDockEl?.classList.remove('busy');
          for (const b of btns) b.disabled = false;
        });
    };

    this.bgmCaptureBtn?.addEventListener('click', () => runBgmCapture('block'));
    this.bgmPenaltyBtn?.addEventListener('click', () => runBgmCapture('penalty'));
    this.bgmQuickBlockBtn?.addEventListener('click', () => runBgmCapture('block'));
    this.bgmQuickPenaltyBtn?.addEventListener('click', () => runBgmCapture('penalty'));
    this.petDockBlockBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      runBgmCapture('block');
    });
    this.petDockPenaltyBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      runBgmCapture('penalty');
    });

    const petDockVoiceBtn = shadow.querySelector<HTMLButtonElement>('[data-role="pet-dock-voice"]');
    const voiceQuickBlockBtn = shadow.querySelector<HTMLButtonElement>('[data-role="voice-quick-block"]');
    const voiceQuickPenaltyBtn = shadow.querySelector<HTMLButtonElement>('[data-role="voice-quick-penalty"]');
    const voiceGuardInput = shadow.querySelector<HTMLInputElement>('[data-role="voiceprint-guard"]');
    const slopRhetoricInput = shadow.querySelector<HTMLInputElement>('[data-role="slop-rhetoric-guard"]');
    const voiceprintListEl = shadow.querySelector<HTMLElement>('[data-role="voiceprint-list"]');

    voiceGuardInput?.addEventListener('change', () => {
      this.options.onConfigPatch({ enableVoiceprintGuard: voiceGuardInput.checked }, false);
    });
    slopRhetoricInput?.addEventListener('change', () => {
      this.options.onConfigPatch({ enableSlopRhetoricGuard: slopRhetoricInput.checked }, true);
    });

    const runVoiceCapture = (severity: 'block' | 'penalty', triggerBtn?: HTMLButtonElement | null) => {
      if (!this.options.onCaptureVoiceprint) return;
      const allBtns = [petDockVoiceBtn, voiceQuickBlockBtn, voiceQuickPenaltyBtn].filter(
        (b): b is HTMLButtonElement => Boolean(b),
      );
      if (allBtns.some((b) => b.disabled)) return;
      for (const b of allBtns) b.disabled = true;
      const origLabel = triggerBtn?.textContent ?? '';
      this.petQuickDockEl?.classList.add('busy');
      if (triggerBtn) triggerBtn.textContent = '听声中 0%';
      setBgmStatusMsg('正在采样当前 AI 人声 0%…', false);
      void this.options
        .onCaptureVoiceprint(severity, (pct) => {
          if (triggerBtn) triggerBtn.textContent = `听声中 ${pct}%`;
          setBgmStatusMsg(`正在采样当前 AI 人声 ${pct}%…`, false);
        })
        .then((res) => {
          setBgmStatusMsg(res.message, !res.ok);
          if (triggerBtn) triggerBtn.textContent = res.ok ? '✓ 已记音色' : '× 失败';
          this.petQuickDockEl?.classList.add('flash');
          window.setTimeout(() => {
            this.petQuickDockEl?.classList.remove('flash');
            if (triggerBtn && origLabel) triggerBtn.textContent = origLabel;
          }, 2200);
        })
        .finally(() => {
          this.petQuickDockEl?.classList.remove('busy');
          for (const b of allBtns) b.disabled = false;
        });
    };

    if (!this.options.onCaptureVoiceprint) {
      if (petDockVoiceBtn) petDockVoiceBtn.style.display = 'none';
      if (voiceQuickBlockBtn) voiceQuickBlockBtn.style.display = 'none';
      if (voiceQuickPenaltyBtn) voiceQuickPenaltyBtn.style.display = 'none';
    } else {
      petDockVoiceBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        runVoiceCapture('block', petDockVoiceBtn);
      });
      voiceQuickBlockBtn?.addEventListener('click', () =>
        runVoiceCapture('block', voiceQuickBlockBtn),
      );
      voiceQuickPenaltyBtn?.addEventListener('click', () =>
        runVoiceCapture('penalty', voiceQuickPenaltyBtn),
      );
    }

    voiceprintListEl?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const delId = target?.closest<HTMLElement>('[data-del-vp]')?.dataset.delVp;
      if (delId && this.options.onRemoveVoiceprint) {
        void this.options.onRemoveVoiceprint(delId);
        return;
      }
      const btnEl = target?.closest<HTMLElement>('[data-set-vp]');
      const vpId = btnEl?.dataset.setVp;
      const next = btnEl?.dataset.vpNext as 'block' | 'penalty' | 'off' | undefined;
      if (vpId && next && this.options.onSetVoiceprintSeverity) {
        void this.options.onSetVoiceprintSeverity(vpId, next);
      }
    });

    this.syncDislikeInput?.addEventListener('change', () => {
      if (!this.syncDislikeInput) return;
      this.options.onSyncNativeDislikeChange(this.syncDislikeInput.checked);
    });

    this.hideAdsInput?.addEventListener('change', () => {
      if (!this.hideAdsInput) return;
      this.options.onConfigPatch({ hideAds: this.hideAdsInput.checked }, true);
    });

    this.hideFloorInput?.addEventListener('change', () => {
      if (!this.hideFloorInput) return;
      this.options.onConfigPatch({ hideFloorCards: this.hideFloorInput.checked }, true);
    });

    this.removeBlockedInput?.addEventListener('change', () => {
      if (!this.removeBlockedInput) return;
      this.options.onConfigPatch({ removeBlockedCards: this.removeBlockedInput.checked }, true);
    });

    this.signalFusionInput?.addEventListener('change', () => {
      if (!this.signalFusionInput) return;
      this.options.onConfigPatch({ enableSignalFusion: this.signalFusionInput.checked }, true);
    });

    this.sponsorBlockInput?.addEventListener('change', () => {
      if (!this.sponsorBlockInput) return;
      this.options.onConfigPatch({ enableSponsorBlock: this.sponsorBlockInput.checked }, false);
    });

    this.audioGuardInput?.addEventListener('change', () => {
      if (!this.audioGuardInput) return;
      this.options.onConfigPatch({ enableAudioStyleGuard: this.audioGuardInput.checked }, false);
    });

    this.audioClapInput?.addEventListener('change', () => {
      if (!this.audioClapInput) return;
      const enabled = this.audioClapInput.checked;
      if (this.clapStatusEl) {
        this.clapStatusEl.textContent = enabled ? '下载/加载中…' : '未开启';
        this.clapStatusEl.style.color = enabled ? '#fbbf24' : '#94a3b8';
      }
      this.options.onConfigPatch({ enableAudioClap: enabled }, false);
    });

    this.hoverAudioInput?.addEventListener('change', () => {
      if (!this.hoverAudioInput) return;
      this.options.onConfigPatch({ enableHoverAudioPreview: this.hoverAudioInput.checked }, false);
    });

    this.debugModeInput?.addEventListener('change', () => {
      if (!this.debugModeInput) return;
      this.options.onConfigPatch({ debugMode: this.debugModeInput.checked }, true);
    });

    this.isolatePlatformInput?.addEventListener('change', () => {
      if (!this.isolatePlatformInput) return;
      this.options.onConfigPatch(
        { isolatePlatformMemory: this.isolatePlatformInput.checked },
        true,
      );
    });

    this.petBtnEl?.addEventListener('click', () => {
      if (this.suppressNextClick) {
        this.suppressNextClick = false;
        return;
      }
      this.updateAnchorSide();
      this.isOpen = !this.isOpen;
      this.drawerEl?.classList.toggle('open', this.isOpen);
      if (this.isOpen) {
        this.options.onRequestRefreshStatus();
      }
    });

    this.thresholdInput?.addEventListener('input', () => {
      if (!this.thresholdInput || !this.thresholdValEl) return;
      const val = Number(this.thresholdInput.value);
      this.thresholdValEl.textContent = val.toFixed(2);
      this.options.onConfigPatch({ l2Threshold: val }, true);
    });

    this.alphaInput?.addEventListener('input', () => {
      if (!this.alphaInput || !this.alphaValEl) return;
      const val = Number(this.alphaInput.value);
      this.alphaValEl.textContent = val.toFixed(2);
      this.options.onConfigPatch({ positiveAlpha: val }, true);
    });

    this.posMinSimInput?.addEventListener('input', () => {
      if (!this.posMinSimInput || !this.posMinSimValEl) return;
      const val = Number(this.posMinSimInput.value);
      this.posMinSimValEl.textContent = val.toFixed(2);
      this.options.onConfigPatch({ positiveMinSim: val }, true);
    });

    this.skinPickerEl?.addEventListener('click', (event) => {
      const delBtn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-del-custom-skin]');
      if (delBtn) {
        event.stopPropagation();
        const delId = delBtn.dataset.delCustomSkin as `custom:${string}` | undefined;
        if (delId) {
          void this.options.onDeleteCustomSkin(delId);
        }
        return;
      }
      const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-skin]');
      const skinId = btn?.dataset.skin as PetSkinId | undefined;
      if (!skinId || skinId === this.activeSkin.id) return;
      this.applySkin(skinId);
      this.options.onSkinChange(skinId);
    });

    const customPickBtn = shadow.querySelector<HTMLButtonElement>('[data-role="custom-pet-pick"]');
    const customSaveBtn = shadow.querySelector<HTMLButtonElement>('[data-role="custom-pet-save"]');
    const customCancelBtn = shadow.querySelector<HTMLButtonElement>('[data-role="custom-pet-cancel"]');

    customPickBtn?.addEventListener('click', () => {
      this.customPetFileInput?.click();
    });

    this.petScaleInput?.addEventListener('input', () => {
      const next = Number(this.petScaleInput?.value ?? 1.2);
      this.applyPetScale(next);
    });
    this.petScaleInput?.addEventListener('change', () => {
      const next = this.applyPetScale(Number(this.petScaleInput?.value ?? 1.2));
      this.options.onConfigPatch({ petScale: next }, false);
    });

    // Quick resize gesture: Alt + scroll wheel while hovering over the pet.
    let wheelSaveTimer: number | null = null;
    this.petBtnEl?.addEventListener(
      'wheel',
      (e) => {
        if (!e.altKey) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.1 : -0.1;
        const next = this.applyPetScale(this.petScale + delta);
        if (wheelSaveTimer !== null) window.clearTimeout(wheelSaveTimer);
        wheelSaveTimer = window.setTimeout(() => {
          wheelSaveTimer = null;
          this.options.onConfigPatch({ petScale: next }, false);
        }, 280);
      },
      { passive: false },
    );

    this.customPetFileInput?.addEventListener('change', () => {
      const files = Array.from(this.customPetFileInput?.files ?? []);
      if (files.length === 0) return;
      void this.handleCustomPetFilesSelected(files).finally(() => {
        if (this.customPetFileInput) this.customPetFileInput.value = '';
      });
    });

    customCancelBtn?.addEventListener('click', () => {
      this.pendingCustomImageUrl = '';
      this.pendingCustomPoses = undefined;
      this.customPetEditorEl?.classList.remove('open');
      if (this.customPetMsgEl) this.customPetMsgEl.textContent = '';
    });

    customSaveBtn?.addEventListener('click', () => {
      if (!this.pendingCustomImageUrl) return;
      const name = this.customPetNameInput?.value.trim().slice(0, 12) || '我的宠物';
      const palette =
        (this.customPetPaletteSelect?.value as CustomPalettePresetId | undefined) ?? 'warm-paper';
      const motionStyle =
        (this.customPetMotionSelect?.value as PetMotionStyle | undefined) ?? 'bouncy';
      const poses = this.pendingCustomPoses;
      const poseCount = poses ? Object.values(poses).filter(Boolean).length : 1;
      const record: CustomPetSkinRecord = {
        id: `custom:${Date.now()}`,
        name,
        palette,
        motionStyle,
        imageDataUrl: this.pendingCustomImageUrl,
        poses,
        createdAt: Date.now(),
      };
      this.pendingCustomImageUrl = '';
      this.pendingCustomPoses = undefined;
      this.customPetEditorEl?.classList.remove('open');
      void this.options.onSaveCustomSkin(record).then(() => {
        if (this.customPetMsgEl) {
          this.customPetMsgEl.classList.remove('error');
          this.customPetMsgEl.textContent =
            poseCount > 1
              ? `已导入并切换到「${name}」（${poseCount} 动作）`
              : `已导入并切换到「${name}」`;
        }
      });
    });

    this.customPetExportBtn?.addEventListener('click', () => {
      if (!isCustomPetSkinId(this.activeSkin.id)) return;
      const rec = getCustomPetSkinRecords().find((r) => r.id === this.activeSkin.id);
      if (!rec) return;
      const payload = {
        schema: 'at-pet-theme-pack/v2',
        name: rec.name,
        palette: rec.palette,
        motionStyle: rec.motionStyle,
        imageDataUrl: rec.imageDataUrl,
        ...(rec.poses ? { poses: rec.poses } : {}),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `at-pet-skin-${rec.name}.json`;
      a.click();
      URL.revokeObjectURL(url);
      if (this.customPetMsgEl) {
        this.customPetMsgEl.classList.remove('error');
        this.customPetMsgEl.textContent = `已导出主题包 at-pet-skin-${rec.name}.json`;
      }
    });

    const syncPullBtn = shadow.querySelector<HTMLButtonElement>('[data-role="sync-pull-btn"]');
    const syncNowBtn = shadow.querySelector<HTMLButtonElement>('[data-role="sync-now-btn"]');
    const exportBtn = shadow.querySelector<HTMLButtonElement>('[data-role="export-btn"]');
    const importBtn = shadow.querySelector<HTMLButtonElement>('[data-role="import-btn"]');

    syncPullBtn?.addEventListener('click', () => {
      void this.handleSyncNow('pull');
    });

    syncNowBtn?.addEventListener('click', () => {
      void this.handleSyncNow('both');
    });

    exportBtn?.addEventListener('click', () => {
      void this.handleExport();
    });

    importBtn?.addEventListener('click', () => {
      this.importInputEl?.click();
    });

    this.importInputEl?.addEventListener('change', () => {
      const file = this.importInputEl?.files?.[0];
      if (!file) return;
      void this.handleImport(file).finally(() => {
        if (this.importInputEl) this.importInputEl.value = '';
      });
    });
  }

  private setupDrag(): void {
    const btn = this.petBtnEl;
    const host = this.host;
    if (!btn || !host) return;

    // Restore saved corner position if user dragged the pet previously.
    try {
      const saved = window.localStorage.getItem('afp-pet-pos');
      if (saved) {
        const parsed = JSON.parse(saved) as { right?: number; bottom?: number };
        if (typeof parsed.right === 'number' && typeof parsed.bottom === 'number') {
          const maxRight = Math.max(8, window.innerWidth - 110);
          const maxBottom = Math.max(8, window.innerHeight - 110);
          host.style.right = `${Math.min(maxRight, Math.max(8, Math.round(parsed.right)))}px`;
          host.style.bottom = `${Math.min(maxBottom, Math.max(8, Math.round(parsed.bottom)))}px`;
        }
      }
    } catch {
      // Ignore storage access failures in restricted frames.
    }

    let pointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let startRight = 24;
    let startBottom = 24;
    let dragged = false;

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.lastInteractAt = Date.now();
      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      const rect = host.getBoundingClientRect();
      startRight = Math.max(8, window.innerWidth - rect.right);
      startBottom = Math.max(8, window.innerHeight - rect.bottom);
      dragged = false;
      btn.setPointerCapture(pointerId);
    });

    btn.addEventListener('pointermove', (e) => {
      if (pointerId !== e.pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dragged && Math.hypot(dx, dy) > 5) {
        dragged = true;
        this.isDraggingPet = true;
        btn.classList.add('dragging');
        this.setLifeMood('curious');
      }
      if (!dragged) return;
      const vx = e.clientX - lastX;
      lastX = e.clientX;
      const tilt = Math.max(-18, Math.min(18, vx * 0.9));
      btn.style.setProperty('--drag-tilt', `${tilt.toFixed(1)}deg`);

      const maxRight = Math.max(8, window.innerWidth - 110);
      const maxBottom = Math.max(8, window.innerHeight - 110);
      const nextRight = Math.min(maxRight, Math.max(8, startRight - dx));
      const nextBottom = Math.min(maxBottom, Math.max(8, startBottom - dy));
      host.style.right = `${Math.round(nextRight)}px`;
      host.style.bottom = `${Math.round(nextBottom)}px`;
    });

    const finishDrag = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return;
      if (btn.hasPointerCapture(pointerId)) {
        btn.releasePointerCapture(pointerId);
      }
      pointerId = null;
      this.isDraggingPet = false;
      btn.classList.remove('dragging');
      btn.style.setProperty('--drag-tilt', '0deg');
      if (dragged) {
        this.suppressNextClick = true;
        try {
          const right = Number.parseInt(host.style.right || '24', 10);
          const bottom = Number.parseInt(host.style.bottom || '24', 10);
          if (Number.isFinite(right) && Number.isFinite(bottom)) {
            window.localStorage.setItem('afp-pet-pos', JSON.stringify({ right, bottom }));
          }
        } catch {
          // Ignore storage errors.
        }
        this.triggerPetHappy(950);
      }
      this.updateAnchorSide();
    };

    btn.addEventListener('pointerup', finishDrag);
    btn.addEventListener('pointercancel', finishDrag);
    window.addEventListener('resize', () => this.updateAnchorSide(), { passive: true });
    this.updateAnchorSide();
  }

  private updateAnchorSide(): void {
    if (!this.wrapEl || !this.host) return;
    const rect = this.host.getBoundingClientRect();
    const nearLeft = rect.left < 360;
    const nearTop = rect.top < 420;
    this.wrapEl.classList.toggle('anchor-left', nearLeft);
    this.wrapEl.classList.toggle('anchor-top', nearTop);
  }

  /**
   * Show the pet hover quick-capture dock ONLY on single-video playback contexts
   * (never on multi-card list pages) and display which exact video is being heard.
   */
  setActiveVideoContext(title: string | null): void {
    const clean = title?.trim() ?? '';
    this.activeVideoTitle = clean || null;
    if (!this.petQuickDockEl) return;
    this.petQuickDockEl.classList.toggle('has-target', Boolean(this.activeVideoTitle));
    this.refreshDockTargetLabel();
  }

  private refreshDockTargetLabel(): void {
    if (!this.petDockTargetEl) return;
    if (this.currentMood === 'listening') {
      const t = this.listeningTitle || this.activeVideoTitle || '当前视频配乐';
      const label = t.length > 18 ? `${t.slice(0, 18)}…` : t;
      this.petDockTargetEl.textContent = `🎧 偷听中：《${label}》`;
      this.petDockTargetEl.title = `正在偷听：${t}`;
      return;
    }
    if (this.activeVideoTitle) {
      const label =
        this.activeVideoTitle.length > 18
          ? `${this.activeVideoTitle.slice(0, 18)}…`
          : this.activeVideoTitle;
      this.petDockTargetEl.textContent = `🎧 正在听：《${label}》`;
      this.petDockTargetEl.title = `当前识别目标：${this.activeVideoTitle}`;
    }
  }

  updateListeningSpectrum(bars: number[]): void {
    if (this.currentMood === 'listening' && this.petBtnEl?.classList.contains('skin-pikachu')) {
      // Follow changes in the lowest four EQ bands without a second audio stream.
      const bass = ((bars[0] ?? 0) + (bars[1] ?? 0) + (bars[2] ?? 0) + (bars[3] ?? 0)) / 4;
      const pulse = Math.min(1, Math.max(0, (bass - this.pikaBassLevel) * 4));
      this.pikaBassLevel += (bass - this.pikaBassLevel) * 0.35;
      this.petBtnEl.style.setProperty('--pika-beat', `${(pulse * 1.8).toFixed(2)}%`);
      const now = performance.now();
      const interval = now - this.pikaLastBeat;
      if (pulse > 0.45 && (this.pikaLastBeat === 0 || interval >= 350)) {
        if (this.pikaLastBeat && interval <= 1000) {
          // One beat per half-swing. Change speed without restarting the animation.
          const sway = this.petBtnEl.querySelector('.pet-sprite')?.getAnimations()
            .find(a => a instanceof CSSAnimation && a.animationName === 'pikaListenSway');
          sway?.updatePlaybackRate(700 / interval);
        }
        this.pikaLastBeat = now;
      }
    }
    if (this.petEqBarEls.length === 0) return;
    for (let i = 0; i < this.petEqBarEls.length; i++) {
      const v = bars[i] ?? 0.12;
      const pct = Math.max(12, Math.min(100, Math.round(v * 100)));
      this.petEqBarEls[i].style.height = `${pct}%`;
    }
  }

  /**
   * Lightweight Pet Life FSM:
   * - Hover: signature curious head-tilt pose
   * - Head rub (pointer wiggle on pet) or Right-click: signature happy pose + hearts
   * - Idle >= 60s: cozy sleeping pose + Zzz
   * - Occasional idle patrol (~35% every 14s): signature 180° head-turn patrol pose
   */
  private setupPetLife(): void {
    const btn = this.petBtnEl;
    if (!btn) return;

    let rubTravel = 0;
    let lastRubX: number | null = null;
    let lastRubY: number | null = null;
    let lastHappyAt = 0;

    btn.addEventListener('pointerenter', () => {
      this.isHovered = true;
      this.lastInteractAt = Date.now();
      rubTravel = 0;
      lastRubX = null;
      lastRubY = null;
      if (!this.isBusyMood() && !this.isDraggingPet) {
        this.setLifeMood('curious');
      }
    });

    btn.addEventListener('pointermove', (e) => {
      if (this.isDraggingPet || this.isBusyMood()) return;
      this.lastInteractAt = Date.now();
      if (lastRubX !== null && lastRubY !== null) {
        rubTravel += Math.hypot(e.clientX - lastRubX, e.clientY - lastRubY);
        if (rubTravel >= 72 && Date.now() - lastHappyAt > 1800) {
          rubTravel = 0;
          lastHappyAt = Date.now();
          this.triggerPetHappy(1550);
        }
      }
      lastRubX = e.clientX;
      lastRubY = e.clientY;
    });

    btn.addEventListener('pointerleave', () => {
      this.isHovered = false;
      rubTravel = 0;
      lastRubX = null;
      lastRubY = null;
      if (this.currentMood === 'curious' && !this.isDraggingPet) {
        this.setLifeMood('idle');
      }
    });

    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.lastInteractAt = Date.now();
      this.triggerPetHappy(1600);
    });

    this.lifeTimer = window.setInterval(() => {
      if (this.isHovered || this.isDraggingPet || this.isBusyMood() || this.isOpen) return;
      const idleMs = Date.now() - this.lastInteractAt;
      if (idleMs >= 60_000) {
        if (this.currentMood !== 'sleeping') {
          this.setLifeMood('sleeping');
        }
        return;
      }
      if (this.currentMood === 'idle' && Math.random() < 0.35) {
        this.setLifeMood('turn');
        this.animTimer = window.setTimeout(() => {
          if (this.currentMood === 'turn' && !this.isHovered && !this.isDraggingPet) {
            this.setLifeMood('idle');
          }
          this.animTimer = null;
        }, 2400);
      }
    }, 14_000);
  }

  private isBusyMood(): boolean {
    return (
      this.currentMood === 'eating' ||
      this.currentMood === 'spitting' ||
      this.currentMood === 'listening' ||
      this.currentMood === 'disgusted' ||
      this.currentMood === 'happy'
    );
  }

  private setLifeMood(mood: PetMood): void {
    if (!this.petBtnEl || this.currentMood === mood) return;
    this.currentMood = mood;
    this.petBtnEl.classList.remove(
      'eating',
      'spitting',
      'listening',
      'disgusted',
      'curious',
      'happy',
      'turn',
      'sleeping',
    );
    if (mood !== 'idle') {
      void this.petBtnEl.offsetWidth;
      this.petBtnEl.classList.add(mood);
    }
    this.replaceSvg(mood);
  }

  private triggerPetHappy(durationMs = 1500): void {
    if (!this.petBtnEl) return;
    if (this.animTimer !== null) {
      window.clearTimeout(this.animTimer);
    }
    this.setLifeMood('happy');
    this.animTimer = window.setTimeout(() => {
      this.animTimer = null;
      if (this.currentMood === 'happy') {
        this.setLifeMood(this.isHovered ? 'curious' : 'idle');
      }
    }, durationMs);
  }

  private async handleCustomPetFilesSelected(files: File[]): Promise<void> {
    if (this.customPetMsgEl) {
      this.customPetMsgEl.classList.remove('error');
      this.customPetMsgEl.textContent = '';
    }
    const first = files[0];
    if (!first) return;

    if (
      files.length === 1 &&
      (first.name.toLowerCase().endsWith('.json') || first.type === 'application/json')
    ) {
      try {
        const text = await first.text();
        const parsed = JSON.parse(text) as Partial<CustomPetSkinRecord> & { schema?: string };
        const cleanPoses: Partial<PetPoseSet> = {};
        if (parsed.poses && typeof parsed.poses === 'object') {
          const slots: Array<keyof PetPoseSet> = [
            'idle',
            'curious',
            'happy',
            'turn',
            'listening',
            'disgusted',
            'sleeping',
          ];
          for (const slot of slots) {
            const val = parsed.poses[slot];
            if (typeof val === 'string' && val.startsWith('data:image/')) {
              cleanPoses[slot] = val;
            }
          }
        }
        const idleUrl =
          cleanPoses.idle ||
          (typeof parsed.imageDataUrl === 'string' && parsed.imageDataUrl.startsWith('data:image/')
            ? parsed.imageDataUrl
            : '');
        if (!idleUrl) {
          throw new Error('JSON 中缺少有效的宠物图片数据（imageDataUrl 或 poses.idle）');
        }
        const palette: CustomPalettePresetId =
          parsed.palette && parsed.palette in CUSTOM_PALETTE_PRESETS
            ? parsed.palette
            : 'warm-paper';
        const motionStyle: PetMotionStyle =
          parsed.motionStyle === 'floaty' || parsed.motionStyle === 'calm'
            ? parsed.motionStyle
            : 'bouncy';
        const name = (parsed.name ?? first.name.replace(/\.json$/i, '')).trim().slice(0, 12) || '自制宠物';
        const poseKeys = Object.keys(cleanPoses);
        const record: CustomPetSkinRecord = {
          id: `custom:${Date.now()}`,
          name,
          palette,
          motionStyle,
          imageDataUrl: idleUrl,
          poses: poseKeys.length > 0 ? { ...cleanPoses, idle: idleUrl } : undefined,
          createdAt: Date.now(),
        };
        await this.options.onSaveCustomSkin(record);
        if (this.customPetMsgEl) {
          this.customPetMsgEl.textContent =
            poseKeys.length > 1
              ? `已导入主题包「${name}」（${poseKeys.length} 动作）`
              : `已导入主题包「${name}」`;
        }
      } catch (err) {
        if (this.customPetMsgEl) {
          this.customPetMsgEl.classList.add('error');
          this.customPetMsgEl.textContent =
            err instanceof Error ? `导入失败：${err.message}` : '主题包 JSON 格式无效';
        }
      }
      return;
    }

    try {
      const inferPoseSlot = (filename: string): keyof PetPoseSet | null => {
        const lower = filename.toLowerCase();
        if (/(sleep|nap|zzz|rest|睡|打盹)/.test(lower)) return 'sleeping';
        if (/(disgust|angry|mad|cover|ear|no|嫌|捂耳|气)/.test(lower)) return 'disgusted';
        if (/(listen|music|dj|hear|听|歌)/.test(lower)) return 'listening';
        if (/(happy|joy|cheer|eat|laugh|喜|开心|笑|吃)/.test(lower)) return 'happy';
        if (/(curious|think|tilt|wonder|好奇|歪头|问)/.test(lower)) return 'curious';
        if (/(turn|patrol|walk|巡)/.test(lower)) return 'turn';
        if (/(idle|base|stand|default|待机|默认)/.test(lower)) return 'idle';
        return null;
      };

      const encoded: Array<{ name: string; url: string }> = [];
      for (const f of files.slice(0, 8)) {
        const url = await this.readOrResizeCustomSprite(f);
        encoded.push({ name: f.name, url });
      }

      if (encoded.length === 1) {
        this.pendingCustomImageUrl = encoded[0].url;
        this.pendingCustomPoses = undefined;
      } else {
        const poses: Partial<PetPoseSet> = {};
        for (const item of encoded) {
          const slot = inferPoseSlot(item.name);
          if (slot && !poses[slot]) {
            poses[slot] = item.url;
          }
        }
        const idleUrl = poses.idle ?? encoded[0].url;
        poses.idle = idleUrl;
        this.pendingCustomImageUrl = idleUrl;
        this.pendingCustomPoses = poses;
        if (this.customPetMsgEl) {
          const matched = Object.keys(poses).length;
          this.customPetMsgEl.textContent = `已按文件名识别 ${matched} 个动作姿态，起个名字即可保存`;
        }
      }

      if (this.customPetPreviewEl) this.customPetPreviewEl.src = this.pendingCustomImageUrl;
      if (this.customPetNameInput) {
        const baseName = first.name
          .replace(/\.[^.]+$/, '')
          .replace(/[-_](idle|base|happy|curious|listening|disgusted|sleeping|turn)$/i, '')
          .slice(0, 10);
        this.customPetNameInput.value = baseName || '我的宠物';
      }
      this.customPetEditorEl?.classList.add('open');
    } catch {
      if (this.customPetMsgEl) {
        this.customPetMsgEl.classList.add('error');
        this.customPetMsgEl.textContent = '图片读取失败，请选 PNG / WebP / GIF / JPG 图片';
      }
    }
  }

  private readOrResizeCustomSprite(file: File): Promise<string> {
    const lower = file.name.toLowerCase();
    // Preserve animated GIF / WebP directly without flattening frames onto a static canvas.
    const preserveAnimation =
      (file.type === 'image/gif' || lower.endsWith('.gif') || file.type === 'image/webp' || lower.endsWith('.webp')) &&
      file.size <= 1_800_000;
    if (preserveAnimation) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('read failed'));
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(file);
      });
    }
    return this.resizeImageTo512Png(file);
  }

  private resizeImageTo512Png(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read failed'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('decode failed'));
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = 512;
          canvas.height = 512;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('no canvas context'));
            return;
          }
          const maxDim = 480;
          const scale = Math.min(maxDim / img.width, maxDim / img.height);
          const nw = Math.max(1, Math.round(img.width * scale));
          const nh = Math.max(1, Math.round(img.height * scale));
          ctx.clearRect(0, 0, 512, 512);
          ctx.drawImage(img, Math.round((512 - nw) / 2), Math.round((512 - nh) / 2), nw, nh);
          resolve(canvas.toDataURL('image/png'));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  refreshSkinPicker(): void {
    if (!this.skinPickerEl) return;
    const allSkins = getAllPetSkins();
    this.skinPickerEl.innerHTML = allSkins
      .map((skin) => {
        const isCustom = isCustomPetSkinId(skin.id);
        const delHtml = isCustom
          ? `<button type="button" class="skin-del-btn" data-del-custom-skin="${skin.id}" title="删除此自定义宠物">×</button>`
          : '';
        return `
          <button type="button" class="skin-btn ${skin.id === this.activeSkin.id ? 'active' : ''}" data-skin="${skin.id}">
            ${delHtml}
            ${skin.renderVisual('idle', 'skin-thumb')}
            <span>${skin.name}</span>
          </button>`;
      })
      .join('');
    if (this.customPetExportBtn) {
      this.customPetExportBtn.style.display = isCustomPetSkinId(this.activeSkin.id) ? '' : 'none';
    }
  }

  private setBackupMessage(text: string, isError = false): void {
    if (!this.backupMsgEl) return;
    this.backupMsgEl.textContent = text;
    this.backupMsgEl.classList.toggle('error', isError);
  }

  private async handleSyncNow(direction: 'both' | 'pull' = 'both'): Promise<void> {
    this.setBackupMessage(
      direction === 'pull'
        ? '⬇️ 正在从 Chrome 云端拉取并合并…'
        : '🔄 正在拉取云端并合并上传…',
    );
    try {
      const res = await this.options.onSyncNow(direction);
      if (!res?.ok) {
        this.setBackupMessage(res?.error ?? '云同步失败，请检查 Chrome 登录状态', true);
        return;
      }
      const pulledVecs = res.pulledVectors ?? 0;
      const pulledBgm = res.pulledBgm ?? 0;
      const pulledVp = res.pulledVoiceprints ?? 0;
      const pulledBgmText = pulledBgm > 0 ? `、${pulledBgm} 条音轨` : '';
      const pulledVpText = pulledVp > 0 ? `、${pulledVp} 条音色` : '';
      if (direction === 'pull') {
        if ((res.remoteVectors ?? 0) === 0 && pulledBgm === 0 && pulledVp === 0) {
          this.setBackupMessage('云端暂无备份（请先在旧电脑点「双向同步」，并确认同一 Chrome 账号）', true);
        } else if (pulledVecs > 0 || pulledBgm > 0 || pulledVp > 0) {
          this.setBackupMessage(`已从云端拉取 ${pulledVecs} 条样本${pulledBgmText}${pulledVpText}并合并到本地`);
        } else {
          this.setBackupMessage(`本地已是最新（云端共 ${res.remoteVectors ?? 0} 条样本）`);
        }
      } else {
        const bgmText =
          typeof res.syncedBgm === 'number' && res.syncedBgm > 0
            ? ` · ${res.syncedBgm} 条音轨`
            : '';
        const vpText =
          typeof res.syncedVoiceprints === 'number' && res.syncedVoiceprints > 0
            ? ` · ${res.syncedVoiceprints} 条音色`
            : '';
        this.setBackupMessage(
          `双向同步完成：拉取 ${pulledVecs} 条${pulledBgmText}${pulledVpText}，云端共 ${res.syncedVectors} 条样本${bgmText}${vpText}`,
        );
      }
      this.options.onRequestRefreshStatus();
    } catch {
      this.setBackupMessage('云同步失败，请稍后重试', true);
    }
  }

  private async handleExport(): Promise<void> {
    try {
      const res = await this.options.onExportData();
      if (!res?.ok || !res.data) {
        this.setBackupMessage('导出失败，请稍后重试', true);
        return;
      }
      const dateStr = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(res.data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `at-pet-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      const bgmCount = res.data.bgmFingerprints?.length ?? 0;
      const vpCount = res.data.voiceprints?.length ?? 0;
      const bgmPart = bgmCount > 0 ? `、${bgmCount} 条音轨` : '';
      const vpPart = vpCount > 0 ? `、${vpCount} 条音色` : '';
      this.setBackupMessage(`已导出 ${res.data.vectors.length} 条样本${bgmPart}${vpPart}`);
    } catch {
      this.setBackupMessage('导出失败，请检查权限', true);
    }
  }

  private async handleImport(file: File): Promise<void> {
    let parsed: PetDataBackup;
    try {
      const text = (await file.text()).replace(/^\uFEFF/, '');
      parsed = JSON.parse(text) as PetDataBackup;
    } catch {
      this.setBackupMessage('导入失败：无法解析 JSON 文件', true);
      return;
    }

    try {
      const res = await this.options.onImportData(parsed);
      if (!res?.ok) {
        this.setBackupMessage(res?.error ?? '导入失败：文件格式无效', true);
        return;
      }
      const bgmPart =
        typeof res.importedBgm === 'number' && res.importedBgm > 0
          ? `、${res.importedBgm} 条音轨`
          : '';
      const vpPart =
        typeof res.importedVoiceprints === 'number' && res.importedVoiceprints > 0
          ? `、${res.importedVoiceprints} 条音色`
          : '';
      this.setBackupMessage(
        `已导入 ${res.importedVectors} 条样本、${res.importedRules} 条规则${bgmPart}${vpPart}`,
      );
      this.options.onRequestRefreshStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('Extension context invalidated') ||
        msg.includes('Receiving end does not exist') ||
        msg.includes('Could not establish connection')
      ) {
        this.setBackupMessage('扩展刚更新，请先按 F5 刷新页面后再导入', true);
      } else {
        this.setBackupMessage(`导入失败：${msg || '后台通信异常'}`, true);
      }
    }
  }

  private async loadNegativeBank(reset: boolean): Promise<void> {
    if (!this.options.onListNegativeVectors || !this.negBankListEl) return;
    const offset = reset ? 0 : this.negBankItems.length;
    if (reset) {
      this.negBankListEl.innerHTML = '<span class="empty-hint">加载中…</span>';
    }
    try {
      const res = await this.options.onListNegativeVectors({
        query: this.negBankQuery,
        sort: this.negBankSort,
        offset,
        limit: 20,
      });
      this.negBankItems = reset ? res.items : [...this.negBankItems, ...res.items];
      this.negBankTotal = res.total;
      this.negBankHasMore = res.hasMore;
      this.renderNegativeBank();
    } catch {
      if (reset && this.negBankListEl) {
        this.negBankListEl.innerHTML = '<span class="empty-hint">加载失败，请重试</span>';
      }
    }
  }

  private renderNegativeBank(): void {
    if (!this.negBankListEl) return;
    this.negBankListEl.replaceChildren();
    if (this.negBankItems.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'empty-hint';
      empty.textContent = this.negBankQuery ? '没有匹配的已投喂样本' : '暂无已投喂样本';
      this.negBankListEl.appendChild(empty);
    } else {
      for (const item of this.negBankItems) {
        const row = document.createElement('div');
        row.className = 'neg-bank-row';

        const title = document.createElement('span');
        title.className = 'neg-bank-title';
        title.textContent = item.text;
        title.title = `${item.text}\n拦截 ${item.hitCount} 次 · 误杀 ${item.spitCount} 次 · 权重 ${item.weight.toFixed(2)}`;

        const meta = document.createElement('span');
        meta.className = 'neg-bank-meta';
        meta.textContent = item.hitCount > 0 ? `拦 ${item.hitCount}` : '新投喂';

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'neg-bank-del';
        del.dataset.delNegVec = item.id;
        del.title = '永久移除该已投喂样本';
        del.textContent = '×';

        row.append(title, meta, del);
        this.negBankListEl.appendChild(row);
      }
    }
    if (this.negBankMoreBtn) {
      const remaining = Math.max(0, this.negBankTotal - this.negBankItems.length);
      this.negBankMoreBtn.style.display = this.negBankHasMore && remaining > 0 ? '' : 'none';
      this.negBankMoreBtn.textContent = `加载更多（剩余 ${remaining} 条）`;
    }
  }

  applyPetScale(scale?: number): number {
    const raw = typeof scale === 'number' && Number.isFinite(scale) ? scale : 1.2;
    const clamped = Math.round(Math.max(0.75, Math.min(2.2, raw)) * 20) / 20;
    this.petScale = clamped;
    if (this.wrapEl) {
      this.wrapEl.style.setProperty('--pet-scale', String(clamped));
    }
    if (this.petScaleInput) {
      this.petScaleInput.value = String(clamped);
    }
    if (this.petScaleValEl) {
      this.petScaleValEl.textContent = `${Math.round(clamped * 100)}%`;
    }
    return clamped;
  }

  applySkin(skinId?: PetSkinId): void {
    const skin = setActivePetSkinId(skinId);
    this.activeSkin = skin;

    if (this.wrapEl) {
      applySkinUiTokens(this.wrapEl, skin);
      this.wrapEl.style.setProperty('--orb-bg', skin.theme.orbBackground);
      this.wrapEl.style.setProperty('--orb-border', skin.theme.orbBorder);
      this.wrapEl.style.setProperty('--orb-hover-border', skin.theme.orbHoverBorder);
      this.wrapEl.style.setProperty('--orb-eat-border', skin.theme.orbEatBorder);
      this.wrapEl.style.setProperty('--orb-shadow', skin.theme.orbShadow);
      this.wrapEl.style.setProperty('--counter-bg', skin.theme.counterBg);
      this.wrapEl.style.setProperty('--counter-color', skin.theme.counterColor);
      this.wrapEl.style.setProperty('--bubble-bg', skin.theme.bubbleBg);
      this.wrapEl.style.setProperty('--bubble-color', skin.theme.bubbleColor);
    }

    if (this.petBtnEl) {
      const motion = skin.motionStyle ?? 'bouncy';
      this.petBtnEl.classList.toggle('layout-mascot', skin.layout === 'mascot');
      this.petBtnEl.classList.toggle('motion-bouncy', motion === 'bouncy');
      this.petBtnEl.classList.toggle('motion-floaty', motion === 'floaty');
      this.petBtnEl.classList.toggle('motion-calm', motion === 'calm');
      for (const s of PET_SKINS) {
        this.petBtnEl.classList.toggle(`skin-${s.id}`, s.id === skin.id);
      }
    }

    if (this.drawerStampEl) {
      this.drawerStampEl.innerHTML = skin.synecdocheSvg;
    }

    if (this.drawerTitleEl) {
      this.drawerTitleEl.textContent = `AT Pet · ${skin.name}`;
    }

    if (this.skinPickerEl) {
      const buttons = this.skinPickerEl.querySelectorAll<HTMLButtonElement>('[data-skin]');
      for (const btn of buttons) {
        btn.classList.toggle('active', btn.dataset.skin === skin.id);
      }
    }

    if (this.customPetExportBtn) {
      this.customPetExportBtn.style.display = isCustomPetSkinId(skin.id) ? '' : 'none';
    }

    preloadSkinPoses(skin);
    this.replaceSvg(this.currentMood);
  }

  syncStatus(status: PetStatus): void {
    if (!status || typeof status.todayEaten !== 'number' || !status.config) {
      this.setDegraded(true);
      return;
    }
    this.todayEaten = status.todayEaten;
    if (this.counterEl) this.counterEl.textContent = String(status.todayEaten);
    if (this.statEatenEl) this.statEatenEl.textContent = String(status.todayEaten);
    if (this.statNegEl) this.statNegEl.textContent = String(status.negativeCount ?? 0);
    if (this.negBankCountEl) this.negBankCountEl.textContent = String(status.negativeCount ?? 0);
    if (this.statPosEl) this.statPosEl.textContent = String(status.positiveCount ?? 0);

    if (status.memoryHealth && this.memHealthSummaryEl) {
      const mh = status.memoryHealth;
      this.memHealthSummaryEl.textContent = `长期慢记忆 ${mh.slowCount} · 短期快记忆 ${mh.fastCount} · 软遗忘 ${mh.softForgotCount} · 已退役 ${mh.evictedCount}`;
      if (this.memPurgeBtn) {
        this.memPurgeBtn.style.display = mh.evictedCount + mh.softForgotCount > 0 ? '' : 'none';
      }
      if (this.memEvictedListEl) {
        this.memEvictedListEl.replaceChildren();
        if (mh.evictedItems.length > 0) {
          this.memEvictedListEl.style.display = '';
          for (const item of mh.evictedItems) {
            const chip = document.createElement('span');
            chip.className = 'rule-chip';
            const txt = document.createElement('span');
            txt.textContent = `已退役: ${item.title}`;
            const restore = document.createElement('button');
            restore.type = 'button';
            restore.dataset.restoreVec = item.id;
            restore.title = `引发误杀 ${item.spitCount} 次被自动退役，点击恢复权重`;
            restore.textContent = '↺';
            chip.append(txt, restore);
            this.memEvictedListEl.appendChild(chip);
          }
        } else {
          this.memEvictedListEl.style.display = 'none';
        }
      }
    }

    this.setDegraded(!status.modelReady, status.backend, status.modelLoading, status.modelError);

    if (typeof status.config.petScale === 'number') {
      this.applyPetScale(status.config.petScale);
    }

    if (this.thresholdInput && this.thresholdValEl) {
      this.thresholdInput.value = String(status.config.l2Threshold);
      this.thresholdValEl.textContent = status.config.l2Threshold.toFixed(2);
    }

    if (this.alphaInput && this.alphaValEl) {
      const alpha = status.config.positiveAlpha ?? DEFAULT_FILTER_CONFIG.positiveAlpha;
      this.alphaInput.value = String(alpha);
      this.alphaValEl.textContent = alpha.toFixed(2);
    }

    if (this.posMinSimInput && this.posMinSimValEl) {
      const minSim = status.config.positiveMinSim ?? DEFAULT_FILTER_CONFIG.positiveMinSim;
      this.posMinSimInput.value = String(minSim);
      this.posMinSimValEl.textContent = minSim.toFixed(2);
    }

    if (status.config.petSkin && status.config.petSkin !== this.activeSkin.id) {
      this.applySkin(status.config.petSkin);
    }

    if (this.syncDislikeInput) {
      this.syncDislikeInput.checked =
        status.config.syncNativeDislike ?? DEFAULT_FILTER_CONFIG.syncNativeDislike;
    }

    if (this.hideAdsInput) {
      this.hideAdsInput.checked = status.config.hideAds ?? DEFAULT_FILTER_CONFIG.hideAds;
    }

    if (this.hideFloorInput) {
      this.hideFloorInput.checked =
        status.config.hideFloorCards ?? DEFAULT_FILTER_CONFIG.hideFloorCards;
    }

    if (this.removeBlockedInput) {
      this.removeBlockedInput.checked =
        status.config.removeBlockedCards ?? DEFAULT_FILTER_CONFIG.removeBlockedCards;
    }

    if (this.signalFusionInput) {
      this.signalFusionInput.checked =
        status.config.enableSignalFusion ?? DEFAULT_FILTER_CONFIG.enableSignalFusion;
    }

    if (this.sponsorBlockInput) {
      this.sponsorBlockInput.checked =
        status.config.enableSponsorBlock ?? DEFAULT_FILTER_CONFIG.enableSponsorBlock;
    }

    if (this.audioGuardInput) {
      this.audioGuardInput.checked =
        status.config.enableAudioStyleGuard ?? DEFAULT_FILTER_CONFIG.enableAudioStyleGuard;
    }

    if (this.audioClapInput) {
      this.audioClapInput.checked =
        status.config.enableAudioClap ?? DEFAULT_FILTER_CONFIG.enableAudioClap;
    }

    if (this.hoverAudioInput) {
      this.hoverAudioInput.checked =
        status.config.enableHoverAudioPreview ?? DEFAULT_FILTER_CONFIG.enableHoverAudioPreview;
    }

    if (this.clapStatusEl) {
      if (status.clapReady) {
        this.clapStatusEl.textContent = '已就绪';
        this.clapStatusEl.style.color = '#34d399';
      } else if (status.clapLoading) {
        this.clapStatusEl.textContent = '下载中…';
        this.clapStatusEl.style.color = '#fbbf24';
      } else if (status.config.enableAudioClap) {
        this.clapStatusEl.textContent = '待加载';
        this.clapStatusEl.style.color = '#fbbf24';
      } else {
        this.clapStatusEl.textContent = '未开启';
        this.clapStatusEl.style.color = '#94a3b8';
      }
    }

    if (this.debugModeInput) {
      this.debugModeInput.checked =
        status.config.debugMode ?? DEFAULT_FILTER_CONFIG.debugMode;
    }

    if (this.isolatePlatformInput) {
      this.isolatePlatformInput.checked =
        status.config.isolatePlatformMemory ?? DEFAULT_FILTER_CONFIG.isolatePlatformMemory ?? false;
    }

    if (this.rulesListEl) {
      this.rulesListEl.replaceChildren();
      const rules = status.rules ?? [];
      if (rules.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'empty-hint';
        empty.textContent = '暂无自定义屏蔽词';
        this.rulesListEl.appendChild(empty);
      } else {
        for (const r of rules) {
          const chip = document.createElement('span');
          chip.className = 'rule-chip';
          const prefix = r.kind === 'author_block' ? '👤 UP:' : '🚫 ';
          const text = document.createElement('span');
          text.textContent = `${prefix}${r.value}`;
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'rule-del';
          del.dataset.delRule = String(r.id);
          del.title = '移除规则';
          del.textContent = '×';
          chip.append(text, del);
          this.rulesListEl.appendChild(chip);
        }
      }
    }

    if (this.posSectionEl && this.posListEl) {
      const pos = status.positiveAnchors ?? [];
      this.posSectionEl.style.display = pos.length > 0 ? '' : 'none';
      this.posListEl.replaceChildren();
      for (const anchor of pos) {
        const chip = document.createElement('span');
        chip.className = 'pos-chip';
        const text = document.createElement('span');
        text.textContent = `🛡 ${anchor.title}`;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'rule-del';
        del.dataset.delVec = anchor.id;
        del.title = '移除该白库保护';
        del.textContent = '×';
        chip.append(text, del);
        this.posListEl.appendChild(chip);
      }
    }

    const voiceGuardEl = this.shadow?.querySelector<HTMLInputElement>('[data-role="voiceprint-guard"]');
    if (voiceGuardEl) {
      voiceGuardEl.checked = status.config.enableVoiceprintGuard ?? true;
    }
    const slopRhetoricEl = this.shadow?.querySelector<HTMLInputElement>(
      '[data-role="slop-rhetoric-guard"]',
    );
    if (slopRhetoricEl) {
      slopRhetoricEl.checked = status.config.enableSlopRhetoricGuard ?? true;
    }
    const voiceListEl = this.shadow?.querySelector<HTMLElement>('[data-role="voiceprint-list"]');
    if (voiceListEl) {
      voiceListEl.replaceChildren();
      const vps = status.voiceprints ?? [];
      for (const vp of vps) {
        const row = document.createElement('div');
        row.style.cssText =
          'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border-radius:8px;border:1px solid var(--at-border);background:var(--at-surface-soft,rgba(0,0,0,0.02));font-size:11px;';
        if (vp.severity === 'off') {
          row.style.opacity = '0.58';
        }

        const labelEl = document.createElement('span');
        const shortLabel = vp.label.replace(/^AI\s*(男声|女声)\s*·\s*/, '');
        labelEl.textContent = vp.isPreset ? shortLabel : `${shortLabel}（自录）`;
        labelEl.title = vp.label;
        labelEl.style.cssText =
          'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--at-text);';

        const seg = document.createElement('div');
        seg.style.cssText = 'display:inline-flex;align-items:center;gap:2px;flex-shrink:0;';

        const modes: Array<{ key: 'penalty' | 'block' | 'off'; label: string; activeBg: string; activeColor: string; activeBorder: string }> = [
          {
            key: 'penalty',
            label: '联合',
            activeBg: 'rgba(251, 191, 36, 0.22)',
            activeColor: '#b45309',
            activeBorder: 'rgba(217, 119, 6, 0.55)',
          },
          {
            key: 'block',
            label: '强拦',
            activeBg: 'rgba(244, 63, 94, 0.2)',
            activeColor: '#be123c',
            activeBorder: 'rgba(244, 63, 94, 0.55)',
          },
          {
            key: 'off',
            label: '关',
            activeBg: 'rgba(148, 163, 184, 0.22)',
            activeColor: 'var(--at-muted)',
            activeBorder: 'rgba(148, 163, 184, 0.5)',
          },
        ];

        for (const m of modes) {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = m.label;
          b.dataset.setVp = vp.id;
          b.dataset.vpNext = m.key;
          const isActive = vp.severity === m.key;
          b.style.cssText = `padding:2px 6px;border-radius:5px;font-size:10px;line-height:1.2;cursor:pointer;border:1px solid ${
            isActive ? m.activeBorder : 'transparent'
          };background:${isActive ? m.activeBg : 'transparent'};color:${
            isActive ? m.activeColor : 'var(--at-muted)'
          };font-weight:${isActive ? '700' : '400'};`;
          seg.appendChild(b);
        }

        if (!vp.isPreset) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'rule-del';
          del.dataset.delVp = vp.id;
          del.title = '删除自定义声纹';
          del.textContent = '×';
          seg.appendChild(del);
        }

        row.append(labelEl, seg);
        voiceListEl.appendChild(row);
      }
    }

    if (this.bgmListEl) {
      const bgms = status.bgmFingerprints ?? [];
      this.bgmListEl.replaceChildren();
      if (bgms.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'empty-hint';
        empty.textContent = '暂无已收录 BGM（已内置 Sold Out 等常见滥用歌名）';
        this.bgmListEl.appendChild(empty);
      } else {
        for (const b of bgms) {
          const row = document.createElement('div');
          row.style.cssText =
            'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border-radius:8px;border:1px solid var(--at-border);background:var(--at-surface-soft,rgba(0,0,0,0.02));font-size:11px;';

          const labelEl = document.createElement('span');
          labelEl.textContent = b.embedder === 'clap' ? `${b.label}（CLAP）` : b.label;
          labelEl.title = b.label;
          labelEl.style.cssText =
            'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--at-text);';

          const seg = document.createElement('div');
          seg.style.cssText = 'display:inline-flex;align-items:center;gap:2px;flex-shrink:0;';

          const modes: Array<{
            key: 'penalty' | 'block';
            label: string;
            activeBg: string;
            activeColor: string;
            activeBorder: string;
          }> = [
            {
              key: 'penalty',
              label: '联合',
              activeBg: 'rgba(251, 191, 36, 0.22)',
              activeColor: '#b45309',
              activeBorder: 'rgba(217, 119, 6, 0.55)',
            },
            {
              key: 'block',
              label: '强拦',
              activeBg: 'rgba(244, 63, 94, 0.2)',
              activeColor: '#be123c',
              activeBorder: 'rgba(244, 63, 94, 0.55)',
            },
          ];

          const currSev: 'block' | 'penalty' = b.severity === 'penalty' ? 'penalty' : 'block';
          for (const m of modes) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = m.label;
            btn.dataset.setBgm = b.id;
            btn.dataset.bgmNext = m.key;
            const isActive = currSev === m.key;
            btn.style.cssText = `padding:2px 6px;border-radius:5px;font-size:10px;line-height:1.2;cursor:pointer;border:1px solid ${
              isActive ? m.activeBorder : 'transparent'
            };background:${isActive ? m.activeBg : 'transparent'};color:${
              isActive ? m.activeColor : 'var(--at-muted)'
            };font-weight:${isActive ? '700' : '400'};`;
            seg.appendChild(btn);
          }

          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'rule-del';
          del.dataset.delBgm = b.id;
          del.title = '移除该音轨指纹';
          del.textContent = '×';
          seg.appendChild(del);

          row.append(labelEl, seg);
          this.bgmListEl.appendChild(row);
        }
      }
    }

    if (this.cloudEl) {
      this.cloudEl.replaceChildren();
      if (status.topKeywords.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'empty-hint';
        empty.textContent = '投喂几条内容后自动生成词云';
        this.cloudEl.appendChild(empty);
      } else {
        for (const kw of status.topKeywords) {
          const chip = document.createElement('span');
          chip.className = 'chip';
          chip.textContent = `${kw.word} ×${kw.count}`;
          this.cloudEl.appendChild(chip);
        }
      }
    }

    if (status.growth && this.growthLvEl && this.growthMetaEl && this.growthFillEl && this.evoGridEl) {
      const g = status.growth;
      this.growthLvEl.textContent = `Lv.${g.level}`;
      this.growthMetaEl.textContent = `已点亮 ${g.unlockedCount}/6 · 累计 ${g.totalStashed} 条`;
      this.growthFillEl.style.width = `${Math.max(6, g.progressPct)}%`;
      this.evoGridEl.replaceChildren();
      for (const branch of g.branches) {
        const skin = getPetSkin(branch.skinId);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `evo-badge ${branch.unlocked ? 'unlocked' : ''}`;
        btn.title = branch.unlocked
          ? `${branch.name}（${branch.tag}）· 已点亮，点此切换皮肤`
          : `${branch.name}（${branch.tag}）· ${branch.hint}（也可直接点此体验皮肤）`;
        btn.innerHTML = `${skin.renderVisual('idle', 'evo-thumb')}<span>${branch.name.replace('鸮', '')}</span>`;
        btn.addEventListener('click', () => {
          if (this.activeSkin.id === branch.skinId) return;
          this.applySkin(branch.skinId);
          this.options.onSkinChange(branch.skinId);
        });
        this.evoGridEl.appendChild(btn);
      }
    }

    if (this.recentEl) {
      this.recentEl.replaceChildren();
      if (status.recentEaten.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-hint';
        if (status.negativeCount === 0) {
          empty.style.lineHeight = '1.55';
          const line1 = document.createElement('div');
          line1.textContent = '开箱守护已就绪：推广卡片清理、营销话术与内置 AI 音色守卫已默认开启';
          const line2 = document.createElement('div');
          line2.style.marginTop = '4px';
          line2.style.opacity = '0.85';
          line2.textContent = '悬停任意卡片点「投喂」或波形识声键，宠物会越用越懂你的口味';
          empty.append(line1, line2);
        } else {
          empty.textContent = '小窝里还没藏东西';
        }
        this.recentEl.appendChild(empty);
      } else {
        for (const entry of status.recentEaten) {
          const row = document.createElement('div');
          row.className = 'recent-item';

          const main = document.createElement('div');
          main.className = 'recent-main';

          if (entry.url) {
            const link = document.createElement('a');
            link.className = 'recent-link';
            link.href = entry.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = entry.title;
            link.title = `在新标签页打开：${entry.title}`;
            main.appendChild(link);
          } else {
            const title = document.createElement('div');
            title.className = 'recent-title';
            title.textContent = entry.title;
            main.appendChild(title);
          }

          const reason = document.createElement('div');
          reason.className = 'recent-reason';
          reason.textContent = entry.author ? `${entry.author} · ${entry.reason}` : entry.reason;
          main.appendChild(reason);

          const restoreBtn = document.createElement('button');
          restoreBtn.type = 'button';
          restoreBtn.className = 'stash-restore-btn';
          restoreBtn.textContent = '放回首页';
          restoreBtn.title = '从藏品箱放回首页并加入常驻首页库';
          restoreBtn.addEventListener('click', () => {
            restoreBtn.disabled = true;
            restoreBtn.textContent = '放回中…';
            void this.options.onRestoreStashedItem(entry);
          });

          row.append(main, restoreBtn);
          this.recentEl.appendChild(row);
        }
      }
    }
  }

  setDegraded(
    degraded: boolean,
    backend?: PetStatus['backend'],
    modelLoading?: boolean,
    modelError?: string | null,
  ): void {
    this.dotEl?.classList.toggle('degraded', degraded);
    if (!this.badgeEl) return;
    this.badgeEl.classList.toggle('degraded', degraded);
    if (backend === 'webgpu') {
      this.badgeEl.textContent = 'WebGPU 语义加速';
      this.badgeEl.title = '本地语义模型已就绪（WebGPU）';
    } else if (backend === 'wasm') {
      this.badgeEl.textContent = 'WASM 语义加速';
      this.badgeEl.title = '本地语义模型已就绪（WASM）';
    } else if (backend === 'ngram') {
      this.badgeEl.textContent = modelLoading
        ? '词面向量（模型下载中…）'
        : '词面向量模式（离线可用）';
      this.badgeEl.title = modelError ? `模型加载失败：${modelError}` : '';
    } else {
      this.badgeEl.textContent = degraded ? '词面向量兜底' : '本地引擎就绪';
      this.badgeEl.title = modelError ? `模型加载失败：${modelError}` : '';
    }
  }

  triggerEat(
    count = 1,
    label?: string,
    sourceElement?: HTMLElement,
    manualFedContext?: string,
  ): void {
    if (!this.petBtnEl || !this.shadow) return;
    this.lastInteractAt = Date.now();
    // Do not optimistically mutate `todayEaten` here; IndexedDB `status.todayEaten`
    // via `syncStatus()` is the single source of truth so counts never jump and snap back.

    // Only update persistent copy-ability morph when the user MANUALLY feeds a card
    // that matches a recognizable zone/topic (never flicker on automatic background filtering).
    if (manualFedContext && this.activeSkin.resolveMorph) {
      const candidate = this.activeSkin.resolveMorph({
        mood: 'idle',
        recentTitles: [manualFedContext],
        topKeywords: [],
      });
      if (candidate.formId !== 'base') {
        this.manualMorphContext = [manualFedContext];
        if (this.drawerTitleEl) {
          this.drawerTitleEl.textContent = `AT Pet · ${candidate.formName}`;
        }
      }
    }

    if (sourceElement && this.activeSkin.id === 'puff-morph') {
      this.spawnInhaleSuction(sourceElement);
    }

    this.playMood('eating');

    // 百变粉团 has full visual card-suction + morph animation, so skip redundant text bubble unless an explicit label is passed.
    if (this.activeSkin.id === 'puff-morph' && !label) return;

    const wrap = this.shadow.querySelector('.wrap');
    if (wrap) {
      const bubble = document.createElement('div');
      bubble.className = 'pop-bubble';
      bubble.textContent = label ?? `${this.activeSkin.eatPrefix} +${count}`;
      wrap.appendChild(bubble);
      window.setTimeout(() => bubble.remove(), 1150);
    }
  }

  /**
   * Iconic Kirby-style suction flight: launches a lightweight ghost of the fed card
   * that stretches and accelerates directly into 百变粉团's open mouth!
   */
  private spawnInhaleSuction(sourceElement: HTMLElement): void {
    if (!this.petBtnEl) return;
    const srcRect = sourceElement.getBoundingClientRect();
    const petRect = this.petBtnEl.getBoundingClientRect();
    if (srcRect.width < 20 || srcRect.height < 20 || petRect.width < 20) return;

    const srcCx = srcRect.left + srcRect.width / 2;
    const srcCy = srcRect.top + srcRect.height / 2;
    const petCx = petRect.left + petRect.width / 2;
    const petCy = petRect.top + petRect.height / 2;
    const faceLeft = srcCx < petCx;

    this.petBtnEl.classList.toggle('inhale-left', faceLeft);
    const mouthX = faceLeft ? petRect.left + petRect.width * 0.28 : petRect.left + petRect.width * 0.72;
    const mouthY = petCy + petRect.height * 0.04;

    const dx = mouthX - srcCx;
    const dy = mouthY - srcCy;
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

    const ghost = document.createElement('div');
    const coverImg = Array.from(sourceElement.querySelectorAll<HTMLImageElement>('img')).find(
      (img) => {
        const r = img.getBoundingClientRect();
        return r.width >= 90 && r.height >= 55 && Boolean(img.currentSrc || img.src);
      },
    );
    Object.assign(ghost.style, {
      position: 'fixed',
      left: `${Math.round(srcRect.left)}px`,
      top: `${Math.round(srcRect.top)}px`,
      width: `${Math.min(260, Math.round(srcRect.width))}px`,
      height: `${Math.min(180, Math.round(srcRect.height))}px`,
      borderRadius: '12px',
      overflow: 'hidden',
      pointerEvents: 'none',
      zIndex: '2147483647',
      boxShadow: '0 10px 26px rgba(63, 42, 46, 0.26)',
      border: '2px solid rgba(201, 91, 110, 0.55)',
      background: '#FDF5F6',
      transformOrigin: 'center center',
      willChange: 'transform, opacity',
    });

    if (coverImg) {
      const cloneImg = document.createElement('img');
      cloneImg.src = coverImg.currentSrc || coverImg.src;
      Object.assign(cloneImg.style, {
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        display: 'block',
      });
      ghost.appendChild(cloneImg);
    }

    document.body.appendChild(ghost);
    const anim = ghost.animate(
      [
        {
          transform: 'translate(0px, 0px) scale(1, 1) rotate(0deg)',
          opacity: 0.92,
        },
        {
          transform: `translate(${(dx * 0.52).toFixed(1)}px, ${(dy * 0.52).toFixed(1)}px) rotate(${(angleDeg * 0.22).toFixed(1)}deg) scale(0.62, 0.32)`,
          opacity: 0.85,
          offset: 0.55,
        },
        {
          transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${(angleDeg * 0.35).toFixed(1)}deg) scale(0.06, 0.06)`,
          opacity: 0,
        },
      ],
      {
        duration: 430,
        easing: 'cubic-bezier(0.55, 0.05, 0.85, 0.35)',
        fill: 'forwards',
      },
    );
    anim.onfinish = () => {
      ghost.remove();
    };
    window.setTimeout(() => {
      if (ghost.isConnected) ghost.remove();
      this.petBtnEl?.classList.remove('inhale-left');
    }, 680);
  }

  triggerSpit(): void {
    this.manualMorphContext = [];
    if (this.activeSkin.id === 'puff-morph' && this.drawerTitleEl) {
      this.drawerTitleEl.textContent = `AT Pet · ${this.activeSkin.name}`;
    }
    this.playMood('spitting');
  }

  setListening(active: boolean, title?: string): void {
    if (!this.petBtnEl) return;
    if (this.listeningWatchdog !== null) {
      window.clearTimeout(this.listeningWatchdog);
      this.listeningWatchdog = null;
    }
    if (active) {
      if (this.animTimer !== null) {
        window.clearTimeout(this.animTimer);
        this.animTimer = null;
      }
      const alreadyListening = this.currentMood === 'listening';
      this.listeningTitle = title?.trim() || null;
      if (!alreadyListening) {
        this.pikaBassLevel = 0;
        this.pikaLastBeat = 0;
        this.petBtnEl.style.removeProperty('--pika-beat');
        this.currentMood = 'listening';
        this.petBtnEl.classList.remove('eating', 'spitting', 'disgusted', 'sleeping', 'curious', 'turn');
        this.petBtnEl.classList.add('listening');
        this.petQuickDockEl?.classList.add('is-listening');
        this.replaceSvg('listening');
      }
      this.refreshDockTargetLabel();
      // Safety watchdog so the pet can never get stuck in "偷听中" if a capture hangs.
      this.listeningWatchdog = window.setTimeout(() => {
        this.listeningWatchdog = null;
        if (this.currentMood === 'listening') {
          this.setListening(false);
        }
      }, 12_000);
    } else if (this.currentMood === 'listening') {
      this.listeningTitle = null;
      this.currentMood = 'idle';
      this.petBtnEl.classList.remove('listening');
      this.petQuickDockEl?.classList.remove('is-listening');
      this.updateListeningSpectrum(new Array(12).fill(0.14));
      this.replaceSvg('idle');
      this.refreshDockTargetLabel();
    } else {
      this.listeningTitle = null;
      this.petQuickDockEl?.classList.remove('is-listening');
    }
  }

  setAudioDiagnostic(summary: string, isAlert = false): void {
    if (!this.audioDiagEl) return;
    this.audioDiagEl.textContent = summary;
    this.audioDiagEl.style.color = isAlert ? '#fda4af' : '#94a3b8';
  }

  triggerBgmDisgust(): void {
    if (!this.petBtnEl) return;
    if (this.animTimer !== null) {
      window.clearTimeout(this.animTimer);
    }
    this.currentMood = 'disgusted';
    this.petBtnEl.classList.remove('eating', 'spitting', 'listening', 'disgusted');
    void this.petBtnEl.offsetWidth;
    this.petBtnEl.classList.add('disgusted');
    this.replaceSvg('disgusted');

    this.animTimer = window.setTimeout(() => {
      this.currentMood = 'idle';
      this.petBtnEl?.classList.remove('disgusted');
      this.replaceSvg('idle');
      this.animTimer = null;
    }, 2800);
  }

  private playMood(mood: 'eating' | 'spitting'): void {
    if (!this.petBtnEl) return;
    if (this.animTimer !== null) {
      window.clearTimeout(this.animTimer);
    }
    this.currentMood = mood;
    this.petBtnEl.classList.remove(
      'eating',
      'spitting',
      'listening',
      'disgusted',
      'curious',
      'happy',
      'turn',
      'sleeping',
    );
    // Force reflow so rapid consecutive feeds replay the animation cleanly.
    void this.petBtnEl.offsetWidth;
    this.petBtnEl.classList.add(mood);
    this.replaceSvg(mood);

    this.animTimer = window.setTimeout(() => {
      this.currentMood = 'idle';
      this.petBtnEl?.classList.remove('eating', 'spitting');
      this.replaceSvg('idle');
      this.animTimer = null;
    }, 680);
  }

  private replaceSvg(mood: PetMood): void {
    if (!this.petBtnEl) return;
    const oldVisual = this.petBtnEl.querySelector('.pet-visual');
    if (oldVisual) {
      const dynamicCtx = this.activeSkin.resolveMorph
        ? {
            mood,
            recentTitles: this.manualMorphContext,
            topKeywords: [],
          }
        : undefined;
      oldVisual.outerHTML = this.activeSkin.renderVisual(mood, undefined, dynamicCtx);
    }
  }

  private async refreshUpdateNotice(): Promise<void> {
    try {
      const res = (await browser.runtime.sendMessage({
        type: 'GET_UPDATE_NOTICE',
      })) as UpdateNoticeResponse | undefined;
      if (!res?.ok) return;

      const labelEl = this.versionFooterEl?.querySelector<HTMLElement>('[data-role="version-label"]');
      if (labelEl && res.currentVersion) {
        labelEl.textContent = res.isStoreInstall
          ? `AT Pet v${res.currentVersion} · 商店版`
          : `AT Pet v${res.currentVersion}`;
      }
      this.activeUpdateBanner = res.banner ?? null;
      this.renderUpdateBanner();
    } catch {
      // Ignore when extension context is unavailable or reloading.
    }
  }

  private renderUpdateBanner(): void {
    const el = this.updateBannerEl;
    if (!el) return;
    const banner = this.activeUpdateBanner;
    if (!banner) {
      el.classList.remove('visible');
      return;
    }

    const titleEl = el.querySelector<HTMLElement>('[data-role="update-banner-title"]');
    const subEl = el.querySelector<HTMLElement>('[data-role="update-banner-sub"]');
    const linkEl = el.querySelector<HTMLAnchorElement>('[data-role="update-banner-link"]');

    if (banner.kind === 'just_updated') {
      if (titleEl) titleEl.textContent = `AT Pet 已更新至 v${banner.version}`;
      if (subEl) {
        subEl.textContent = banner.fromVersion
          ? `已从 v${banner.fromVersion} 平滑升级，数据已保留`
          : '已平滑升级，数据已保留';
      }
      if (linkEl) {
        linkEl.textContent = '更新日志';
        linkEl.href = banner.releaseUrl;
      }
    } else {
      if (titleEl) titleEl.textContent = `发现新版本 v${banner.version}`;
      if (subEl) subEl.textContent = '下载解压覆盖原目录，在扩展页点刷新即可更新';
      if (linkEl) {
        linkEl.textContent = '去下载';
        linkEl.href = banner.releaseUrl;
      }
    }
    el.classList.add('visible');
  }

  private dismissUpdateBanner(): void {
    const banner = this.activeUpdateBanner;
    this.activeUpdateBanner = null;
    this.updateBannerEl?.classList.remove('visible');
    if (!banner) return;
    try {
      void browser.runtime.sendMessage({
        type: 'DISMISS_UPDATE_NOTICE',
        kind: banner.kind,
        version: banner.version,
      });
    } catch {
      // Ignore dismissal messaging failures.
    }
  }

  destroy(): void {
    if (this.animTimer !== null) {
      window.clearTimeout(this.animTimer);
    }
    if (this.lifeTimer !== null) {
      window.clearInterval(this.lifeTimer);
    }
    this.host?.remove();
    this.host = null;
    this.shadow = null;
  }
}
