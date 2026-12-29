import { DouyinAdapter } from '@/adapters/douyin';
import type { AdapterCallbacks, CardBinding } from '@/adapters/base';
import {
  formatAudioSaveFailureMessage,
  saveAudioCaptureSafely,
  type AudioSaveResponse,
} from '@/engine/audio-capture-save';
import {
  captureVideoAudioSample,
  decodeAndAnalyzeAudioBuffer,
  findActivePlayingVideo,
  findAllVideos,
} from '@/engine/audio-fingerprint';
import { isClickbaitTitle } from '@/engine/l1-rules';
import { computeVoiceprintCentroid } from '@/engine/voiceprint';
import type { NormalizedItem } from '@/types/item';
import type {
  EvaluateBatchResponse,
  ExportDataResponse,
  ExtensionMessage,
  FeedItemResponse,
  ImportDataResponse,
  MatchBgmResponse,
  MatchVoiceprintResponse,
  PetDataBackup,
  PetStatus,
  SyncNowResponse,
} from '@/types/messages';
import { FloatingPetController } from '@/ui/floating-pet';
import {
  DEFAULT_PET_SKIN_ID,
  getCustomPetSkinRecords,
  registerCustomPetSkins,
  type CustomPetSkinRecord,
} from '@/ui/pet-skins';

const CUSTOM_SKINS_STORAGE_KEY = 'afp_custom_skins_v1';
const UNDO_TOAST_MS = 4000;

async function sendMessage<T>(msg: ExtensionMessage): Promise<T> {
  if (!browser?.runtime?.sendMessage) {
    throw new Error('Extension context invalidated');
  }
  return browser.runtime.sendMessage(msg) as Promise<T>;
}

function showUndoToast(
  message: string,
  onUndo: () => void,
  extraAction?: { label: string; onClick: () => void },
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
    background: 'rgba(28, 25, 23, 0.92)',
    color: '#FAF5EB',
    fontSize: '13px',
    boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
    border: '1px solid rgba(255,255,255,0.14)',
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
    background: '#D6A667',
    color: '#1C1A22',
    fontWeight: '700',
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
    Object.assign(extraBtn.style, {
      padding: '3px 8px',
      borderRadius: '6px',
      border: '1px solid rgba(248, 113, 113, 0.55)',
      background: 'rgba(239, 68, 68, 0.2)',
      color: '#fecaca',
      fontWeight: '600',
      cursor: 'pointer',
    });
    extraBtn.addEventListener('click', () => {
      toast.remove();
      extraAction.onClick();
    });
    toast.appendChild(extraBtn);
  }

  document.body.appendChild(toast);
  window.setTimeout(() => {
    if (toast.isConnected) toast.remove();
  }, UNDO_TOAST_MS);
}

