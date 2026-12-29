import { BilibiliAdapter } from '@/adapters/bilibili';
import type { AdapterCallbacks, CardBinding } from '@/adapters/base';
import {
  formatAudioSaveFailureMessage,
  saveAudioCaptureSafely,
  type AudioSaveResponse,
} from '@/engine/audio-capture-save';
import {
  captureVideoAudioSample,
  fetchAndAnalyzeBiliHoverAudio,
  findAllVideos,
  matchOverusedBgmTitle,
} from '@/engine/audio-fingerprint';
import { isClickbaitTitle } from '@/engine/l1-rules';
import { evaluateSlopRhetoricSignal } from '@/engine/signals';
import { computeVoiceprintCentroid } from '@/engine/voiceprint';
import type { NormalizedItem } from '@/types/item';
import type {
  EvaluateBatchResponse,
  ExportDataResponse,
  ExtensionMessage,
  FeedItemResponse,
  ImportDataResponse,
  ListNegativeVectorsResponse,
  MatchBgmResponse,
  MatchVoiceprintResponse,
  PetDataBackup,
  PetStatus,
  SponsorSegmentsResponse,
  SyncNowResponse,
} from '@/types/messages';
import { FloatingPetController } from '@/ui/floating-pet';
import {
  DEFAULT_PET_SKIN_ID,
  getCustomPetSkinRecords,
  registerCustomPetSkins,
  type CustomPetSkinRecord,
} from '@/ui/pet-skins';

const HOOK_SOURCE = 'afp-bilibili-hook';
const CUSTOM_SKINS_STORAGE_KEY = 'afp_custom_skins_v1';
const UNDO_TOAST_MS = 5000;

async function sendMessage<T>(msg: ExtensionMessage): Promise<T> {
  if (!browser?.runtime?.sendMessage) {
    throw new Error('Extension context invalidated');
  }
  return (await browser.runtime.sendMessage(msg)) as T;
}

