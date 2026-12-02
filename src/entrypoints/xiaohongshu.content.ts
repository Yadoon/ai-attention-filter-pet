import { XiaohongshuAdapter } from '@/adapters/xiaohongshu';
import type { AdapterCallbacks, CardBinding } from '@/adapters/base';
import { captureVideoAudioSample } from '@/engine/audio-fingerprint';
import type { NormalizedItem } from '@/types/item';
import type {
  EvaluateBatchResponse,
  ExportDataResponse,
  ExtensionMessage,
  FeedItemResponse,
  ImportDataResponse,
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
  matches: ['*://www.xiaohongshu.com/*', '*://xiaohongshu.com/*'],
  runAt: 'document_idle',
  main() {
    if ((window as unknown as { __afpXhsMounted?: boolean }).__afpXhsMounted) return;
    (window as unknown as { __afpXhsMounted?: boolean }).__afpXhsMounted = true;

    const adapter = new XiaohongshuAdapter();
    const apiCache = new Map<string, NormalizedItem>();
    const evaluatedCardKeys = new WeakMap<HTMLElement, string>();
    const inflightIds = new Set<string>();
    let scanTimer: number | null = null;
    let rescanTimer: number | null = null;
    let lastBackend: PetStatus['backend'] | null = null;
    let debugMode = false;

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
      platform: 'xiaohongshu',
      onConfigPatch: (patch, rescan) => {
        if (typeof patch.debugMode === 'boolean') {
          debugMode = patch.debugMode;
          if (!debugMode) adapter.clearAllDebugBadges();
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
            platform: entry.platform ?? 'xiaohongshu',
            media_type: 'image_text',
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
        const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video'));
        const activeVideo =
          videos.find((v) => !v.paused && !v.ended && v.readyState >= 2) ?? videos[0];
        if (!activeVideo) {
          return { ok: false, message: '未检测到正在播放的视频，请在红薯视频页或视频笔记中操作' };
        }
        if (activeVideo.paused || activeVideo.ended) {
          return { ok: false, message: '请先播放视频（需有声音），再点采集' };
        }
        pet.setListening(true);
        const sample = await captureVideoAudioSample(activeVideo, 4000, onProgress, false).finally(
          () => {
            pet.setListening(false);
          },
        );
        if (!sample) {
          return { ok: false, message: '采集失败：请确保视频正在有声播放（未静音）' };
        }
        const label =
          document.querySelector<HTMLElement>('.title, #detail-title')?.textContent?.trim().slice(0, 14) ||
          '小红书BGM';
        await sendMessage({
          type: 'ADD_BGM_FINGERPRINT',
          label,
          severity,
          embedding: Array.from(sample.fingerprint),
        });
        pet.triggerBgmDisgust();
        refreshPetStatus();
        const tag = severity === 'penalty' ? '滥用降权' : '硬拉黑';
        return { ok: true, message: `已收录「${label}」(${tag})` };
      },
      onRemoveBgm: async (id) => {
        await sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id });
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
        pet.triggerEat(1);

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
                  label: `拉黑博主「${item.author_name.slice(0, 10)}」`,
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
    };

    const runScan = async (forceRescan = false) => {
      const discovered = adapter.scanCards(apiCache);
      const pending: CardBinding[] = [];

      for (const binding of discovered) {
        adapter.attachFeedButton(binding, callbacks);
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

    const scheduleScan = (delayMs = 160) => {
      if (scanTimer !== null) window.clearTimeout(scanTimer);
      scanTimer = window.setTimeout(() => {
        scanTimer = null;
        void runScan();
      }, delayMs);
    };

    const observer = new MutationObserver(() => {
      scheduleScan(180);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    window.addEventListener(
      'scroll',
      () => {
        scheduleScan(220);
      },
      { passive: true },
    );

    scheduleScan(350);
  },
});