export default defineContentScript({
  matches: ['*://www.douyin.com/*', '*://douyin.com/*'],
  runAt: 'document_idle',
  main() {
    if ((window as unknown as { __afpDyMounted?: boolean }).__afpDyMounted) return;
    (window as unknown as { __afpDyMounted?: boolean }).__afpDyMounted = true;

    const adapter = new DouyinAdapter();
    const apiCache = new Map<string, NormalizedItem>();
    const evaluatedCardKeys = new WeakMap<HTMLElement, string>();
    const inflightIds = new Set<string>();
    let scanTimer: number | null = null;
    let rescanTimer: number | null = null;
    let lastBackend: PetStatus['backend'] | null = null;
    let debugMode = false;
    let enableAudioStyleGuard = true;
    let enableAudioClap = false;
    let enableVoiceprintGuard = true;
    let clapReady = false;
    let savedBgmCount = 0;
    const checkedVideoSrc = new WeakMap<HTMLVideoElement, string>();
    let bgmCheckInFlight = false;

    // Receive decrypted MSE audio chunks from MAIN-world `mse-audio-proxy.content.ts`
    // (100% mute-immune, CORS-immune, zero extra network requests).
    const mseAudioCache = new Map<string, ArrayBuffer>();
    const mseAudioWaiters = new Map<string, Array<(buf: ArrayBuffer) => void>>();

    const getOrWaitMseAudio = (blobUrl: string, timeoutMs = 900): Promise<ArrayBuffer | null> => {
      if (!blobUrl || !blobUrl.startsWith('blob:')) return Promise.resolve(null);
      const cached = mseAudioCache.get(blobUrl);
      if (cached) return Promise.resolve(cached);
      return new Promise<ArrayBuffer | null>((resolve) => {
        const list = mseAudioWaiters.get(blobUrl) ?? [];
        const onArrive = (buf: ArrayBuffer) => {
          window.clearTimeout(timer);
          resolve(buf);
        };
        const timer = window.setTimeout(() => {
          const curr = mseAudioWaiters.get(blobUrl);
          if (curr) {
            const idx = curr.indexOf(onArrive);
            if (idx >= 0) curr.splice(idx, 1);
          }
          resolve(null);
        }, timeoutMs);
        list.push(onArrive);
        mseAudioWaiters.set(blobUrl, list);
      });
    };

    const sampleDouyinVideo = async (
      video: HTMLVideoElement,
      wantPcm: boolean,
      onProgress?: (pct: number) => void,
      onSpectrum?: (bars: number[]) => void,
    ) => {
      const src = video.currentSrc || video.src || '';
      if (src.startsWith('blob:')) {
        const mseBuf = await getOrWaitMseAudio(src, video.muted ? 1100 : 350);
        if (mseBuf) {
          const decoded = await decodeAndAnalyzeAudioBuffer(
            mseBuf,
            wantPcm,
            onProgress,
            onSpectrum,
          );
          if (decoded) return decoded;
        }
      }
      return captureVideoAudioSample(video, 4000, onProgress, wantPcm, onSpectrum);
    };

    window.addEventListener('message', (ev) => {
      if (ev.source !== window || ev.origin !== window.location.origin) return;
      const data = ev.data as
        | { source?: string; blobUrl?: string; buffer?: ArrayBuffer }
        | undefined;
      if (
        data?.source !== 'afp-mse-audio-tap' ||
        !data.blobUrl ||
        !(data.buffer instanceof ArrayBuffer)
      ) {
        return;
      }
      if (mseAudioCache.size >= 24) {
        const oldestKey = mseAudioCache.keys().next().value;
        if (oldestKey) mseAudioCache.delete(oldestKey);
      }
      mseAudioCache.set(data.blobUrl, data.buffer);
      const waiters = mseAudioWaiters.get(data.blobUrl);
      if (waiters && waiters.length > 0) {
        mseAudioWaiters.delete(data.blobUrl);
        for (const fn of waiters) fn(data.buffer);
      }
      const matchVideo = findAllVideos().find(
        (v) => (v.currentSrc || v.src) === data.blobUrl && !v.paused && !v.ended,
      );
      if (matchVideo) {
        void runDouyinVideoBgmCheck(matchVideo);
      }
    });

    const scheduleRescanVisible = (delayMs = 180) => {
      if (rescanTimer !== null) window.clearTimeout(rescanTimer);
      rescanTimer = window.setTimeout(() => {
        rescanTimer = null;
        void runScan(true);
      }, delayMs);
    };

    const refreshPetStatus = () => {
      void sendMessage<PetStatus>({ type: 'GET_STATUS' })
        .then((status) => {
          if (status && typeof status.todayEaten === 'number' && status.config) {
            const prevBackend = lastBackend;
            lastBackend = status.backend;
            debugMode = status.config.debugMode ?? false;
            enableAudioStyleGuard = status.config.enableAudioStyleGuard ?? true;
            enableAudioClap = status.config.enableAudioClap ?? false;
            enableVoiceprintGuard = status.config.enableVoiceprintGuard ?? true;
            clapReady = Boolean(status.clapReady);
            savedBgmCount = status.bgmFingerprints?.length ?? 0;
            pet.syncStatus(status);
            if (!debugMode) {
              adapter.clearAllDebugBadges();
            }
            if (prevBackend === 'ngram' && status.backend !== 'ngram' && status.modelReady) {
              scheduleRescanVisible(100);
            } else if (!status.modelReady && status.modelLoading) {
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
      platform: 'douyin',
      onConfigPatch: (patch, rescan) => {
        if (typeof patch.debugMode === 'boolean') {
          debugMode = patch.debugMode;
          if (!debugMode) adapter.clearAllDebugBadges();
        }
        if (typeof patch.enableAudioStyleGuard === 'boolean') {
          enableAudioStyleGuard = patch.enableAudioStyleGuard;
        }
        if (typeof patch.enableAudioClap === 'boolean') {
          enableAudioClap = patch.enableAudioClap;
        }
        void sendMessage({ type: 'UPDATE_CONFIG', patch })
          .then(() => {
            if (rescan) scheduleRescanVisible(patch.debugMode !== undefined ? 60 : 240);
          })
          .catch(() => {
            pet.setDegraded(true, undefined, false, '扩展刚更新，请按 F5 刷新当前页面');
          });
      },
      onSkinChange: (skinId) => {
        void sendMessage({ type: 'UPDATE_CONFIG', patch: { petSkin: skinId } }).catch(() => {});
        scheduleRescanVisible(60);
      },
      onSyncNativeDislikeChange: (enabled) => {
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
        const res = await sendMessage<{
          items: Array<{
            id: string;
            text: string;
            hitCount: number;
            spitCount: number;
            weight: number;
            createdAt: number;
            platform: 'bilibili' | 'xiaohongshu' | 'douyin';
          }>;
          total: number;
          hasMore: boolean;
        }>({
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
            platform: entry.platform ?? 'douyin',
            media_type: 'short_video',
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
          // Non-fatal.
        }
        pet.refreshSkinPicker();
        pet.applySkin(record.id);
        void sendMessage({ type: 'UPDATE_CONFIG', patch: { petSkin: record.id } }).catch(() => {});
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
        const activeVideo = findActivePlayingVideo();
        if (!activeVideo) {
          return { ok: false, message: '未检测到视频播放器，请先点开任意抖音视频' };
        }
        const hasHttpUrl =
          activeVideo.currentSrc.startsWith('http://') ||
          activeVideo.currentSrc.startsWith('https://') ||
          activeVideo.src.startsWith('http://') ||
          activeVideo.src.startsWith('https://');
        if ((activeVideo.paused || activeVideo.ended) && !hasHttpUrl) {
          return { ok: false, message: '请先播放视频（需有声音），再点采集' };
        }
        pet.setListening(true);
        const wantPcm = enableAudioClap && clapReady;
        const sample = await sampleDouyinVideo(activeVideo, wantPcm, onProgress, (bars) =>
          pet.updateListeningSpectrum(bars),
        ).finally(() => {
          pet.setListening(false);
        });
        if (!sample) {
          return {
            ok: false,
            message: '采集失败：请取消静音并确保视频正在播放（若刚更新插件请先刷新页面）',
          };
        }
        const label =
          document
            .querySelector<HTMLElement>('[data-e2e="video-desc"], [data-e2e="video-title"]')
            ?.textContent?.trim()
            .slice(0, 14) || '抖音BGM';
        const saved = await saveAudioCaptureSafely(() =>
          sendMessage<AudioSaveResponse>({
            type: 'ADD_BGM_FINGERPRINT',
            label,
            severity,
            embedding: Array.from(sample.fingerprint),
            pcmInt16: sample.pcmInt16,
          }),
        );
        if (!saved.ok) {
          refreshPetStatus();
          return { ok: false, message: formatAudioSaveFailureMessage('bgm', label) };
        }
        pet.triggerBgmDisgust();
        refreshPetStatus();
        const tag = severity === 'penalty' ? '记一笔' : '收进小窝';
        const addedId = saved.id;
        showUndoToast(`已收录配乐「${label}」(${tag})`, () => {
          void sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: addedId }).then(() =>
            refreshPetStatus(),
          );
        });
        return { ok: true, message: `已收录「${label}」(${tag})` };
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
        const activeVideo = findActivePlayingVideo();
        if (!activeVideo) {
          return { ok: false, message: '未检测到视频播放器，请先点开任意抖音视频' };
        }
        pet.setListening(true);
        const sample = await sampleDouyinVideo(activeVideo, false, onProgress, (bars) =>
          pet.updateListeningSpectrum(bars),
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
        const label =
          document
            .querySelector<HTMLElement>('[data-e2e="video-desc"], [data-e2e="video-title"]')
            ?.textContent?.trim()
            .slice(0, 10) || '抖音AI音色';
        const vpLabel = `AI音色·${label}`;
        const saved = await saveAudioCaptureSafely(() =>
          sendMessage<AudioSaveResponse>({
            type: 'ADD_VOICEPRINT',
            label: vpLabel,
            severity,
            embedding: Array.from(centroid),
          }),
        );
        if (!saved.ok) {
          refreshPetStatus();
          return { ok: false, message: formatAudioSaveFailureMessage('voiceprint', vpLabel) };
        }
        pet.triggerBgmDisgust();
        refreshPetStatus();
        const tag = severity === 'penalty' ? '联合屏蔽' : '见声就杀';
        const addedId = saved.id;
        showUndoToast(`已记住「${vpLabel}」(${tag})`, () => {
          void sendMessage({ type: 'REMOVE_VOICEPRINT', id: addedId }).then(() =>
            refreshPetStatus(),
          );
        });
        return { ok: true, message: `已记住「${vpLabel}」(${tag})` };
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

    const callbacks: AdapterCallbacks = {
      onFeed: (item, element) => {
        adapter.applyMask(
          { element, item },
          { item_id: item.item_id, blocked: true, layer: 'L1', score: 1, reason: '手动藏进小窝' },
          callbacks,
        );
        pet.triggerEat(
          1,
          undefined,
          element,
          `${item.title} ${item.zone ?? ''} ${(item.tags ?? []).join(' ')}`,
        );

        void sendMessage<FeedItemResponse>({ type: 'FEED_ITEM', item }).then((res) => {
          refreshPetStatus();
          scheduleRescanVisible(160);
          showUndoToast(
            `已帮你把《${item.title.slice(0, 16)}…》藏进小窝`,
            () => {
              adapter.restoreCard(element);
              void sendMessage({ type: 'UNDO_FEED', itemId: item.item_id }).then(() => {
                refreshPetStatus();
                scheduleRescanVisible(120);
              });
            },
            res?.suggestBlockAuthor && item.author_name
              ? {
                  label: `拉黑作者「${item.author_name.slice(0, 10)}」`,
                  onClick: () => {
                    void sendMessage({ type: 'FEED_ITEM', item, blockAuthor: true }).then(() => {
                      refreshPetStatus();
                      scheduleRescanVisible(120);
                    });
                  },
                }
              : undefined,
          );
        });
      },
      onSpit: (item, element, matchedAnchorId, matchedAnchorIds) => {
        adapter.restoreCard(element);
        pet.triggerSpit();
        void sendMessage({
          type: 'SPIT_ITEM',
          item,
          matchedAnchorId,
          matchedAnchorIds,
        }).then(() => {
          refreshPetStatus();
          scheduleRescanVisible(120);
        });
      },
      onCaptureCardBgm: async (item, element, onProgress) => {
        let cardVideos = findAllVideos(element);
        if (cardVideos.length === 0) {
          // Give Douyin's hover preview player a brief moment to mount <video>.
          await new Promise((r) => window.setTimeout(r, 350));
          cardVideos = findAllVideos(element);
        }
        const video =
          cardVideos.find((v) => !v.paused && !v.ended && v.readyState >= 2) ??
          cardVideos.find((v) => Boolean(v.currentSrc || v.src)) ??
          cardVideos[0];
        if (!video) {
          const msg = `《${item.title.slice(0, 12)}》未检测到预览视频，请先悬停待画面起播或点开视频`;
          pet.setAudioDiagnostic(msg, false);
          return { ok: false, message: msg };
        }
        pet.setListening(true, item.title);
        const wantPcm = enableAudioClap && clapReady;
        const sample = await sampleDouyinVideo(video, wantPcm, onProgress, (bars) =>
          pet.updateListeningSpectrum(bars),
        ).finally(() => {
          pet.setListening(false);
        });
        if (!sample) {
          const msg = `采集《${item.title.slice(0, 12)}》音轨失败（请取消静音或刷新页面）`;
          pet.setAudioDiagnostic(msg, false);
          return { ok: false, message: msg };
        }
        const label = item.title.trim().slice(0, 14) || '抖音BGM';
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
              onClick: () => {
                void sendMessage<{ ok?: boolean; id?: string }>({
                  type: 'CONVERT_AUDIO_SAMPLE',
                  direction: 'voiceprint_to_bgm',
                  sourceId: addedVpId,
                  label,
                  severity: 'block',
                  embedding: Array.from(sample.fingerprint),
                  pcmInt16: sample.pcmInt16,
                  sourceItemId: item.item_id,
                }).then((switched) => {
                  refreshPetStatus();
                  if (!switched?.ok || !switched.id) {
                    pet.setAudioDiagnostic('改存失败，原 AI 音色记录已保留', true);
                    return;
                  }
                  const bgmId = switched.id;
                  pet.setAudioDiagnostic(`已改存《${label}》到配乐集`, true);
                  showUndoToast(`已改存至配乐集《${label}》`, () => {
                    void sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: bgmId }).then(() =>
                      refreshPetStatus(),
                    );
                  });
                });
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
        pet.setAudioDiagnostic(`识别为背景配乐，已把《${label}》收进配乐集`, true);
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
                onClick: () => {
                  void sendMessage<{ ok?: boolean; id?: string }>({
                    type: 'CONVERT_AUDIO_SAMPLE',
                    direction: 'bgm_to_voiceprint',
                    sourceId: addedBgmId,
                    label: vpLabel,
                    severity: 'block',
                    embedding: Array.from(vpCentroid),
                    sourceItemId: item.item_id,
                  }).then((switched) => {
                    refreshPetStatus();
                    if (!switched?.ok || !switched.id) {
                      pet.setAudioDiagnostic('改存失败，原配乐记录已保留', true);
                      return;
                    }
                    const vpId = switched.id;
                    pet.setAudioDiagnostic(`已改存「${vpLabel}」到 AI 音色库`, true);
                    showUndoToast(`已改存至 AI 音色库「${vpLabel}」`, () => {
                      void sendMessage({ type: 'REMOVE_VOICEPRINT', id: vpId }).then(() =>
                        refreshPetStatus(),
                      );
                    });
                  });
                },
              }
            : undefined,
        );
        refreshPetStatus();
        return { ok: true, message: `已把《${label}》的配乐收进小窝` };
      },
    };

    const runScan = async (forceRescan = false) => {
      const discovered = adapter.scanCards(apiCache);
      const pending: CardBinding[] = [];

      for (const binding of discovered) {
        adapter.attachFeedButton(binding, callbacks);
        if (!binding.element.dataset.afpHoverListenBound) {
          binding.element.dataset.afpHoverListenBound = '1';
          let hoverTimer: number | null = null;
          binding.element.addEventListener('mouseenter', () => {
            if (hoverTimer !== null) window.clearTimeout(hoverTimer);
            const tryListenHoveredCard = (retryLeft: number) => {
              const cardRect = binding.element.getBoundingClientRect();
              let v = findAllVideos(binding.element).find(
                (el) => !el.paused && !el.ended && el.readyState >= 2,
              );
              // Also catch portal-mounted preview <video> positioned directly over this card.
              if (!v) {
                v = findAllVideos().find((el) => {
                  if (el.paused || el.ended || el.readyState < 2) return false;
                  const r = el.getBoundingClientRect();
                  const cx = (r.left + r.right) / 2;
                  const cy = (r.top + r.bottom) / 2;
                  return (
                    r.width >= 120 &&
                    r.height >= 80 &&
                    cx >= cardRect.left &&
                    cx <= cardRect.right &&
                    cy >= cardRect.top &&
                    cy <= cardRect.bottom
                  );
                });
              }
              if (v) {
                void runDouyinVideoBgmCheck(
                  v,
                  binding.item.item_id,
                  binding.item.title,
                  binding.element,
                );
              } else if (retryLeft > 0) {
                hoverTimer = window.setTimeout(() => tryListenHoveredCard(retryLeft - 1), 650);
              }
            };
            hoverTimer = window.setTimeout(() => tryListenHoveredCard(2), 450);
          });
          binding.element.addEventListener('mouseleave', () => {
            if (hoverTimer !== null) {
              window.clearTimeout(hoverTimer);
              hoverTimer = null;
            }
          });
        }
        const cardKey = `${binding.item.item_id}:${binding.item.title}`;
        if (
          !forceRescan &&
          (evaluatedCardKeys.get(binding.element) === cardKey ||
            inflightIds.has(binding.item.item_id))
        ) {
          continue;
        }
        inflightIds.add(binding.item.item_id);
        pending.push(binding);
      }

      if (pending.length === 0) return;

      try {
        const res = await sendMessage<EvaluateBatchResponse>({
          type: 'EVALUATE_BATCH',
          items: pending.map((b) => b.item),
        });
        if (!res || !Array.isArray(res.decisions)) {
          pet.setDegraded(true);
          return;
        }
        pet.setDegraded(Boolean(res.degraded));

        const decisionMap = new Map(res.decisions.map((d) => [d.item_id, d]));
        let batchBlocked = 0;

        for (const binding of pending) {
          const cardKey = `${binding.item.item_id}:${binding.item.title}`;
          evaluatedCardKeys.set(binding.element, cardKey);
          const decision = decisionMap.get(binding.item.item_id);
          if (!decision) continue;
          adapter.applyDebugBadge(binding, decision, debugMode);
          if (decision.blocked) {
            adapter.applyMask(binding, decision, callbacks);
            batchBlocked += 1;
          } else if (forceRescan) {
            adapter.restoreCard(binding.element);
          }
        }

        if (batchBlocked > 0) {
          pet.triggerEat(batchBlocked);
          refreshPetStatus();
        }
      } catch {
        pet.setDegraded(true);
      } finally {
        for (const binding of pending) {
          inflightIds.delete(binding.item.item_id);
        }
      }
    };

    const failedAttempts = new WeakMap<HTMLVideoElement, Map<string, number>>();

    const extractTitleNearVideo = (video: HTMLVideoElement): string => {
      const card = video.closest<HTMLElement>('[data-afp-douyin-id]');
      if (card) {
        const desc = card.querySelector<HTMLElement>('[data-e2e="video-desc"], [data-e2e="video-title"], h3, h2')?.textContent?.trim();
        if (desc && desc.length >= 4) return desc;
        const raw = (card.textContent ?? '').replace(/🎵\s*BGM|藏进小窝/g, '').trim();
        if (raw.length >= 4) return raw.slice(0, 28);
      }
      return (
        document
          .querySelector<HTMLElement>('[data-e2e="video-desc"], [data-e2e="video-title"]')
          ?.textContent?.trim() ||
        '抖音视频'
      );
    };

    const runDouyinVideoBgmCheck = async (
      video: HTMLVideoElement,
      explicitCardId?: string,
      explicitTitle?: string,
      explicitCardEl?: HTMLElement,
    ) => {
      if (!enableAudioStyleGuard && !enableVoiceprintGuard && savedBgmCount === 0) return;
      if (bgmCheckInFlight || video.paused || video.ended) return;
      const cardEl = explicitCardEl ?? video.closest<HTMLElement>('[data-afp-douyin-id]') ?? null;
      const cardId = explicitCardId ?? cardEl?.dataset.afpDouyinId ?? '';
      const srcKey = `${cardId}:${video.currentSrc || video.src || 'dy-video'}`;
      if (checkedVideoSrc.get(video) === srcKey) return;
      const attemptsMap = failedAttempts.get(video) ?? new Map<string, number>();
      if ((attemptsMap.get(srcKey) ?? 0) >= 1) return;
      bgmCheckInFlight = true;

      try {
        const pageTitle = explicitTitle?.trim() || extractTitleNearVideo(video);
        pet.setListening(true, pageTitle);
        if (cardEl) adapter.setCardListening(cardEl, true);
        const wantPcm = enableAudioClap && clapReady && savedBgmCount > 0;
        const sample = await sampleDouyinVideo(video, wantPcm, undefined, (bars) =>
          pet.updateListeningSpectrum(bars),
        ).finally(() => {
          pet.setListening(false);
          if (cardEl) adapter.setCardListening(cardEl, false);
        });
        if (!sample) {
          attemptsMap.set(srcKey, (attemptsMap.get(srcKey) ?? 0) + 1);
          failedAttempts.set(video, attemptsMap);
          const hint = video.muted
            ? '静音预览受浏览器策略限制，点一下页面或取消静音即可听歌'
            : '暂未采集到有效音轨';
          console.info('[AFP Audio] Douyin capture null:', {
            title: pageTitle.slice(0, 20),
            muted: video.muted,
            src: (video.currentSrc || video.src).slice(0, 48),
          });
          pet.setAudioDiagnostic(`[抖音] 《${pageTitle.slice(0, 12)}》${hint}`, false);
          return;
        }
        checkedVideoSrc.set(video, srcKey);

        const diagBase = `[抖音视频] 鼓点:${sample.style.bassBeatScore.toFixed(2)} 循环:${sample.style.loopScore.toFixed(2)}${sample.style.isLikelySpeechOnly ? ' (人声)' : ''}`;
        if (enableAudioStyleGuard && sample.style.hardDisgust) {
          const reason = `触发L1:${sample.style.flags.join('+')}`;
          pet.setAudioDiagnostic(`最近听歌 ${diagBase} → ${reason}`, true);
          pet.triggerBgmDisgust();
          return;
        }

        let matchInfo = '';
        if (savedBgmCount > 0 && !sample.style.isLikelySpeechOnly) {
          const match = await sendMessage<MatchBgmResponse>({
            type: 'MATCH_BGM_FINGERPRINT',
            embedding: Array.from(sample.fingerprint),
            pcmInt16: sample.pcmInt16,
          });
          if (match?.ok) {
            matchInfo = ` 指纹:${match.score.toFixed(2)}${match.label ? `(${match.label})` : ''}`;
          }
          if (match?.ok && match.matched) {
            if (
              match.severity !== 'penalty' ||
              isClickbaitTitle(pageTitle) ||
              sample.style.bassBeatScore >= 0.45 ||
              sample.style.loopScore >= 0.65
            ) {
              const reason = `命中BGM「${match.label ?? 'BGM'}」(${match.score.toFixed(2)})`;
              pet.setAudioDiagnostic(`最近听歌 ${diagBase} → ${reason}`, true);
              pet.triggerBgmDisgust();
              return;
            }
          }
        }
        if (enableVoiceprintGuard && sample.voiceWindows && sample.voiceWindows.length > 0) {
          const vpMatch = await sendMessage<MatchVoiceprintResponse>({
            type: 'MATCH_VOICEPRINT',
            windows: sample.voiceWindows,
            title: pageTitle,
          });
          if (vpMatch?.ok && vpMatch.matched) {
            if (vpMatch.severity === 'block' || vpMatch.escalatedByRhetoric) {
              const modeTag = vpMatch.escalatedByRhetoric ? '+伪因果话术' : '';
              const reason = `命中AI音色「${vpMatch.label ?? 'AI配音'}」${modeTag}(${vpMatch.score.toFixed(2)})`;
              pet.setAudioDiagnostic(`最近听声 ${diagBase} → ${reason}`, true);
              pet.triggerBgmDisgust();
              const existingToast = document.getElementById('afp-voice-toast');
              if (existingToast) existingToast.remove();
              const vt = document.createElement('div');
              vt.id = 'afp-voice-toast';
              Object.assign(vt.style, {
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
                border: '1px solid rgba(244, 63, 94, 0.55)',
                pointerEvents: 'none',
              });
              vt.textContent = reason;
              document.body.appendChild(vt);
              window.setTimeout(() => vt.remove(), 4500);
              return;
            }
          }
        }
        pet.setAudioDiagnostic(`最近听歌 ${diagBase}${matchInfo} → 正常`, false);
      } finally {
        bgmCheckInFlight = false;
      }
    };

    const syncDouyinPlaybackContext = (videos: HTMLVideoElement[]) => {
      const url = window.location.href;
      const isDetailUrl = /\/video\/\d+/.test(url) || url.includes('modal_id=');
      const vh = window.innerHeight || 720;
      const hasFullPlayer = videos.some((v) => {
        const r = v.getBoundingClientRect();
        return r.height >= vh * 0.55 && r.width >= 260 && r.bottom > 0 && r.top < vh;
      });
      if (!isDetailUrl && !hasFullPlayer) {
        pet.setActiveVideoContext(null);
        return;
      }
      const title =
        document
          .querySelector<HTMLElement>('[data-e2e="video-desc"], [data-e2e="video-title"]')
          ?.textContent?.trim() ||
        document.title.replace(/\s*-\s*抖音.*$/, '').trim() ||
        '当前抖音视频';
      pet.setActiveVideoContext(title);
    };

    const scanPlayingVideos = () => {
      const videos = findAllVideos();
      syncDouyinPlaybackContext(videos);
      for (const video of videos) {
        if (!video.dataset.afpBgmBound) {
          video.dataset.afpBgmBound = '1';
          const trigger = () => {
            void runDouyinVideoBgmCheck(video);
          };
          video.addEventListener('playing', trigger);
          video.addEventListener('loadeddata', trigger);
          video.addEventListener('volumechange', () => {
            if (!video.muted && video.volume > 0) trigger();
          });
        }
        if (!video.paused && !video.ended && video.readyState >= 2) {
          void runDouyinVideoBgmCheck(video);
        }
      }
    };

    const scheduleScan = (delayMs = 180) => {
      if (scanTimer !== null) window.clearTimeout(scanTimer);
      scanTimer = window.setTimeout(() => {
        scanTimer = null;
        void runScan();
        scanPlayingVideos();
      }, delayMs);
    };

    const observer = new MutationObserver(() => {
      scheduleScan(200);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    window.addEventListener(
      'scroll',
      () => {
        scheduleScan(240);
      },
      { passive: true },
    );

    // Catch hover-preview <video> playback immediately via capture phase (including Shadow DOM).
    document.addEventListener(
      'playing',
      (ev) => {
        const rawTarget = (ev.composedPath?.()[0] ?? ev.target) as unknown;
        if (rawTarget instanceof HTMLVideoElement) {
          void runDouyinVideoBgmCheck(rawTarget);
        }
      },
      true,
    );

    // Once the user interacts with the page (unlocking Chrome's Web Audio / unmute gesture),
    // retry any currently playing muted video right away.
    document.addEventListener(
      'pointerdown',
      () => {
        window.setTimeout(() => {
          scanPlayingVideos();
        }, 120);
      },
      { capture: true, once: true },
    );

    // Request replay of any MSE audio chunks already buffered before document_idle.
    window.postMessage({ source: 'afp-mse-replay' }, window.location.origin);

    // Lightweight video-switch poller for Douyin's preloaded vertical carousel
    // (where switching videos calls .play() on an existing <video> with no DOM childList change).
    window.setInterval(() => {
      if (!bgmCheckInFlight) {
        scanPlayingVideos();
      }
    }, 1500);

    scheduleScan(450);
  },
});