function showUndoToast(
  message: string,
  onUndo: () => void,
  extraAction?: { label: string; onClick: () => void; tone?: 'danger' | 'neutral' },
): void {
  const existing = document.getElementById('afp-undo-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.id = 'afp-undo-toast';
  Object.assign(toast.style, {
    position: 'fixed',
    bottom: '24px',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '2147483647',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '10px 14px',
    borderRadius: '10px',
    background: 'rgba(18, 20, 28, 0.94)',
    color: '#f3f4f6',
    fontSize: '13px',
    boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
    border: '1px solid rgba(255,255,255,0.12)',
  });

  const text = document.createElement('span');
  text.textContent = message;

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.textContent = '撤销';
  Object.assign(undoBtn.style, {
    padding: '3px 8px',
    borderRadius: '6px',
    border: 'none',
    background: '#38bdf8',
    color: '#0f172a',
    fontWeight: '600',
    cursor: 'pointer',
  });
  undoBtn.addEventListener('click', () => {
    toast.remove();
    onUndo();
  });

  toast.append(text, undoBtn);

  if (extraAction) {
    const extraBtn = document.createElement('button');
    extraBtn.type = 'button';
    extraBtn.textContent = extraAction.label;
    const isNeutral = extraAction.tone === 'neutral';
    Object.assign(extraBtn.style, {
      padding: '3px 8px',
      borderRadius: '6px',
      border: isNeutral
        ? '1px solid rgba(255,255,255,0.22)'
        : '1px solid rgba(255,255,255,0.2)',
      background: isNeutral
        ? 'rgba(255, 255, 255, 0.12)'
        : 'rgba(239, 68, 68, 0.2)',
      color: isNeutral ? '#e5e7eb' : '#fca5a5',
      cursor: 'pointer',
    });
    extraBtn.addEventListener('click', () => {
      toast.remove();
      extraAction.onClick();
    });
    toast.append(extraBtn);
  }

  const toastHost =
    document.fullscreenElement instanceof HTMLElement
      ? document.fullscreenElement
      : document.body;
  toastHost.appendChild(toast);
  window.setTimeout(() => {
    if (toast.isConnected) toast.remove();
  }, UNDO_TOAST_MS);
}

function showVoiceAlertToast(message: string): void {
  const existing = document.getElementById('afp-voice-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.id = 'afp-voice-toast';
  Object.assign(toast.style, {
    position: 'fixed',
    right: '24px',
    bottom: '112px',
    zIndex: '2147483647',
    maxWidth: '300px',
    padding: '8px 12px',
    borderRadius: '10px',
    background: 'rgba(24, 24, 30, 0.94)',
    color: '#fecdd3',
    fontSize: '12px',
    lineHeight: '1.45',
    boxShadow: '0 8px 24px rgba(0,0,0,0.32)',
    border: '1px solid rgba(244, 63, 94, 0.55)',
    pointerEvents: 'none',
  });
  toast.textContent = message;
  document.body.appendChild(toast);
  window.setTimeout(() => {
    if (toast.isConnected) toast.remove();
  }, 4500);
}

export default defineContentScript({
  matches: ['*://*.bilibili.com/*'],
  runAt: 'document_idle',
  main() {
    const adapter = new BilibiliAdapter();
    const apiCache = new Map<string, NormalizedItem>();
    let rescanTimer: number | null = null;
    let hydrationReady = false;
    let syncNativeDislike = true;
    let debugMode = false;
    let hideAds = true;
    let hideFloorCards = true;
    let removeBlockedCards = false;
    let enableSponsorBlock = true;
    let enableAudioStyleGuard = true;
    let enableAudioClap = false;
    let enableHoverAudioPreview = true;
    let enableVoiceprintGuard = true;
    let hasBlockVoiceprint = false;
    let clapReady = false;
    let wasModelReady = false;
    let savedBgmCount = 0;
    let lastCheckedBvid = '';
    let lastSponsorBvid = '';
    let sponsorCleanup: (() => void) | null = null;

    const syncProxyFlags = () => {
      document.documentElement.dataset.afpHideAds = hideAds ? '1' : '0';
      document.documentElement.dataset.afpHideFloor = hideFloorCards ? '1' : '0';
    };
    syncProxyFlags();

    // Homepage only: hide the big hero carousel so the grid reflows into plain video cards.
    const isHomepage =
      location.hostname === 'www.bilibili.com' && /^\/(index\.html)?$/.test(location.pathname);
    if (isHomepage) {
      // Inline styles via CSSOM (not an injected <style>) so page CSP / CSS ordering cannot block it.
      // The carousel is hidden at `.recommended-swipe` (its grid cell); `.vui_carousel` is the
      // stable fallback if the wrapper class is renamed.
      const hideCarousel = () => {
        const targets = new Set<HTMLElement>();
        document.querySelectorAll<HTMLElement>('.recommended-swipe').forEach((el) => targets.add(el));
        if (targets.size === 0) {
          document.querySelectorAll<HTMLElement>('.vui_carousel').forEach((c) => {
            targets.add(c.closest<HTMLElement>('[class*="recommended-swipe"]') ?? c);
          });
        }
        targets.forEach((el) => {
          if (el.style.getPropertyValue('display') !== 'none') {
            el.style.setProperty('display', 'none', 'important');
            console.info('[AFP] hid homepage carousel:', el.className);
          }
          // Bilibili's CSS adds `margin-top` to direct children by position
          // (`.container.is-version8 > *:nth-of-type(n+13)`, floor-single-card…), assuming the
          // carousel occupies the first 2x2 cells. Without it those margins land mid-row and
          // misalign cards, so let the grid gap alone control spacing.
          const grid = el.closest<HTMLElement>('.container.is-version8') ?? el.parentElement;
          if (grid) {
            for (const child of Array.from(grid.children) as HTMLElement[]) {
              if (child !== el && child.style.getPropertyValue('margin-top') !== '0px') {
                child.style.setProperty('margin-top', '0px', 'important');
              }
            }
          }
        });
      };
      hideCarousel();
      new MutationObserver(hideCarousel).observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    }
    const scheduleRescanVisible = (delayMs = 150) => {
      if (!hydrationReady) return;
      if (rescanTimer !== null) {
        window.clearTimeout(rescanTimer);
      }
      rescanTimer = window.setTimeout(() => {
        rescanTimer = null;
        if (!hydrationReady) return;
        const bindings = adapter.scanCards(apiCache, true);
        void processBindings(bindings);
      }, delayMs);
    };

    const refreshPetStatus = () => {
      void sendMessage<PetStatus>({ type: 'GET_STATUS' })
        .then((status) => {
          if (status && typeof status.todayEaten === 'number') {
            syncNativeDislike = status.config.syncNativeDislike ?? true;
            debugMode = status.config.debugMode ?? false;
            hideAds = status.config.hideAds ?? true;
            hideFloorCards = status.config.hideFloorCards ?? true;
            removeBlockedCards = status.config.removeBlockedCards ?? false;
            enableSponsorBlock = status.config.enableSponsorBlock ?? true;
            enableAudioStyleGuard = status.config.enableAudioStyleGuard ?? true;
            enableAudioClap = status.config.enableAudioClap ?? false;
            enableHoverAudioPreview = status.config.enableHoverAudioPreview ?? true;
            enableVoiceprintGuard = status.config.enableVoiceprintGuard ?? true;
            hasBlockVoiceprint = (status.voiceprints ?? []).some((v) => v.severity === 'block');
            clapReady = Boolean(status.clapReady);
            savedBgmCount = status.bgmFingerprints?.length ?? 0;
            syncProxyFlags();
            pet.syncStatus(status);
            if (status.modelReady && !wasModelReady) {
              wasModelReady = true;
              scheduleRescanVisible(150);
            } else if (!status.modelReady && status.modelLoading) {
              // Poll once more while the model is still downloading/warming up.
              window.setTimeout(refreshPetStatus, 3000);
            }
          } else {
            pet.setDegraded(true);
          }
        })
        .catch(() => {
          pet.setDegraded(true);
        });
    };

    const pet = new FloatingPetController({
      platform: 'bilibili',
      hideHomeQuickCapture: true,
      onConfigPatch: (patch, rescan) => {
        if (typeof patch.debugMode === 'boolean') {
          debugMode = patch.debugMode;
          if (!debugMode) {
            adapter.clearAllDebugBadges();
          }
        }
        if (
          typeof patch.hideAds === 'boolean' ||
          typeof patch.hideFloorCards === 'boolean' ||
          typeof patch.removeBlockedCards === 'boolean'
        ) {
          if (typeof patch.hideAds === 'boolean') hideAds = patch.hideAds;
          if (typeof patch.hideFloorCards === 'boolean') hideFloorCards = patch.hideFloorCards;
          if (typeof patch.removeBlockedCards === 'boolean') {
            removeBlockedCards = patch.removeBlockedCards;
            adapter.setRemoveBlockedMode(removeBlockedCards);
          }
          syncProxyFlags();
          const eatenPromos = adapter.eatAdCards(hideAds, hideFloorCards, removeBlockedCards);
          if (eatenPromos > 0) {
            pet.triggerEat(eatenPromos, `顺手藏进小窝 +${eatenPromos}`);
          }
        }
        if (typeof patch.enableSponsorBlock === 'boolean') {
          enableSponsorBlock = patch.enableSponsorBlock;
          if (!enableSponsorBlock && sponsorCleanup) {
            sponsorCleanup();
            sponsorCleanup = null;
          } else if (enableSponsorBlock) {
            lastSponsorBvid = '';
            void attachSponsorBlockMonitor();
          }
        }
        if (typeof patch.enableAudioStyleGuard === 'boolean') {
          enableAudioStyleGuard = patch.enableAudioStyleGuard;
        }
        if (typeof patch.enableAudioClap === 'boolean') {
          enableAudioClap = patch.enableAudioClap;
        }
        if (typeof patch.enableHoverAudioPreview === 'boolean') {
          enableHoverAudioPreview = patch.enableHoverAudioPreview;
        }
        void sendMessage({ type: 'UPDATE_CONFIG', patch })
          .then(() => {
            if (rescan) scheduleRescanVisible(patch.debugMode !== undefined ? 60 : 260);
          })
          .catch(() => {
            pet.setDegraded(true, undefined, false, '扩展刚更新，请按 F5 刷新当前页面');
          });
      },
      onSkinChange: (skinId) => {
        void sendMessage({ type: 'UPDATE_CONFIG', patch: { petSkin: skinId } }).catch(() => {});
        // Live-refresh visible card masks and ad masks so the entire page switches theme immediately.
        document.querySelectorAll<HTMLElement>('[data-afp-ad-mask="1"]').forEach((m) => m.remove());
        adapter.eatAdCards(hideAds, hideFloorCards, removeBlockedCards);
        scheduleRescanVisible(60);
      },
      onSyncNativeDislikeChange: (enabled) => {
        syncNativeDislike = enabled;
        void sendMessage({ type: 'UPDATE_CONFIG', patch: { syncNativeDislike: enabled } }).catch(
          () => {},
        );
      },
      onAddRule: async (kind, value) => {
        await sendMessage({ type: 'ADD_RULE', kind, value });
        refreshPetStatus();
        scheduleRescanVisible(100);
      },
      onRemoveRule: async (id) => {
        await sendMessage({ type: 'REMOVE_RULE', id });
        refreshPetStatus();
      },
      onRemoveVector: async (id) => {
        await sendMessage({ type: 'REMOVE_VECTOR', id });
        refreshPetStatus();
        scheduleRescanVisible(100);
      },
      onListNegativeVectors: async (params) => {
        const res = await sendMessage<ListNegativeVectorsResponse>({
          type: 'LIST_NEGATIVE_VECTORS',
          ...params,
        });
        return res ?? { items: [], total: 0, hasMore: false };
      },
      onPurgeRetiredVectors: async () => {
        await sendMessage({ type: 'PURGE_RETIRED_VECTORS' });
        refreshPetStatus();
      },
      onRestoreVector: async (id) => {
        await sendMessage({ type: 'RESTORE_VECTOR_WEIGHT', id });
        refreshPetStatus();
        scheduleRescanVisible(100);
      },
      onRestoreStashedItem: async (entry) => {
        await sendMessage({
          type: 'SPIT_ITEM',
          item: {
            item_id: entry.itemId,
            platform: entry.platform ?? 'bilibili',
            media_type: 'video',
            title: entry.title,
            author_id: '',
            author_name: entry.author ?? '',
            tags: [],
            zone: entry.zone,
            fetched_at: entry.timestamp,
          },
          matchedAnchorId: entry.matchedAnchorId,
        });
        pet.triggerSpit();
        refreshPetStatus();
        scheduleRescanVisible(100);
      },
      onSaveCustomSkin: async (record: CustomPetSkinRecord) => {
        const next = [...getCustomPetSkinRecords().filter((r) => r.id !== record.id), record];
        registerCustomPetSkins(next);
        try {
          await browser.storage.local.set({ [CUSTOM_SKINS_STORAGE_KEY]: next });
        } catch {
          // Non-fatal if storage quota exceeded.
        }
        pet.refreshSkinPicker();
        pet.applySkin(record.id);
        void sendMessage({ type: 'UPDATE_CONFIG', patch: { petSkin: record.id } }).catch(() => {});
        document.querySelectorAll<HTMLElement>('[data-afp-ad-mask="1"]').forEach((m) => m.remove());
        adapter.eatAdCards(hideAds, hideFloorCards, removeBlockedCards);
        scheduleRescanVisible(60);
      },
      onDeleteCustomSkin: async (id) => {
        const next = getCustomPetSkinRecords().filter((r) => r.id !== id);
        registerCustomPetSkins(next);
        try {
          await browser.storage.local.set({ [CUSTOM_SKINS_STORAGE_KEY]: next });
        } catch {
          // Non-fatal.
        }
        pet.refreshSkinPicker();
        pet.applySkin(DEFAULT_PET_SKIN_ID);
        void sendMessage({ type: 'UPDATE_CONFIG', patch: { petSkin: DEFAULT_PET_SKIN_ID } }).catch(
          () => {},
        );
        scheduleRescanVisible(60);
      },
      onCaptureBgm: async (severity, onProgress) => {
        const video = document.querySelector<HTMLVideoElement>('video');
        if (!video) {
          return { ok: false, message: '未检测到正在播放的视频，请在视频播放页操作' };
        }
        if (video.paused || video.ended) {
          return { ok: false, message: '请先播放视频（需有声音），再点采集' };
        }
        pet.setListening(true);
        const wantPcm = enableAudioClap && clapReady;
        const sample = await captureVideoAudioSample(video, 4000, onProgress, wantPcm).finally(
          () => {
            pet.setListening(false);
          },
        );
        if (!sample) {
          return { ok: false, message: '采集失败：请确保视频正在有声播放' };
        }
        const rawTitle =
          document.querySelector<HTMLElement>('h1.video-title, .video-title')?.textContent?.trim() ??
          document.title.replace(/_哔哩哔哩.*$/, '').trim();
        const label = rawTitle ? rawTitle.slice(0, 14) : '罐头BGM';
        const bvidMatch = window.location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
        const saved = await saveAudioCaptureSafely(() =>
          sendMessage<AudioSaveResponse>({
            type: 'ADD_BGM_FINGERPRINT',
            label,
            severity,
            embedding: Array.from(sample.fingerprint),
            pcmInt16: sample.pcmInt16,
            sourceItemId: bvidMatch?.[1],
          }),
        );
        if (!saved.ok) {
          refreshPetStatus();
          return { ok: false, message: formatAudioSaveFailureMessage('bgm', label) };
        }
        pet.triggerBgmDisgust();
        refreshPetStatus();
        const tag = severity === 'penalty' ? '滥用降权' : '硬拉黑';
        const modeTag = saved.embedder === 'clap' ? ' (CLAP 语义)' : '';
        const addedId = saved.id;
        showUndoToast(`已收录${tag}音轨「${label}」`, () => {
          void sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: addedId }).then(() =>
            refreshPetStatus(),
          );
        });
        return { ok: true, message: `已收录${tag}音轨「${label}」${modeTag}` };
      },
      onRemoveBgm: async (id) => {
        await sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id });
        refreshPetStatus();
      },
      onSetBgmSeverity: async (id, severity) => {
        await sendMessage({ type: 'SET_BGM_SEVERITY', id, severity });
        refreshPetStatus();
      },
      onCaptureVoiceprint: async (severity, onProgress) => {
        const video = document.querySelector<HTMLVideoElement>('video');
        if (!video) {
          return { ok: false, message: '未检测到正在播放的视频，请在视频播放页操作' };
        }
        if (video.paused || video.ended) {
          return { ok: false, message: '请先播放视频（需有声音），再点采集 AI 音色' };
        }
        pet.setListening(true);
        const sample = await captureVideoAudioSample(
          video,
          4500,
          onProgress,
          false,
          (bars) => pet.updateListeningSpectrum(bars),
          true,
        ).finally(() => {
          pet.setListening(false);
        });
        if (!sample?.voiceWindows || sample.voiceWindows.length === 0) {
          return { ok: false, message: '未检测到清晰人声：请确保视频正在口播且有声音' };
        }
        const centroid = computeVoiceprintCentroid(
          sample.voiceWindows.map((w) => new Float32Array(w)),
        );
        if (!centroid) {
          return { ok: false, message: '人声声纹提取失败，请换一段口播重试' };
        }
        const upName =
          document.querySelector<HTMLElement>('.up-name, .username')?.textContent?.trim() ?? '';
        const rawTitle =
          document.querySelector<HTMLElement>('h1.video-title, .video-title')?.textContent?.trim() ??
          '';
        const label = upName
          ? `AI音色·${upName.slice(0, 8)}`
          : rawTitle
            ? `AI音色·${rawTitle.slice(0, 8)}`
            : '自定义 AI 音色';
        const bvidMatch = window.location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
        const saved = await saveAudioCaptureSafely(() =>
          sendMessage<AudioSaveResponse>({
            type: 'ADD_VOICEPRINT',
            label,
            severity,
            embedding: Array.from(centroid),
            sourceItemId: bvidMatch?.[1],
          }),
        );
        if (!saved.ok) {
          refreshPetStatus();
          return { ok: false, message: formatAudioSaveFailureMessage('voiceprint', label) };
        }
        pet.triggerBgmDisgust();
        refreshPetStatus();
        const tag = severity === 'penalty' ? '联合屏蔽' : '见声就杀';
        const addedId = saved.id;
        showUndoToast(`已记住「${label}」(${tag})`, () => {
          void sendMessage({ type: 'REMOVE_VOICEPRINT', id: addedId }).then(() =>
            refreshPetStatus(),
          );
        });
        return { ok: true, message: `已记住「${label}」(${tag})` };
      },
      onSetVoiceprintSeverity: async (id, severity) => {
        await sendMessage({ type: 'SET_VOICEPRINT_SEVERITY', id, severity });
        refreshPetStatus();
      },
      onRemoveVoiceprint: async (id) => {
        await sendMessage({ type: 'REMOVE_VOICEPRINT', id });
        refreshPetStatus();
      },
      onRequestRefreshStatus: refreshPetStatus,
      onExportData: () => sendMessage<ExportDataResponse>({ type: 'EXPORT_DATA' }),
      onImportData: async (data: PetDataBackup) => {
        const res = await sendMessage<ImportDataResponse>({
          type: 'IMPORT_DATA',
          data,
          mode: 'merge',
        });
        if (res?.ok) {
          scheduleRescanVisible(150);
        }
        return res;
      },
      onSyncNow: async (direction = 'both') => {
        const res = await sendMessage<SyncNowResponse>({ type: 'SYNC_NOW', direction });
        if (res?.ok && res.pulledVectors > 0) {
          scheduleRescanVisible(150);
        }
        return res;
      },
    });
    pet.mount();
    void browser.storage.local
      .get(CUSTOM_SKINS_STORAGE_KEY)
      .then((res) => {
        const raw = res?.[CUSTOM_SKINS_STORAGE_KEY];
        if (Array.isArray(raw) && raw.length > 0) {
          registerCustomPetSkins(raw as CustomPetSkinRecord[]);
          pet.refreshSkinPicker();
        }
      })
      .catch(() => {})
      .finally(() => {
        refreshPetStatus();
      });

    const beginScanning = () => {
      if (hydrationReady) return;
      hydrationReady = true;
      scheduleScan(0);
      attachVideoPageBgmMonitor();
      void attachSponsorBlockMonitor();
    };

    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        source?: string;
        items?: NormalizedItem[];
        removed?: number;
      } | null;
      if (data?.source === 'afp-vue-hydrated') {
        beginScanning();
        return;
      }
      if (data?.source === 'afp-rcmd-filtered' && typeof data.removed === 'number' && data.removed > 0) {
        pet.triggerEat(data.removed, `顺手藏进小窝 +${data.removed}`);
        return;
      }
      if (data?.source !== HOOK_SOURCE || !Array.isArray(data.items)) return;
      for (const item of data.items) {
        apiCache.set(item.item_id, item);
      }
      scheduleScan();
    });

    const callbacks: AdapterCallbacks = {
      onFeed: async (item, element) => {
        const nativeDislikePromise = syncNativeDislike
          ? adapter.triggerNativeNotInterested(element)
          : Promise.resolve(false);

        adapter.applyMask(
          { element, item },
          {
            item_id: item.item_id,
            blocked: true,
            layer: 'L1',
            score: 100,
            reason: '你手动投喂给了宠物',
          },
          callbacks,
          removeBlockedCards,
        );
        pet.triggerEat(
          1,
          undefined,
          element,
          `${item.title} ${item.zone ?? ''} ${(item.tags ?? []).join(' ')}`,
        );

        try {
          const [res, syncedNative] = await Promise.all([
            sendMessage<FeedItemResponse>({
              type: 'FEED_ITEM',
              item,
            }),
            nativeDislikePromise,
          ]);
          refreshPetStatus();
          scheduleRescanVisible(200);
          const syncSuffix = syncedNative ? '（已同步 B 站不感兴趣）' : '';
          showUndoToast(
            `已帮你把《${item.title.slice(0, 16)}…》藏进小窝${syncSuffix}`,
            () => {
              adapter.restoreCard(element);
              pet.triggerSpit();
              void sendMessage({ type: 'UNDO_FEED', itemId: item.item_id }).then(
                refreshPetStatus,
              );
            },
            res?.suggestBlockAuthor && item.author_id
              ? {
                  label: `拉黑 ${item.author_name || '该UP主'}`,
                  onClick: () => {
                    void sendMessage({
                      type: 'FEED_ITEM',
                      item,
                      blockAuthor: true,
                    }).then(refreshPetStatus);
                  },
                }
              : undefined,
          );
        } catch {
          // Fail gracefully if background is reloading.
        }
      },
      onSpit: async (item, _element, matchedAnchorId, matchedAnchorIds) => {
        pet.triggerSpit();
        try {
          await sendMessage({ type: 'SPIT_ITEM', item, matchedAnchorId, matchedAnchorIds });
          refreshPetStatus();
        } catch {
          // Ignore RPC error on unload.
        }
      },
      onCaptureCardBgm: async (item, element, onProgress) => {
        pet.setListening(true);
        const wantPcm = enableAudioClap && clapReady;
        try {
          let sample = null;
          let bgmTitle: string | undefined;
          const cardVideos = findAllVideos(element);
          const playingVideo = cardVideos.find(
            (v) => !v.paused && !v.ended && v.readyState >= 2 && !v.muted,
          );
          if (playingVideo) {
            sample = await captureVideoAudioSample(playingVideo, 4000, onProgress, wantPcm);
          } else if (item.item_id.startsWith('BV')) {
            onProgress(35);
            const res = await fetchAndAnalyzeBiliHoverAudio(item.item_id, wantPcm);
            sample = res.sample;
            bgmTitle = res.bgmTitle;
            onProgress(100);
          }
          if (!sample) {
            const msg = `采集《${item.title.slice(0, 12)}》音轨失败`;
            pet.setAudioDiagnostic(msg, false);
            return { ok: false, message: msg };
          }
          const label = (bgmTitle || item.title).trim().slice(0, 14) || item.item_id;
          const vpLabel = item.author_name
            ? `AI音色·${item.author_name.slice(0, 8)}`
            : `AI音色·${label.slice(0, 8)}`;
          const vpCentroid =
            sample.voiceWindows && sample.voiceWindows.length > 0
              ? computeVoiceprintCentroid(sample.voiceWindows.map((w) => new Float32Array(w)))
              : null;

          // Auto-route between AI Voiceprint bank (pure speech) and BGM bank (music/beat).
          if (sample.style.isLikelySpeechOnly && vpCentroid) {
            const savedVp = await saveAudioCaptureSafely(() =>
              sendMessage<AudioSaveResponse>({
                type: 'ADD_VOICEPRINT',
                label: vpLabel,
                severity: 'block',
                embedding: Array.from(vpCentroid),
                sourceItemId: item.item_id,
              }),
            );
            if (!savedVp.ok) {
              const failMsg = formatAudioSaveFailureMessage('voiceprint', vpLabel);
              pet.setAudioDiagnostic(failMsg, false);
              refreshPetStatus();
              return { ok: false, message: failMsg };
            }
            const addedVpId = savedVp.id;
            pet.triggerBgmDisgust();
            pet.setAudioDiagnostic(`识别为人声口播，已收录「${vpLabel}」到 AI 音色库`, true);
            showUndoToast(
              `识别为人声，已收入 AI 音色库「${vpLabel}」`,
              () => {
                void sendMessage({ type: 'REMOVE_VOICEPRINT', id: addedVpId }).then(() =>
                  refreshPetStatus(),
                );
              },
              {
                label: '改存为配乐',
                tone: 'neutral',
                onClick: () => {
                  void (async () => {
                    const switched = await sendMessage<{ ok?: boolean; id?: string }>({
                      type: 'CONVERT_AUDIO_SAMPLE',
                      direction: 'voiceprint_to_bgm',
                      sourceId: addedVpId,
                      label,
                      severity: 'block',
                      embedding: Array.from(sample.fingerprint),
                      pcmInt16: sample.pcmInt16,
                      sourceItemId: item.item_id,
                    });
                    if (!switched?.ok || !switched.id) {
                      pet.setAudioDiagnostic('改存失败，原 AI 音色记录已保留', true);
                      refreshPetStatus();
                      return;
                    }
                    pet.setAudioDiagnostic(`已改存《${label}》到配乐集`, true);
                    refreshPetStatus();
                    const bgmId = switched.id;
                    showUndoToast(`已改存至配乐集《${label}》`, () => {
                      void sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: bgmId }).then(
                        () => refreshPetStatus(),
                      );
                    });
                  })();
                },
              },
            );
            refreshPetStatus();
            return { ok: true, message: `已识别为人声，收入 AI 音色库「${vpLabel}」` };
          }

          const savedBgm = await saveAudioCaptureSafely(() =>
            sendMessage<AudioSaveResponse>({
              type: 'ADD_BGM_FINGERPRINT',
              label,
              severity: 'block',
              embedding: Array.from(sample.fingerprint),
              pcmInt16: sample.pcmInt16,
              sourceItemId: item.item_id,
            }),
          );
          if (!savedBgm.ok) {
            const failMsg = formatAudioSaveFailureMessage('bgm', label);
            pet.setAudioDiagnostic(failMsg, false);
            refreshPetStatus();
            return { ok: false, message: failMsg };
          }
          const addedBgmId = savedBgm.id;
          pet.triggerBgmDisgust();
          pet.setAudioDiagnostic(`识别为背景配乐，已收录《${label}》到配乐集`, true);
          showUndoToast(
            `识别为配乐，已收入配乐集《${label}》`,
            () => {
              void sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: addedBgmId }).then(() =>
                refreshPetStatus(),
              );
            },
            vpCentroid
              ? {
                  label: '改存为音色',
                  tone: 'neutral',
                  onClick: () => {
                    void (async () => {
                      const switched = await sendMessage<{ ok?: boolean; id?: string }>({
                        type: 'CONVERT_AUDIO_SAMPLE',
                        direction: 'bgm_to_voiceprint',
                        sourceId: addedBgmId,
                        label: vpLabel,
                        severity: 'block',
                        embedding: Array.from(vpCentroid),
                        sourceItemId: item.item_id,
                      });
                      if (!switched?.ok || !switched.id) {
                        pet.setAudioDiagnostic('改存失败，原配乐记录已保留', true);
                        refreshPetStatus();
                        return;
                      }
                      pet.setAudioDiagnostic(`已改存「${vpLabel}」到 AI 音色库`, true);
                      refreshPetStatus();
                      const vpId = switched.id;
                      showUndoToast(`已改存至 AI 音色库「${vpLabel}」`, () => {
                        void sendMessage({ type: 'REMOVE_VOICEPRINT', id: vpId }).then(() =>
                          refreshPetStatus(),
                        );
                      });
                    })();
                  },
                }
              : undefined,
          );
          refreshPetStatus();
          return { ok: true, message: `已识别为配乐，收入配乐集《${label}》` };
        } finally {
          pet.setListening(false);
        }
      },
    };

    async function processBindings(bindings: CardBinding[]): Promise<void> {
      if (bindings.length === 0) return;

      for (const binding of bindings) {
        adapter.attachFeedButton(binding, callbacks);
      }

      // Stream evaluation in small batches so top visible cards are masked quickly
      // on single-threaded WASM instead of waiting for 30+ cards in one RPC.
      const RPC_BATCH_SIZE = 4;
      let totalAutoBlocked = 0;

      for (let start = 0; start < bindings.length; start += RPC_BATCH_SIZE) {
        const slice = bindings.slice(start, start + RPC_BATCH_SIZE);
        try {
          const response = await sendMessage<EvaluateBatchResponse>({
            type: 'EVALUATE_BATCH',
            items: slice.map((b) => b.item),
          });
          if (response?.degraded) {
            pet.setDegraded(true);
          }
          const decisionById = new Map(
            (response?.decisions ?? []).map((d) => [d.item_id, d]),
          );
          let batchBlocked = 0;
          for (const binding of slice) {
            const decision = decisionById.get(binding.item.item_id);
            if (decision) {
              adapter.applyDebugBadge(binding, decision, debugMode);
              if (decision.blocked) {
                adapter.applyMask(binding, decision, callbacks, removeBlockedCards);
                batchBlocked += 1;
              } else if (
                (enableVoiceprintGuard || enableAudioStyleGuard || savedBgmCount > 0) &&
                !binding.item.is_followed &&
                binding.item.item_id.startsWith('BV')
              ) {
                const rhetoric = evaluateSlopRhetoricSignal(
                  binding.item.title,
                  binding.item.author_name,
                );
                const nearThreshold =
                  decision.debug && decision.score >= decision.debug.threshold - 0.14;
                const broadSuspect =
                  /(为什么|为何|凭什么|真相|逻辑|思维|人性|成功|有钱|老板|底层|其实|到底|千万|别再|真正|区别|揭秘|格局|认知|财经|宏观|美联储|大棋)/.test(
                    binding.item.title ?? '',
                  );
                if (rhetoric.matched || nearThreshold) {
                  enqueueAutoVoiceScreen(binding, true);
                } else if (hasBlockVoiceprint || savedBgmCount > 0 || broadSuspect) {
                  enqueueAutoVoiceScreen(binding, false);
                }
              }
            }
          }
          if (batchBlocked > 0) {
            totalAutoBlocked += batchBlocked;
            pet.triggerEat(batchBlocked);
          }
        } catch {
          // Fail-Open: keep original cards visible if SW or Offscreen is unavailable.
          pet.setDegraded(true);
          break;
        }
      }

      if (totalAutoBlocked > 0) {
        refreshPetStatus();
      }
    }

    let scanTimer: number | null = null;

    function scheduleScan(delayMs = 180): void {
      if (!hydrationReady) return;
      if (scanTimer !== null) return;
      scanTimer = window.setTimeout(() => {
        scanTimer = null;
        const eatenPromos = adapter.eatAdCards(hideAds, hideFloorCards, removeBlockedCards);
        if (eatenPromos > 0) {
          pet.triggerEat(eatenPromos, `顺手藏进小窝 +${eatenPromos}`);
        }
        const bindings = adapter.scanCards(apiCache);
        void processBindings(bindings);
      }, delayMs);
    }

    const extractCurrentVideoItem = (): NormalizedItem | null => {
      const bvidMatch = window.location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
      const bvid = bvidMatch?.[1] ?? '';
      if (!bvid) return null;
      const title =
        document
          .querySelector<HTMLElement>(
            'h1.video-title, .video-title, .mediainfo_mediaTitle__Zyiqh',
          )
          ?.textContent?.trim() ||
        document.title.replace(/_哔哩哔哩.*$/, '').trim() ||
        bvid;
      const authorEl = document.querySelector<HTMLAnchorElement>(
        '.up-info-container .up-name, .up-panel-container .up-name, a.up-name',
      );
      const authorName = authorEl?.textContent?.trim() ?? '';
      const authorHref = authorEl?.getAttribute('href') ?? '';
      const authorIdMatch = authorHref.match(/space\.bilibili\.com\/(\d+)/);
      const authorId = authorIdMatch?.[1] ?? '';
      const tags = Array.from(
        document.querySelectorAll<HTMLElement>(
          '.video-tag-container .tag-link, .video-tag-container a',
        ),
      )
        .map((el) => el.textContent?.trim() ?? '')
        .filter((t) => t.length > 0 && t.length <= 24)
        .slice(0, 10);

      return {
        platform: 'bilibili',
        item_id: bvid,
        media_type: 'video',
        title,
        author_name: authorName,
        author_id: authorId,
        tags,
        fetched_at: Date.now(),
      };
    };

    const captureCurrentPageAudio = async (): Promise<{ ok: boolean; message: string }> => {
      const item = extractCurrentVideoItem();
      if (!item) return { ok: false, message: '未识别到当前视频' };
      pet.setListening(true, item.title);
      const wantPcm = enableAudioClap && clapReady;
      try {
        let sample = null;
        let bgmTitle: string | undefined;
        const liveVideo = document.querySelector<HTMLVideoElement>('video');
        if (
          liveVideo &&
          !liveVideo.paused &&
          !liveVideo.ended &&
          liveVideo.readyState >= 2 &&
          !liveVideo.muted
        ) {
          sample = await captureVideoAudioSample(
            liveVideo,
            4000,
            undefined,
            wantPcm,
            (bars) => pet.updateListeningSpectrum(bars),
          );
        }
        if (!sample && item.item_id.startsWith('BV')) {
          const res = await fetchAndAnalyzeBiliHoverAudio(item.item_id, wantPcm);
          sample = res.sample;
          bgmTitle = res.bgmTitle;
        }
        if (!sample) {
          const msg = `采集《${item.title.slice(0, 12)}》音轨失败`;
          pet.setAudioDiagnostic(msg, false);
          return { ok: false, message: msg };
        }
        const label = (bgmTitle || item.title).trim().slice(0, 14) || item.item_id;
        const vpLabel = item.author_name
          ? `AI音色·${item.author_name.slice(0, 8)}`
          : `AI音色·${label.slice(0, 8)}`;
        const vpCentroid =
          sample.voiceWindows && sample.voiceWindows.length > 0
            ? computeVoiceprintCentroid(sample.voiceWindows.map((w) => new Float32Array(w)))
            : null;

        if (sample.style.isLikelySpeechOnly && vpCentroid) {
          const savedVp = await saveAudioCaptureSafely(() =>
            sendMessage<AudioSaveResponse>({
              type: 'ADD_VOICEPRINT',
              label: vpLabel,
              severity: 'block',
              embedding: Array.from(vpCentroid),
              sourceItemId: item.item_id,
            }),
          );
          if (!savedVp.ok) {
            const failMsg = formatAudioSaveFailureMessage('voiceprint', vpLabel);
            pet.setAudioDiagnostic(failMsg, false);
            refreshPetStatus();
            return { ok: false, message: failMsg };
          }
          const addedVpId = savedVp.id;
          pet.triggerBgmDisgust();
          pet.setAudioDiagnostic(`识别为人声口播，已收录「${vpLabel}」到 AI 音色库`, true);
          showUndoToast(
            `识别为人声，已收入 AI 音色库「${vpLabel}」`,
            () => {
              void sendMessage({ type: 'REMOVE_VOICEPRINT', id: addedVpId }).then(() =>
                refreshPetStatus(),
              );
            },
            {
              label: '改存为配乐',
              tone: 'neutral',
              onClick: () => {
                void (async () => {
                  const switched = await sendMessage<{ ok?: boolean; id?: string }>({
                    type: 'CONVERT_AUDIO_SAMPLE',
                    direction: 'voiceprint_to_bgm',
                    sourceId: addedVpId,
                    label,
                    severity: 'block',
                    embedding: Array.from(sample.fingerprint),
                    pcmInt16: sample.pcmInt16,
                    sourceItemId: item.item_id,
                  });
                  if (!switched?.ok || !switched.id) {
                    pet.setAudioDiagnostic('改存失败，原 AI 音色记录已保留', true);
                    refreshPetStatus();
                    return;
                  }
                  pet.setAudioDiagnostic(`已改存《${label}》到配乐集`, true);
                  refreshPetStatus();
                  const bgmId = switched.id;
                  showUndoToast(`已改存至配乐集《${label}》`, () => {
                    void sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: bgmId }).then(() =>
                      refreshPetStatus(),
                    );
                  });
                })();
              },
            },
          );
          refreshPetStatus();
          return { ok: true, message: `已识别为人声，收入 AI 音色库「${vpLabel}」` };
        }

        const savedBgm = await saveAudioCaptureSafely(() =>
          sendMessage<AudioSaveResponse>({
            type: 'ADD_BGM_FINGERPRINT',
            label,
            severity: 'block',
            embedding: Array.from(sample.fingerprint),
            pcmInt16: sample.pcmInt16,
            sourceItemId: item.item_id,
          }),
        );
        if (!savedBgm.ok) {
          const failMsg = formatAudioSaveFailureMessage('bgm', label);
          pet.setAudioDiagnostic(failMsg, false);
          refreshPetStatus();
          return { ok: false, message: failMsg };
        }
        const addedBgmId = savedBgm.id;
        pet.triggerBgmDisgust();
        pet.setAudioDiagnostic(`识别为背景配乐，已收录《${label}》到配乐集`, true);
        showUndoToast(
          `识别为配乐，已收入配乐集《${label}》`,
          () => {
            void sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: addedBgmId }).then(() =>
              refreshPetStatus(),
            );
          },
          vpCentroid
            ? {
                label: '改存为音色',
                tone: 'neutral',
                onClick: () => {
                  void (async () => {
                    const switched = await sendMessage<{ ok?: boolean; id?: string }>({
                      type: 'CONVERT_AUDIO_SAMPLE',
                      direction: 'bgm_to_voiceprint',
                      sourceId: addedBgmId,
                      label: vpLabel,
                      severity: 'block',
                      embedding: Array.from(vpCentroid),
                      sourceItemId: item.item_id,
                    });
                    if (!switched?.ok || !switched.id) {
                      pet.setAudioDiagnostic('改存失败，原配乐记录已保留', true);
                      refreshPetStatus();
                      return;
                    }
                    pet.setAudioDiagnostic(`已改存「${vpLabel}」到 AI 音色库`, true);
                    refreshPetStatus();
                    const vpId = switched.id;
                    showUndoToast(`已改存至 AI 音色库「${vpLabel}」`, () => {
                      void sendMessage({ type: 'REMOVE_VOICEPRINT', id: vpId }).then(() =>
                        refreshPetStatus(),
                      );
                    });
                  })();
                },
              }
            : undefined,
        );
        refreshPetStatus();
        return { ok: true, message: `已识别为配乐，收入配乐集《${label}》` };
      } finally {
        pet.setListening(false);
      }
    };

    const feedCurrentPageVideo = async (): Promise<boolean> => {
      const item = extractCurrentVideoItem();
      if (!item) return false;
      pet.triggerEat(1);
      try {
        await sendMessage<FeedItemResponse>({ type: 'FEED_ITEM', item });
        refreshPetStatus();
        showUndoToast(
          `已将《${item.title.slice(0, 16)}》投喂给宠物`,
          () => {
            pet.triggerSpit();
            void sendMessage({ type: 'UNDO_FEED', itemId: item.item_id }).then(refreshPetStatus);
          },
          item.author_id
            ? {
                label: `拉黑 ${item.author_name || '该UP主'}`,
                onClick: () => {
                  void sendMessage({
                    type: 'FEED_ITEM',
                    item,
                    blockAuthor: true,
                  }).then(refreshPetStatus);
                },
              }
            : undefined,
        );
        return true;
      } catch {
        return false;
      }
    };

    const attachVideoPageBgmMonitor = () => {
      const isPlaybackPage =
        window.location.pathname.startsWith('/video/') ||
        window.location.pathname.startsWith('/bangumi/play/');
      if (!isPlaybackPage) {
        pet.setActiveVideoContext(null);
        adapter.removePlaybackControls();
        return;
      }
      const liveTitle =
        document.querySelector<HTMLElement>('h1.video-title, .video-title, .mediainfo_mediaTitle__Zyiqh')?.textContent?.trim() ||
        document.title.replace(/_哔哩哔哩.*$/, '').trim() ||
        '当前 B 站视频';
      pet.setActiveVideoContext(liveTitle);

      if (!window.location.pathname.startsWith('/video/')) return;
      const bvidMatch = window.location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
      const bvid = bvidMatch?.[1] ?? '';
      if (!bvid) return;

      adapter.attachPlaybackControls(bvid, {
        onCaptureAudio: captureCurrentPageAudio,
        onFeedCurrent: feedCurrentPageVideo,
      });

      if (bvid === lastCheckedBvid) return;

      const video = document.querySelector<HTMLVideoElement>('video');
      if (!video) return;

      const runCheck = async () => {
        if ((!enableAudioStyleGuard && savedBgmCount === 0) || bvid === lastCheckedBvid) return;
        if (video.paused || video.ended) return;
        lastCheckedBvid = bvid;

        // 1. Passive 0ms check for Bilibili's official BGM tag (e.g. "Sold Out", "The Spectre").
        const bgmTagText = Array.from(
          document.querySelectorAll<HTMLElement>(
            '.bgm-tag, [class*="bgm-link"], .video-tag-container a',
          ),
        )
          .map((el) => el.textContent?.trim() ?? '')
          .join(' ');
        const overusedBgmHit = enableAudioStyleGuard ? matchOverusedBgmTitle(bgmTagText) : null;
        const pageTitle =
          document.querySelector<HTMLElement>('h1.video-title, .video-title')?.textContent?.trim() ??
          document.title.replace(/_哔哩哔哩.*$/, '').trim();

        // 2. Live 4-second audio sampling (fingerprint + Audio L1 physical style + optional CLAP PCM).
        pet.setListening(true, pageTitle);
        const wantPcm = enableAudioClap && clapReady && savedBgmCount > 0;
        const sample = await captureVideoAudioSample(
          video,
          4000,
          undefined,
          wantPcm,
          (bars) => pet.updateListeningSpectrum(bars),
        ).finally(() => {
          pet.setListening(false);
        });
        if (!sample) return;

        // Hard trigger #1: L1 physical style (heavy EDM bass beat or repetitive meme loop).
        const diagBase = `[${bvid}] 鼓点:${sample.style.bassBeatScore.toFixed(2)} 循环:${sample.style.loopScore.toFixed(2)}${sample.style.isLikelySpeechOnly ? ' (人声)' : ''}`;
        if (enableAudioStyleGuard && sample.style.hardDisgust) {
          const reason = `触发L1:${sample.style.flags.join('+')}`;
          console.info('[AFP Audio]', diagBase, reason);
          pet.setAudioDiagnostic(`最近听歌 ${diagBase} → ${reason}`, true);
          pet.triggerBgmDisgust();
          return;
        }

        // Hard / soft trigger #2: user's saved BGM fingerprint bank (CLAP 512-dim or DSP 64-dim).
        let matchInfo = '';
        if (savedBgmCount > 0) {
          const match = await sendMessage<MatchBgmResponse>({
            type: 'MATCH_BGM_FINGERPRINT',
            embedding: Array.from(sample.fingerprint),
            pcmInt16: sample.pcmInt16,
          });
          if (match?.ok) {
            matchInfo = ` 指纹:${match.score.toFixed(2)}${match.label ? `(${match.label})` : ''}`;
          }
          if (match?.ok && match.matched) {
            if (match.severity !== 'penalty') {
              const reason = `命中黑名单「${match.label ?? 'BGM'}」(${match.score.toFixed(2)})`;
              console.info('[AFP Audio]', diagBase, reason);
              pet.setAudioDiagnostic(`最近听歌 ${diagBase} → ${reason}`, true);
              pet.triggerBgmDisgust();
              return;
            }
            // Soft low-taste penalty BGM (e.g. Sold Out): trigger visual disgust when combined
            // with clickbait title or noticeable beat/loop energy.
            if (
              isClickbaitTitle(pageTitle) ||
              sample.style.bassBeatScore >= 0.45 ||
              sample.style.loopScore >= 0.65
            ) {
              const reason = `命中降权BGM「${match.label ?? 'BGM'}」(${match.score.toFixed(2)})`;
              console.info('[AFP Audio]', diagBase, reason);
              pet.setAudioDiagnostic(`最近听歌 ${diagBase} → ${reason}`, true);
              pet.triggerBgmDisgust();
              return;
            }
          }
        }

        // Trigger #2.5: AI TTS / narrator voiceprint guard (direct block or rhetoric-escalated penalty).
        if (enableVoiceprintGuard && sample.voiceWindows && sample.voiceWindows.length > 0) {
          const pageAuthor =
            document.querySelector<HTMLElement>('.up-name, .username')?.textContent?.trim() ?? '';
          const vpMatch = await sendMessage<MatchVoiceprintResponse>({
            type: 'MATCH_VOICEPRINT',
            windows: sample.voiceWindows,
            title: pageTitle,
            author: pageAuthor,
          });
          if (vpMatch?.ok && vpMatch.matched) {
            if (vpMatch.severity === 'block' || vpMatch.escalatedByRhetoric) {
              const modeTag = vpMatch.escalatedByRhetoric ? '+伪因果话术' : '';
              const reason = `命中AI音色「${vpMatch.label ?? 'AI配音'}」${modeTag}(${vpMatch.score.toFixed(2)})`;
              console.info('[AFP Voice]', diagBase, reason);
              pet.setAudioDiagnostic(`最近听声 ${diagBase} → ${reason}`, true);
              pet.triggerBgmDisgust();
              showVoiceAlertToast(reason);
              return;
            }
          }
        }

        // Soft trigger #3: passive overused BGM tag (e.g. Sold Out) + clickbait/beat combo.
        if (
          overusedBgmHit &&
          (isClickbaitTitle(pageTitle) || sample.style.bassBeatScore >= 0.45)
        ) {
          const reason = `命中内置滥用歌名「${overusedBgmHit}」`;
          console.info('[AFP Audio]', diagBase, reason);
          pet.setAudioDiagnostic(`最近听歌 ${diagBase} → ${reason}`, true);
          pet.triggerBgmDisgust();
          return;
        }

        console.info('[AFP Audio]', diagBase + matchInfo, '→ 正常');
        pet.setAudioDiagnostic(`最近听歌 ${diagBase}${matchInfo} → 正常`, false);
      };

      if (!video.paused) {
        void runCheck();
      } else {
        video.addEventListener('playing', () => void runCheck(), { once: true });
      }
    };

    const attachSponsorBlockMonitor = async () => {
      if (!enableSponsorBlock) return;
      if (!window.location.pathname.startsWith('/video/')) return;
      const bvidMatch = window.location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
      const bvid = bvidMatch?.[1] ?? '';
      if (!bvid || bvid === lastSponsorBvid) return;
      lastSponsorBvid = bvid;

      if (sponsorCleanup) {
        sponsorCleanup();
        sponsorCleanup = null;
      }

      const res = await sendMessage<SponsorSegmentsResponse>({
        type: 'GET_SPONSOR_SEGMENTS',
        bvid,
      }).catch(() => ({ ok: false, segments: [] }));

      if (!res?.ok || !Array.isArray(res.segments) || res.segments.length === 0) return;

      // Full-video sponsor/promo warning -> pure visual Pikachu disgust reaction.
      const hasFullPromo = res.segments.some((s) => s.actionType === 'full');
      if (hasFullPromo) {
        pet.triggerBgmDisgust();
      }

      const skipSegments = res.segments.filter((s) => s.actionType === 'skip');
      if (skipSegments.length === 0) return;

      const video = document.querySelector<HTMLVideoElement>('video');
      if (!video) return;

      const skippedUuids = new Set<string>();
      const onTimeUpdate = () => {
        if (!enableSponsorBlock) return;
        const t = video.currentTime;
        for (const seg of skipSegments) {
          const [start, end] = seg.segment;
          if (t >= start && t < end - 0.5 && !skippedUuids.has(seg.UUID)) {
            skippedUuids.add(seg.UUID);
            const dur = Math.max(1, Math.round(end - start));
            video.currentTime = end;
            pet.triggerEat(1, `顺手跳过了 ${dur}s 片段`);
            showUndoToast(`⚡ 已自动跳过 ${dur} 秒恰饭片段`, () => {
              video.currentTime = start;
            });
            const btn = document.querySelector<HTMLButtonElement>('#afp-undo-toast button');
            if (btn) btn.textContent = '跳回';
            break;
          }
        }
      };

      video.addEventListener('timeupdate', onTimeUpdate);
      sponsorCleanup = () => {
        video.removeEventListener('timeupdate', onTimeUpdate);
      };
    };

    // Hover-to-preview silent audio & SponsorBlock pre-check on feed/search cards.
    const hoverCache = new Map<string, 'clean' | 'disgust'>();
    const hoverReasonCache = new Map<string, string>();
    const autoVoiceQueue: Array<{ binding: CardBinding; highPriority: boolean }> = [];
    const autoVoiceQueuedIds = new Set<string>();
    let autoVoiceRunning = false;
    let autoVoiceCooldownUntil = 0;
    const MAX_AUTO_VOICE_QUEUE = 16;
    let hoverTimer: number | null = null;
    let hoverAbort: AbortController | null = null;
    let activeHoverCard: HTMLElement | null = null;

    const flashCardDisgustRing = (card: HTMLElement, reason?: string) => {
      const prevOutline = card.style.outline;
      const prevOffset = card.style.outlineOffset;
      card.style.outline = '2px solid rgba(244, 63, 94, 0.85)';
      card.style.outlineOffset = '2px';
      if (reason && !card.querySelector('.afp-voice-badge')) {
        if (window.getComputedStyle(card).position === 'static') {
          card.style.position = 'relative';
        }
        const badge = document.createElement('div');
        badge.className = 'afp-voice-badge';
        Object.assign(badge.style, {
          position: 'absolute',
          top: '8px',
          right: '8px',
          zIndex: '25',
          maxWidth: '85%',
          padding: '3px 7px',
          borderRadius: '6px',
          background: 'rgba(190, 18, 60, 0.92)',
          color: '#fff1f2',
          fontSize: '11px',
          fontWeight: '600',
          lineHeight: '1.3',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          pointerEvents: 'none',
          boxShadow: '0 2px 8px rgba(0,0,0,0.28)',
        });
        badge.textContent = reason;
        card.appendChild(badge);
      }
      window.setTimeout(() => {
        card.style.outline = prevOutline;
        card.style.outlineOffset = prevOffset;
      }, 2800);
    };

    const runAutoVoiceQueue = async () => {
      if (autoVoiceRunning) return;
      autoVoiceRunning = true;
      let queueEngagedListening = false;
      try {
        while (autoVoiceQueue.length > 0) {
          if (Date.now() < autoVoiceCooldownUntil) {
            autoVoiceQueue.length = 0;
            break;
          }
          // Pick the next item closest to the visible viewport (highPriority first).
          const vh = window.innerHeight || 900;
          let bestIdx = 0;
          let bestRank = Infinity;
          for (let i = 0; i < autoVoiceQueue.length; i++) {
            const entry = autoVoiceQueue[i];
            const rect = entry.binding.element.getBoundingClientRect();
            const dist = rect.top >= 0 && rect.top <= vh ? 0 : Math.abs(rect.top);
            const rank = (entry.highPriority ? 0 : 10000) + dist;
            if (rank < bestRank) {
              bestRank = rank;
              bestIdx = i;
            }
          }
          const { binding } = autoVoiceQueue.splice(bestIdx, 1)[0];
          const bvid = binding.item.item_id;
          if (
            (!enableVoiceprintGuard && !enableAudioStyleGuard && savedBgmCount === 0) ||
            !binding.element.isConnected ||
            binding.element.querySelector('.afp-card-mask') ||
            hoverCache.has(bvid)
          ) {
            continue;
          }
          const rect = binding.element.getBoundingClientRect();
          // Skip cards far off-screen to avoid wasting requests.
          if (rect.bottom < -vh || rect.top > vh * 2.2) {
            autoVoiceQueuedIds.delete(bvid);
            continue;
          }
          // Show pure-visual listening indicator (animated waveform + skin-tinted breathing ring)
          // directly on the card without covering thumbnails with text badges.
          queueEngagedListening = true;
          pet.setListening(true, binding.item.title);
          adapter.setCardListening(binding.element, true);
          try {

            // 128KB (~10-12s of 64kbps AAC) trimmed to valid MP4 box boundary for reliable decode.
            const wantPcm = enableAudioClap && clapReady && savedBgmCount > 0;
            const audioRes = await fetchAndAnalyzeBiliHoverAudio(bvid, wantPcm, undefined, 131071);
            if (audioRes.rateLimited) {
              autoVoiceCooldownUntil = Date.now() + 60_000;
              console.log('[AFP AutoVoice]', bvid, '→ 触发B站频控，暂停60秒', audioRes.error);
              pet.setAudioDiagnostic('[自动筛声] 触发B站频控，自动暂停60秒', false);
              break;
            }
            const sample = audioRes.sample;
            if (!sample) {
              console.log(
                '[AFP AutoVoice]',
                bvid,
                binding.item.title.slice(0, 16),
                `→ 失败(${audioRes.error ?? 'empty'})`,
              );
              pet.setAudioDiagnostic(
                `[自动筛声 ${bvid}] 音频获取失败(${audioRes.error ?? 'empty'})`,
                false,
              );
              hoverCache.set(bvid, 'clean');
            } else {
              let blockedReason: string | null = null;
              let blockedScore = 0;

              // 1. Piggyback Audio L1 physical style check (EDM bass beat / meme loop) on the same decoded track.
              if (enableAudioStyleGuard && sample.style.hardDisgust) {
                blockedReason = `洗脑音轨：${sample.style.flags.join('+')}`;
                blockedScore = Math.max(sample.style.bassBeatScore, sample.style.loopScore);
              }

              // 2. Piggyback user's BGM fingerprint bank (CLAP or DSP) on the same decoded track.
              //    Skip pure-speech clips (`isLikelySpeechOnly`) so two BGM-free talking-head videos
              //    never false-positive against each other in CLAP/DSP BGM space.
              if (!blockedReason && savedBgmCount > 0 && !sample.style.isLikelySpeechOnly) {
                const bgmMatch = await sendMessage<MatchBgmResponse>({
                  type: 'MATCH_BGM_FINGERPRINT',
                  embedding: Array.from(sample.fingerprint),
                  pcmInt16: sample.pcmInt16,
                });
                if (
                  bgmMatch?.ok &&
                  bgmMatch.matched &&
                  (bgmMatch.severity !== 'penalty' ||
                    isClickbaitTitle(binding.item.title) ||
                    sample.style.bassBeatScore >= 0.45 ||
                    sample.style.loopScore >= 0.65)
                ) {
                  blockedReason = `命中配乐「${bgmMatch.label ?? 'BGM'}」(${bgmMatch.score.toFixed(2)})`;
                  blockedScore = bgmMatch.score;
                }
              }

              // 3. AI TTS / narrator voiceprint check.
              if (
                !blockedReason &&
                enableVoiceprintGuard &&
                sample.voiceWindows &&
                sample.voiceWindows.length > 0
              ) {
                const vpMatch = await sendMessage<MatchVoiceprintResponse>({
                  type: 'MATCH_VOICEPRINT',
                  windows: sample.voiceWindows,
                  title: binding.item.title,
                  author: binding.item.author_name,
                });
                console.log(
                  '[AFP AutoVoice]',
                  bvid,
                  binding.item.title.slice(0, 16),
                  `wins=${sample.voiceWindows.length}`,
                  vpMatch,
                );
                if (
                  vpMatch?.ok &&
                  vpMatch.matched &&
                  (vpMatch.severity === 'block' || vpMatch.escalatedByRhetoric)
                ) {
                  const modeTag = vpMatch.escalatedByRhetoric ? '+伪因果话术' : '';
                  blockedReason = `AI音色「${vpMatch.label ?? 'AI配音'}」${modeTag}(${vpMatch.score.toFixed(2)})`;
                  blockedScore = vpMatch.score;
                } else {
                  const info = vpMatch?.matched
                    ? `命中${vpMatch.label ?? ''}(${vpMatch.score.toFixed(2)})但为联合模式且未中话术`
                    : `最高声纹分 ${(vpMatch?.score ?? 0).toFixed(2)}`;
                  pet.setAudioDiagnostic(`[自动筛声 ${bvid}] ${info} → 放行`, false);
                }
              }

              if (blockedReason) {
                hoverCache.set(bvid, 'disgust');
                hoverReasonCache.set(bvid, blockedReason);
                adapter.applyMask(
                  binding,
                  {
                    item_id: bvid,
                    blocked: true,
                    layer: 'L3',
                    score: blockedScore,
                    reason: blockedReason,
                  },
                  callbacks,
                  removeBlockedCards,
                );
                pet.setAudioDiagnostic(`[自动筛声 ${bvid}] → ${blockedReason}`, true);
              } else {
                hoverCache.set(bvid, 'clean');
              }
            }
          } catch (err) {
            console.log('[AFP AutoVoice]', bvid, '→ 异常', err);
          } finally {
            adapter.setCardListening(binding.element, false);
          }
          // Gentle pacing (1.1s between cards) to stay safely under Bilibili rate limits.
          if (autoVoiceQueue.length > 0) {
            await new Promise((r) => window.setTimeout(r, 1100));
          }
        }
      } finally {
        autoVoiceRunning = false;
        if (queueEngagedListening) {
          pet.setListening(false);
        }
      }
    };

    const enqueueAutoVoiceScreen = (binding: CardBinding, highPriority = false) => {
      const bvid = binding.item.item_id;
      if (Date.now() < autoVoiceCooldownUntil) return;
      if (hoverCache.has(bvid) || autoVoiceQueuedIds.has(bvid)) return;
      if (autoVoiceQueue.length >= MAX_AUTO_VOICE_QUEUE) {
        if (!highPriority) return;
        const dropIdx = autoVoiceQueue.findIndex((q) => !q.highPriority);
        if (dropIdx >= 0) autoVoiceQueue.splice(dropIdx, 1);
        else return;
      }
      autoVoiceQueuedIds.add(bvid);
      autoVoiceQueue.push({ binding, highPriority });
      void runAutoVoiceQueue();
    };

    const runHoverPreviewCheck = async (card: HTMLElement, bvid: string) => {
      const cached = hoverCache.get(bvid);
      if (cached === 'disgust') {
        pet.triggerBgmDisgust();
        flashCardDisgustRing(card, hoverReasonCache.get(bvid));
        return;
      }
      if (cached === 'clean') return;

      if (hoverAbort) hoverAbort.abort();
      const controller = new AbortController();
      hoverAbort = controller;

      const cardTitle =
        card.querySelector<HTMLElement>('.bili-video-card__info--tit, .title')?.textContent?.trim() ??
        '';

      pet.setListening(true);
      try {
        const [sponsorRes, audioRes] = await Promise.all([
          enableSponsorBlock
            ? sendMessage<SponsorSegmentsResponse>({
                type: 'GET_SPONSOR_SEGMENTS',
                bvid,
              }).catch(() => ({ ok: false, segments: [] }))
            : Promise.resolve({ ok: false, segments: [] }),
          fetchAndAnalyzeBiliHoverAudio(
            bvid,
            enableAudioClap && clapReady && savedBgmCount > 0,
            controller.signal,
          ),
        ]);

        if (controller.signal.aborted) return;

        let disgusted = false;
        let hoverReason = '正常';

        // 1. SponsorBlock full-video promo check.
        if (sponsorRes?.ok && sponsorRes.segments.some((s) => s.actionType === 'full')) {
          disgusted = true;
          hoverReason = 'SponsorBlock 整期恰饭';
        }

        // 2. Audio L1 physical style & BGM fingerprint (CLAP or DSP).
        const sample = audioRes.sample;
        const diagBase = sample
          ? `[悬停 ${bvid}] 鼓点:${sample.style.bassBeatScore.toFixed(2)} 循环:${sample.style.loopScore.toFixed(2)}`
          : `[悬停 ${bvid}] 未获取到音频`;
        if (!disgusted && sample) {
          if (enableAudioStyleGuard && sample.style.hardDisgust) {
            disgusted = true;
            hoverReason = `触发L1:${sample.style.flags.join('+')}`;
          } else if (savedBgmCount > 0 && !sample.style.isLikelySpeechOnly) {
            const match = await sendMessage<MatchBgmResponse>({
              type: 'MATCH_BGM_FINGERPRINT',
              embedding: Array.from(sample.fingerprint),
              pcmInt16: sample.pcmInt16,
            });
            if (match?.ok && match.matched) {
              if (
                match.severity !== 'penalty' ||
                isClickbaitTitle(cardTitle) ||
                sample.style.bassBeatScore >= 0.45 ||
                sample.style.loopScore >= 0.65
              ) {
                disgusted = true;
                hoverReason = `命中指纹「${match.label ?? 'BGM'}」(${match.score.toFixed(2)})`;
              }
            }
          }
        }

        if (
          !disgusted &&
          sample &&
          enableVoiceprintGuard &&
          sample.voiceWindows &&
          sample.voiceWindows.length > 0
        ) {
          const cardAuthor =
            card
              .querySelector<HTMLElement>('.bili-video-card__info--author, .upname, .name')
              ?.textContent?.trim() ?? '';
          const vpMatch = await sendMessage<MatchVoiceprintResponse>({
            type: 'MATCH_VOICEPRINT',
            windows: sample.voiceWindows,
            title: cardTitle,
            author: cardAuthor,
          });
          if (vpMatch?.ok && vpMatch.matched) {
            if (vpMatch.severity === 'block' || vpMatch.escalatedByRhetoric) {
              disgusted = true;
              const modeTag = vpMatch.escalatedByRhetoric ? '+伪因果话术' : '';
              hoverReason = `命中AI音色「${vpMatch.label ?? 'AI配音'}」${modeTag}(${vpMatch.score.toFixed(2)})`;
            }
          }
        }

        console.info('[AFP Audio Hover]', diagBase, '→', hoverReason);
        pet.setAudioDiagnostic(`${diagBase} → ${hoverReason}`, disgusted);

        hoverCache.set(bvid, disgusted ? 'disgust' : 'clean');
        if (disgusted) {
          hoverReasonCache.set(bvid, hoverReason);
          pet.triggerBgmDisgust();
          flashCardDisgustRing(card, hoverReason);
        }
      } finally {
        if (hoverAbort === controller) {
          hoverAbort = null;
        }
        pet.setListening(false);
      }
    };

    document.body.addEventListener('mouseover', (event) => {
      if (!enableHoverAudioPreview) return;
      if (!enableAudioStyleGuard && !enableVoiceprintGuard && savedBgmCount === 0 && !enableSponsorBlock) return;
      const card = (event.target as HTMLElement | null)?.closest<HTMLElement>(
        '.bili-video-card, .video-page-card-small',
      );
      if (!card || card === activeHoverCard) return;
      if (card.closest('#biliMainHeader, .bili-header, header')) return;
      if (card.querySelector('.afp-card-mask')) return;

      const link = card.querySelector<HTMLAnchorElement>('a[href*="/video/BV"]');
      const bvid = link?.getAttribute('href')?.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1];
      if (!bvid) return;

      activeHoverCard = card;
      if (hoverTimer !== null) window.clearTimeout(hoverTimer);
      hoverTimer = window.setTimeout(() => {
        hoverTimer = null;
        if (activeHoverCard === card) {
          void runHoverPreviewCheck(card, bvid);
        }
      }, 600);
    });

    document.body.addEventListener('mouseout', (event) => {
      if (!activeHoverCard) return;
      const related = event.relatedTarget as Node | null;
      if (related && activeHoverCard.contains(related)) return;
      activeHoverCard = null;
      if (hoverTimer !== null) {
        window.clearTimeout(hoverTimer);
        hoverTimer = null;
      }
      if (hoverAbort) {
        hoverAbort.abort();
        hoverAbort = null;
        if (!autoVoiceRunning) {
          pet.setListening(false);
        }
      }
    });

    const observer = new MutationObserver((mutations) => {
      if (!hydrationReady) return;
      const hasExternalChange = mutations.some((m) => {
        const target = m.target as HTMLElement | null;
        if (!target) return false;
        if (
          target.id === 'afp-floating-pet-host' ||
          target.id === 'afp-undo-toast' ||
          target.classList?.contains('afp-card-mask')
        ) {
          return false;
        }
        return true;
      });
      if (hasExternalChange) {
        scheduleScan(180);
        if (window.location.pathname.startsWith('/video/')) {
          attachVideoPageBgmMonitor();
          void attachSponsorBlockMonitor();
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    // Start as soon as the MAIN-world Vue hydration probe confirms #app, #biliMainHeader,
    // and cards have finished hydrating (no hardcoded delay guessing).
    if (document.documentElement.dataset.afpHydrated === '1') {
      beginScanning();
    } else {
      const armSafetyFallback = () => {
        window.setTimeout(beginScanning, 6500);
      };
      if (document.readyState === 'complete') {
        armSafetyFallback();
      } else {
        window.addEventListener('load', armSafetyFallback, { once: true });
      }
    }
  },
});
